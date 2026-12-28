import { quotaEvent, type RunnerEvent } from './runner'
import { holdRunLock } from '@/lib/audio/run-lock'
import type { TtsProvider } from '@/lib/adapters/tts/types'
import type { TextEdit } from '@/lib/adapters/normalizer/edits'
import { toStoredTimings, MP3_DECODE_DELAY_SAMPLES } from '@/lib/read-along/word-timing'
import { durationMs, mp3DurationMs } from '@/lib/audio/mp3'
import { encodeMp3OffThread } from '@/lib/audio/encode-off-thread'
import { raceAbort } from '@/lib/abort'
import { clientLog } from '@/lib/log/client'
import type { BrowserAudioStore } from '@/lib/audio/browser-store'
import { deviceLabel } from '@/lib/audio/device'
import * as queueSignal from '@/lib/audio/queue-signal'
import { MOVE_MARKER_STALE_MS } from '@/lib/audio/moves'

/** Same reasoning as the server runner: a systemic fault must not burn a whole book. */
const MAX_CONSECUTIVE_FAILURES = 5

type PrepareResponse =
  | { cached: true; renditionId: string; durationMs: number }
  | { cached: false; text: string; edits?: TextEdit[] | null }

async function errorMessage(response: { json(): Promise<unknown> }, status: number) {
  try {
    const detail = (await response.json()) as { error?: string }
    return detail.error ?? `Request failed (${status})`
  } catch {
    return `Request failed (${status})`
  }
}

/**
 * Everything browser-storage mode needs, in one optional bag.
 *
 * Grouped rather than passed as separate options so that `store` cannot
 * arrive without the `bookId` it must be keyed by - an illegal state the
 * type system now refuses rather than the code checking for it.
 */
export type LocalAudioSink = {
  store: BrowserAudioStore
  bookId: string
  /** Called after bytes land, so a cached blob URL for this chunk can be dropped. */
  onStored?: (chunkId: string) => void
  /**
   * The signed-in user running this synthesis (Part 4 R12d, fix round 1).
   * Stamped on every outbox entry a cloud-home run enqueues below, so the
   * upload queue's per-user filter actually protects this - the largest -
   * source of outbox entries: without it, every entry a run writes carries
   * no userId, and a SECOND account signed into the same browser reads a
   * missing userId as "mine" (the same fallback R12d gives pre-existing
   * entries), sends the first account's passage under the second account's
   * session, gets 404, and dequeues it for good.
   *
   * Optional, matching OutboxEntry.userId and QueueDeps.userId (R12d): the
   * one production caller (SynthesisPanel) always supplies a real one, and
   * keeping it optional here means every test that has no reason to care
   * which account is running - every one before this fix - keeps compiling
   * unmodified rather than needing a value threaded through call sites that
   * never look at it.
   */
  userId?: string
}

/**
 * R6 (controller ruling, overrides the brief's "the runner receives `home`
 * and `deviceId` as options"): the runner itself ensures the book's home
 * before a run, by claiming it as a device. Returns the home the run should
 * treat itself as being in, or null when the run must stop - in which case
 * this has already sent the right event (`blocked` or `error`).
 *
 * - 204 -> 'device', exactly today's behaviour: bytes stay local, only a
 *   duration-only row is posted per passage.
 * - 409 'wrong-device' -> another device already claimed this book; blocked.
 * - 409 'not-device' -> the book is cloud-home. Part 5 adds reserving space
 *   before a run starts; until then this device holds no live reservation
 *   for a book that has just become cloud-home, so - "keep the check
 *   simple, e.g. via GET /api/storage" - a run only proceeds in cloud mode
 *   when /api/storage shows a reservation for this book held by THIS
 *   device (fix round 1: checking only "a reservation exists" let a device
 *   with none of its own ride another device's in-progress reservation
 *   straight into 409 'wrong-device' on its first upload, after paying for
 *   synthesis). No reservation at all -> 'no-reservation'; a reservation
 *   held by a different device -> 'reservation-elsewhere' (R12f: this used
 *   to say 'wrong-device', the same reason the home check above gives for a
 *   claimed DEVICE home - but that reason is misleading here, where the book
 *   itself has no device home to reset; see the comment on that branch,
 *   below, for why the two cases need to read differently).
 */
async function ensureHome(
  local: LocalAudioSink,
  doFetch: typeof fetch,
  onEvent: (event: RunnerEvent) => void,
  signal?: AbortSignal,
): Promise<'device' | 'cloud' | null> {
  try {
    const deviceId = await local.store.deviceId()
    const label = typeof navigator !== 'undefined' ? deviceLabel(navigator.userAgent) : 'A browser'
    const response = await doFetch(`/api/books/${local.bookId}/home`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ to: 'device', deviceId, label }),
      signal,
    })
    if (response.status === 204) return 'device'

    if (response.status === 409) {
      const detail = (await response.json().catch(() => ({}))) as { error?: string }
      if (detail.error === 'wrong-device') {
        onEvent({ type: 'blocked', reason: 'wrong-device' })
        return null
      }
      // P5-1: this device's own live move-to-cloud reservation - the home
      // claim itself would otherwise succeed (it is still this device's
      // book), but a run starting now would write new local passages while
      // that upload's own verified-list check (moveToDevice's I1) is
      // reading exactly what this device holds.
      if (detail.error === 'moving') {
        onEvent({ type: 'blocked', reason: 'moving' })
        return null
      }
      if (detail.error === 'not-device') {
        const storageResponse = await doFetch('/api/storage', { signal })
        const summary = storageResponse.ok
          ? ((await storageResponse.json().catch(() => null)) as {
              books: { id: string; reservation: { deviceId: string } | null }[]
            } | null)
          : null
        const reservation = summary?.books.find((b) => b.id === local.bookId)?.reservation ?? null
        if (!reservation) {
          onEvent({ type: 'blocked', reason: 'no-reservation' })
          return null
        }
        if (reservation.deviceId !== deviceId) {
          // G, residual review: distinct from the book's DEVICE HOME being
          // another browser (the branch above) - this book is cloud-home,
          // and it is the live RESERVATION that belongs elsewhere. "Generate
          // it here instead" would do nothing for this case (there is no
          // device home to reset), so the panel must not offer it here.
          onEvent({ type: 'blocked', reason: 'reservation-elsewhere' })
          return null
        }
        return 'cloud'
      }
      onEvent({ type: 'error', message: detail.error ?? 'Request failed (409)' })
      return null
    }

    onEvent({ type: 'error', message: await errorMessage(response, response.status) })
    return null
  } catch (err) {
    // A cancelled request rejects here; that is the user stopping, not a
    // run failing to start.
    if (signal?.aborted) {
      onEvent({ type: 'aborted' })
      return null
    }
    onEvent({ type: 'error', message: err instanceof Error ? err.message : String(err) })
    return null
  }
}

/**
 * The browser twin of synthesizeBook, for providers that cannot run on the
 * server. The server still owns ownership checks, the rendition cache and
 * normalization; the browser turns text into bytes and keeps them - every
 * book has a browser-storage home now, device or cloud (R5: the deployment-
 * wide server-storage flag this used to also serve is retired), so `local`
 * is no longer optional (M3, final review). The panel already refuses to
 * start a run before its store has opened; by the time this is called,
 * `local` is real.
 */
export async function synthesizeBookInBrowser(opts: {
  chunkIds: string[]
  voiceId: string
  provider: TtsProvider
  onEvent: (event: RunnerEvent) => void
  local: LocalAudioSink
  signal?: AbortSignal
  fetchImpl?: typeof fetch
}): Promise<void> {
  const { chunkIds, voiceId, provider, onEvent, signal, local } = opts
  const doFetch = opts.fetchImpl ?? fetch
  const total = chunkIds.length
  let done = 0
  let made = 0
  let consecutiveFailures = 0

  if (signal?.aborted) {
    onEvent({ type: 'aborted' })
    return
  }

  // Part 4 I1: a moveToDevice download for this exact book is in progress
  // on this browser (its own marker, fresh) - that download is about to
  // verify exactly what this device holds and send the server a `verified`
  // list built from it; a run writing new passages while that is happening
  // would race the very thing being checked. Checked before markRunActive
  // below writes anything, so a blocked run leaves no heartbeat behind.
  const movingSince = await local.store.movingSince(local.bookId)
  if (movingSince !== null && Date.now() - movingSince < MOVE_MARKER_STALE_MS) {
    onEvent({ type: 'blocked', reason: 'moving' })
    return
  }

  // I2(a), final review: run-active is a heartbeat written straight to
  // IndexedDB, not an in-memory flag on the upload queue - the queue can
  // live in a DIFFERENT tab than this run (whichever tab holds the Web
  // Lock, which can change mid-run), and only the store is guaranteed to be
  // the same database either way. Cleared in the `finally` below on every
  // ending this function reaches, same as the interrupted-run marker the
  // panel keeps.
  await local.store.markRunActive(local.bookId)
  // Held for the run's life and released by the browser if the page dies,
  // which the heartbeat above cannot say (lib/audio/run-lock.ts).
  const releaseRunLock = await holdRunLock(local.bookId)
  // A, residual review: whether this run ever actually reached cloud mode -
  // read only in the `finally` below, to decide whether runEnded() is safe
  // to signal at all. A run that never got past ensureHome (device-mode, or
  // blocked outright) has no business telling the queue anything: this
  // device may not even hold the book's reservation, and signalling anyway
  // let a blocked run on one device settle ANOTHER device's live one.
  let ranInCloudMode = false
  try {
    // R6: claim (or confirm) this device as the book's home before doing
    // any work.
    const home = await ensureHome(local, doFetch, onEvent, signal)
    if (home === null) return
    if (home === 'cloud') {
      ranInCloudMode = true
      // C (M9 completion, residual review): un-park this book NOW, not only
      // once the first passage is actually enqueued below. A run that
      // resumes a mostly-finished book can find every remaining chunk
      // already held locally (the `held` check just below skips them all)
      // and enqueue nothing at all - which used to leave a book a prior
      // 409 'no-reservation' had parked stuck parked forever, even though
      // this run just reconfirmed the reservation is good.
      queueSignal.resume(local.bookId)
    }

    // Read ONCE, before the loop. The set only grows by entries this loop
    // itself adds, so asking 448 times would answer a question whose answer
    // only changes because of writes made right here.
    //
    // provider.id, not a constant: it has to be the same string the book page
    // queries the store with. It is the engine's id ('kokoro' or 'piper'),
    // which is what renditionProviderId gives the page for this voice; if
    // they ever drifted the overlay would match nothing and every held chunk
    // would render as a gap.
    const held = await local.store.heldChunkIds(local.bookId, provider.id, voiceId)
    // A cloud book does not keep uploaded audio on this device, so `held`
    // is empty for everything already finished. Without this, widening the
    // range on a nearly-done book sent one /prepare round trip per finished
    // passage, one after another, before the first new one - minutes of
    // "working out how long". The server's own list answers it in one call;
    // a failure only costs the slow path.
    if (home === 'cloud') {
      try {
        const res = await doFetch(`/api/books/${local.bookId}/renditions`, { cache: 'no-store', signal })
        if (res.ok) {
          const body = (await res.json()) as {
            renditions?: { chunkId: string; providerId: string; voiceId: string; storageKey: string | null }[]
          }
          for (const r of body.renditions ?? []) {
            if (r.storageKey && r.providerId === provider.id && r.voiceId === voiceId) held.add(r.chunkId)
          }
        }
      } catch {
        if (signal?.aborted) {
          onEvent({ type: 'aborted' })
          return
        }
      }
    }

    for (const chunkId of chunkIds) {
      if (signal?.aborted) {
        onEvent({ type: 'aborted' })
        return
      }
      // Refreshed every passage (including a skipped one - "passage" here
      // means "chunkId this loop finished with", not only a generated one),
      // so the heartbeat stays fresh for as long as the run is actually
      // still going (I2a).
      await local.store.markRunActive(local.bookId)

      // The server cannot answer this on a DEVICE book: hit() never reports
      // a cache hit for a rendition with no storage key, precisely so a
      // device that lacks the bytes regenerates instead of skipping - which
      // makes the local store the only authority on what this device
      // already has. On a CLOUD book the server key exists once uploaded,
      // so `held` and prepare's own `cached: true` (R7, below) agree; this
      // check is simply the faster of the two paths when it applies.
      if (held.has(chunkId)) {
        done += 1
        onEvent({ type: 'progress', done, total, made })
        continue
      }

      try {
        const prepareResponse = await doFetch(`/api/chunks/${chunkId}/prepare`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ voiceId }),
          signal,
        })
        if (prepareResponse.status === 429) {
          clientLog({ level: 'warn', event: 'tts.quota.exhausted', chunkId })
          onEvent(await quotaEvent(prepareResponse))
          return
        }
        if (!prepareResponse.ok) {
          throw new Error(await errorMessage(prepareResponse, prepareResponse.status))
        }

        const prepared = (await prepareResponse.json()) as PrepareResponse
        // R7: on a cloud book, once a passage has been uploaded its rendition
        // row carries a storage key, and prepare's `hit()` then answers
        // `cached: true` the same way a server-storage deployment always
        // has. That is handled entirely by the `if (!prepared.cached)` guard
        // below already skipping synthesis - nothing further is needed here,
        // and regenerating a chunk the server already has would fail the
        // next upload with 409 'reservation-exceeded' (the reservation's
        // estimate excludes chunks already counted as stored).
        if (!prepared.cached) {
          // The signal goes IN as well as being raced against. Passing it in
          // is what actually stops the work at the next segment boundary;
          // raceAbort on top is what stops this await hanging if a provider
          // ignores the signal or wedges inside a single segment.
          const { pcm, sampleRate, timings: wordTimings } = await raceAbort(
            provider.synthesize(prepared.text, voiceId, signal),
            signal,
          )
          const mp3 = await encodeMp3OffThread(pcm, sampleRate)
          // Measured from the encoded frames, not the PCM going in: see
          // mp3DurationMs. This number is what the player's timeline is built
          // from, and the ~60ms the encoder adds per chunk compounds into ~27s
          // of drift over a 448-chunk book.
          const ms = mp3DurationMs(mp3) ?? durationMs(pcm.length, sampleRate)
          // Word times on the raw text the reader shows, or null when the
          // provider gave none or the server had no exact map for this text
          // (then the reader keeps its estimate).
          let timings: ReturnType<typeof toStoredTimings> | null
          try {
            // Guard: timing work failure must not fail audio generation.
            timings = toStoredTimings(wordTimings, prepared.edits, sampleRate)
          } catch {
            timings = null
          }
          // The stored triples drop end times; this is what a real-book check
          // reads to see whether the last word ends where the audio does.
          const lastWord = wordTimings?.at(-1)
          clientLog({
            level: 'debug',
            event: 'readalong.timings',
            chunkId,
            words: timings ? timings.length : null,
            lastEndMs: lastWord
              ? Math.round(lastWord.endMs + (MP3_DECODE_DELAY_SAMPLES / sampleRate) * 1000)
              : null,
            durationMs: ms,
          })
          // Every passage this device keeps locally posts only how long the
          // audio plays and who is posting it - x-device-id, required on
          // the duration-only row (R2/R3) so the server can tell a cloud
          // book's in-transit write apart from anyone else's. A cloud
          // book's actual bytes go through the upload queue below, never
          // through this request - see the `local.store.put`/`putAndEnqueue`
          // branch just past it (M3, final review: this used to also have a
          // direct-mp3-bytes branch for a `local`-less caller, dead now that
          // every deployment keeps browser-storage audio, device or cloud -
          // R5).
          const uploadResponse = await doFetch(
            `/api/chunks/${chunkId}/rendition?voice=${encodeURIComponent(voiceId)}`,
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-device-id': await local.store.deviceId(),
                'x-device-label':
                  typeof navigator !== 'undefined' ? deviceLabel(navigator.userAgent) : 'A browser',
              },
              body: JSON.stringify({ durationMs: ms, timings }),
              signal,
            },
          )
          if (uploadResponse.status === 429) {
            clientLog({ level: 'warn', event: 'tts.quota.exhausted', chunkId })
            onEvent(await quotaEvent(uploadResponse))
            return
          }
          if (uploadResponse.status === 409) {
            // wrong-device, no-home or no-reservation (M4, final review: the
            // last of these used to fall through to the generic throw below
            // and count as a per-chunk failure - wrong, since none of these
            // three describes something retrying THIS chunk can fix):
            // another device claimed the book, it stopped having one, or its
            // reservation disappeared, mid-run - a race outside what this
            // device controls. The run cannot make progress from here.
            const detail = (await uploadResponse.json().catch(() => ({}))) as { error?: string }
            if (detail.error === 'wrong-device' || detail.error === 'no-home' || detail.error === 'no-reservation') {
              onEvent({ type: 'blocked', reason: detail.error })
              return
            }
            throw new Error(detail.error ?? 'Request failed (409)')
          }
          if (!uploadResponse.ok) {
            throw new Error(await errorMessage(uploadResponse, uploadResponse.status))
          }

          // Only AFTER the server has the row.
          //
          // The opposite order is silently unrecoverable: bytes on disk with no
          // server row are skipped by the next run's local check, so the server
          // never learns they exist and that slot renders as an ungenerated gap
          // forever, with nothing anywhere to say why. This order fails the
          // other way - a row with no bytes - which the next run sees as "not
          // held", regenerates, and upserts.
          //
          // The invariant: held locally implies a row exists on the server.
          {
            try {
              const rendition = {
                chunkId,
                bookId: local.bookId,
                providerId: provider.id,
                voiceId,
                durationMs: ms,
                timings,
                bytes: new Blob([mp3 as BlobPart], { type: 'audio/mpeg' }),
              }
              // R6/§7: a cloud book's bytes are IN TRANSIT, not stored - the
              // device keeps its copy until the upload queue confirms it
              // (see upload-queue.ts) and the reservation settles.
              // `queueSignal.resume`, not merely `wake` (I2b: crosses tabs,
              // since the queue can live in a DIFFERENT tab from this run):
              // R6 already confirmed this device holds a live reservation
              // before this run started, so adding a passage here is also
              // the signal that un-parks a book the queue had given up
              // settling over a PRIOR 409 'no-reservation' (R8) - without
              // this, a book parked by an old failed settle would silently
              // swallow every new upload this run makes, waiting for a wake
              // that never resumes it.
              if (home === 'cloud') {
                // put() and enqueue() in ONE transaction (M5): a tab killed
                // between two separate writes could leave bytes on disk the
                // upload queue would never find - held locally forever,
                // uploaded never.
                await local.store.putAndEnqueue(rendition, {
                  chunkId,
                  bookId: local.bookId,
                  providerId: provider.id,
                  voiceId,
                  userId: local.userId,
                  sizeBytes: mp3.byteLength,
                  durationMs: ms,
                  queuedAt: Date.now(),
                })
                queueSignal.resume(local.bookId)
              } else {
                await local.store.put(rendition)
              }
              local.onStored?.(chunkId)
            } catch (storeErr) {
              // Out of disk is not a chunk failing; it is a condition that
              // cannot clear on its own, so park the run the way an exhausted
              // quota does rather than failing the remaining chunks one by one.
              if (storeErr instanceof DOMException && storeErr.name === 'QuotaExceededError') {
                clientLog({ level: 'warn', event: 'store.quota.exhausted', chunkId })
                onEvent({ type: 'quota', reason: 'storage' })
                return
              }
              throw storeErr
            }
          }
        }

        consecutiveFailures = 0
        done += 1
        if (!prepared.cached) made += 1
        onEvent({ type: 'progress', done, total, made })
      } catch (err) {
        // A cancelled request rejects here; that is the user stopping, not a
        // chunk failing, so it must not be counted or reported as an error.
        if (signal?.aborted) {
          onEvent({ type: 'aborted' })
          return
        }
        onEvent({ type: 'error', message: err instanceof Error ? err.message : String(err) })
        consecutiveFailures += 1
        if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
          onEvent({ type: 'stalled', failures: consecutiveFailures })
          return
        }
      }
    }

    if (signal?.aborted) {
      onEvent({ type: 'aborted' })
      return
    }
    onEvent({ type: 'done' })
  } finally {
    // Every ending this function reaches clears the heartbeat - a run that
    // never got going has nothing left to be "active".
    await local.store.clearRunActive(local.bookId)
    releaseRunLock?.()
    // A, residual review: runEnded() only for a run that actually reached
    // cloud mode - device-mode runs and runs ensureHome blocked have no
    // reservation of their own to have finished with, and signalling
    // anyway let a blocked run on one device settle ANOTHER device's live
    // reservation (queueSignal.resume above already confirmed this device
    // holds it, for the one case where signalling is correct).
    if (ranInCloudMode) queueSignal.runEnded(local.bookId)
  }
}
