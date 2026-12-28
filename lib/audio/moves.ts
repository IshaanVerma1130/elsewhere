import { IndexedDbAudioStore, type BrowserAudioStore } from './browser-store'
import { deviceLabel } from './device'
import { audioUrl } from '@/hooks/useAudiobookPlayer'
import * as queueSignal from './queue-signal'
import { RUN_HEARTBEAT_STALE_MS } from './upload-queue'
import { useTransferStore } from '@/stores/transferStore'

export type MoveOutcome =
  | { ok: true }
  | { ok: false; reason: 'quota'; needed: number; free: number }
  /** I3: a server-known passage this browser does not hold - the move never reserved anything. */
  | { ok: false; reason: 'incomplete-here'; missing: number }
  | { ok: false; reason: 'no-room-here' | 'busy' | 'server-full' | 'failed'; message: string }

/**
 * Part 4 I1: how long moveToDevice's own progress marker (BrowserAudioStore.
 * markMoving) counts as fresh - long enough to cover a real download (large
 * books, slow connections), short enough that a tab that crashed mid-move
 * does not block a generation run, or offer to free this browser's partial
 * copy as stale, forever. Same order of magnitude as RUN_HEARTBEAT_STALE_MS,
 * but a single mark-at-start rather than a refreshed heartbeat: unlike a
 * run, a move has no natural per-chunk moment to refresh it against, so the
 * window is sized for the whole operation instead of one step of it.
 */
export const MOVE_MARKER_STALE_MS = 10 * 60 * 1000

type RenditionRow = {
  id: string
  chunkId: string
  providerId: string
  voiceId: string
  storageKey: string | null
  sizeBytes: number | null
  durationMs: number
}

type RenditionsListResponse = {
  home: 'cloud' | 'device' | null
  deviceId: string | null
  reservation: { kind: string; deviceId: string } | null
  renditions: RenditionRow[]
}

/** M8: a thin, reused wrapper so every caller in this file checks `res.ok` the same way rather than trusting a non-2xx body to parse as the shape it expects. */
async function fetchRenditionsList(bookId: string): Promise<RenditionsListResponse | null> {
  const res = await fetch(`/api/books/${bookId}/renditions`, { cache: 'no-store' })
  if (!res.ok) return null
  return (await res.json()) as RenditionsListResponse
}

/**
 * R12b (controller ruling): neither move may start while a generation run is
 * still adding passages for this book - moving bytes out from under a run
 * that is writing them (move-to-device) or racing it for the same
 * reservation slot (move-to-cloud, which the server's own ReservationBusyError
 * would refuse anyway, but this gives the reader the specific reason instead
 * of a generic "busy" before ever making the request). Checked against the
 * same heartbeat the upload queue itself trusts (I2a), not an in-memory flag,
 * because the run can be going in a different tab than this one.
 */
async function refuseIfRunActive(store: BrowserAudioStore, bookId: string): Promise<MoveOutcome | null> {
  const since = await store.runActiveSince(bookId)
  if (since !== null && Date.now() - since < RUN_HEARTBEAT_STALE_MS) {
    return { ok: false, reason: 'busy', message: 'Stop generating first.' }
  }
  return null
}

/**
 * The whole book is sized and admitted first; a book that does not fit is
 * refused before one byte moves. Then every held passage - every voice this
 * device holds, not just the one currently playing - joins the outbox, and
 * the queue flips the book once the server holds all of them.
 *
 * R12a (controller ruling, overrides the brief's pseudocode): the four
 * distinct 409s the reservation route can answer - quota, busy, wrong-home,
 * wrong-device - are each read explicitly rather than falling everything
 * that isn't 'quota' into one generic "busy" message. `queueSignal.resume`,
 * not `uploadQueue()?.wake()` (the brief's version): the queue can live in a
 * DIFFERENT tab than this call, and resume() is also what un-parks a book a
 * prior failed settle had given up on (M9) - a plain wake() would leave a
 * previously-parked book's new passages sitting in the outbox forever.
 *
 * `userId` (not in the brief's signature): R12d has OutboxEntry carry who
 * queued it, and this is the one place in this file that writes entries -
 * the caller (a server-rendered page, the same way UploadQueueHost's own
 * userId prop reaches it from app/layout.tsx) is the only thing that knows
 * it, since nothing client-side in this app can read the session.
 */
export async function moveToCloud(
  bookId: string,
  userId: string,
  /**
   * Part 5 final review, I3: chunk ids in reading order. heldRenditions()
   * comes back in IndexedDB primary-key order (random chunk UUIDs), and the
   * outbox drains in `queuedAt` order - so without this the upload order was
   * random and the roll, which reads as "a queue consumed in reading order",
   * described nothing. A chunk missing from it goes last, in held order.
   */
  readingOrder: string[] = [],
): Promise<MoveOutcome> {
  const store = await IndexedDbAudioStore.open()
  const blocked = await refuseIfRunActive(store, bookId)
  if (blocked) return blocked

  const position = new Map(readingOrder.map((id, i) => [id, i]))
  const held = (await store.heldRenditions(bookId))
    .map((h, i) => ({ h, i }))
    .sort((a, b) => (position.get(a.h.chunkId) ?? Infinity) - (position.get(b.h.chunkId) ?? Infinity) || a.i - b.i)
    .map(({ h }) => h)

  // I3 (final review): a server-known passage this browser does not hold
  // cannot be reserved for - the byte estimate just below is built from
  // exactly what this device is about to enqueue, so reserving first would
  // claim quota for bytes that then never arrive and stall the move on an
  // IncompleteError this browser can do nothing about (those bytes live on
  // a different device entirely). Checked before the reservation is ever
  // touched, so a doomed move never occupies the book's one reservation
  // slot or any quota at all.
  const summary = await fetchRenditionsList(bookId)
  if (!summary) {
    return { ok: false, reason: 'failed', message: 'Could not check this book before moving it. Your book is unchanged.' }
  }
  const heldKeys = new Set(held.map((h) => `${h.chunkId}:${h.providerId}:${h.voiceId}`))
  const missingHere = summary.renditions.filter((r) => !heldKeys.has(`${r.chunkId}:${r.providerId}:${r.voiceId}`)).length
  if (missingHere > 0) {
    return { ok: false, reason: 'incomplete-here', missing: missingHere }
  }

  const bytes = held.reduce((n, h) => n + h.sizeBytes, 0)
  const res = await fetch(`/api/books/${bookId}/reservation`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-device-id': await store.deviceId() },
    body: JSON.stringify({ kind: 'move-to-cloud', bytes }),
  })
  if (res.status === 409) {
    const body = (await res.json().catch(() => ({}))) as { error?: string; needed?: number; free?: number }
    if (body.error === 'quota') {
      return { ok: false, reason: 'quota', needed: body.needed ?? 0, free: body.free ?? 0 }
    }
    if (body.error === 'busy') {
      return { ok: false, reason: 'busy', message: 'This book is already moving.' }
    }
    if (body.error === 'wrong-home') {
      return { ok: false, reason: 'failed', message: 'This book is not stored on this device.' }
    }
    if (body.error === 'wrong-device') {
      return { ok: false, reason: 'failed', message: "This book's audio lives in another browser." }
    }
    return { ok: false, reason: 'failed', message: 'The move could not start. Your book is unchanged.' }
  }
  if (res.status === 503) {
    return { ok: false, reason: 'server-full', message: 'The server is short of space. Your book is unchanged.' }
  }
  if (!res.ok) {
    return { ok: false, reason: 'failed', message: 'The move could not start. Your book is unchanged.' }
  }

  useTransferStore.getState().begin(bookId, 'up', bytes)
  try {
    const now = Date.now()
    for (const [i, h] of held.entries()) {
      await store.enqueue({ ...h, bookId, userId, queuedAt: now + i })
    }
    queueSignal.resume(bookId)
    return { ok: true }
  } catch {
    // M8: a throw past begin() (an IndexedDB write failing mid-enqueue)
    // would otherwise leave the transfer reading 'running' for good. The
    // reservation is deliberately left alone: cancelling it could delete
    // passages another tab's queue already uploaded, and the flip only
    // happens once the server holds every passage, so nothing has moved.
    const message = 'The move stopped partway. Your book is still on this device.'
    useTransferStore.getState().apply({ type: 'blocked', bookId, error: message })
    return { ok: false, reason: 'failed', message }
  }
}

/**
 * Task 16B, fix round 2: the transfer panel's Cancel for an UP transfer -
 * pulled out of the component (it lived inline in AudioStudioDrawer.tsx's
 * `cancelMove`) so it can be unit tested, and to close a real data-loss bug
 * the inline version had.
 *
 * A plain Generate-to-cloud run ALSO shows as an 'up' transfer in the
 * Studio - the upload queue's first `report({type:'start'})` for it creates
 * the transferStore entry implicitly (see stores/transferStore.ts; nothing
 * calls `begin()` for a generate run the way `moveToCloud` does for a real
 * move). The inline version dequeued this book's ENTIRE outbox for any 'up'
 * transfer, indiscriminately. For a generate-to-cloud run, those outbox
 * entries are the ONLY copy of passages that have not reached the server
 * yet - the book is already cloud-home, so there is nothing else holding
 * them - and dequeuing them meant they would never upload: audio the run
 * had genuinely made, silently lost.
 *
 * So this only ever acts when the book's LIVE reservation is actually a
 * `move-to-cloud` one. Anything else (a generate-to-cloud reservation, or
 * none at all) changes nothing - there is no move here for Cancel to act
 * on, and the caller's own Stop control (not this) is what governs a run in
 * progress.
 */
export async function cancelMoveToCloud(bookId: string, userId: string): Promise<MoveOutcome> {
  const summary = await fetchRenditionsList(bookId)
  if (!summary?.reservation || summary.reservation.kind !== 'move-to-cloud') {
    return { ok: false, reason: 'busy', message: "There's no move to cancel." }
  }

  const store = await IndexedDbAudioStore.open()
  const res = await fetch(`/api/books/${bookId}/reservation`, {
    method: 'DELETE',
    headers: { 'x-device-id': await store.deviceId() },
  })
  // A move-to-cloud reservation is never device-scoped (P5-4, T16A) - the
  // owner may cancel it from any device - so this can only ever fail on a
  // real error, never 409 wrong-device. 404 counts as success: the
  // reservation is already gone, which is exactly what Cancel wants.
  if (!res.ok && res.status !== 404) {
    return { ok: false, reason: 'failed', message: 'Could not cancel the move. Try again.' }
  }

  // Only now, with the reservation actually gone: this book's own queued
  // passages (moveToCloud's own enqueue, nothing else - a generate run
  // never reaches this branch at all) are what Cancel's "keeps the book on
  // this device" promises to leave alone from uploading further. Dequeue
  // only, never renditions - the bytes stay held, exactly as a device book
  // needs them.
  for (const entry of await store.outbox(bookId)) {
    if (entry.userId !== undefined && entry.userId !== userId) continue
    await store.dequeue(entry.chunkId, entry.providerId, entry.voiceId)
  }
  return { ok: true }
}

/**
 * The home POST, plus what M8 and I1 add around it:
 *
 * - M8: a lost response (the connection drops after the server already
 *   committed the flip) must not be read as failure - this re-reads the
 *   book's own record once and reports the true home rather than stranding
 *   a reader who actually succeeded.
 * - I1: sends `verified`, every rendition this device is about to vouch for
 *   holding, and reads the new 409 'incomplete' the server answers when its
 *   own re-check disagrees.
 */
async function postHomeAndConfirm(
  bookId: string,
  thisDevice: string,
  verified: { chunkId: string; providerId: string; voiceId: string }[],
): Promise<MoveOutcome> {
  let res: Response
  try {
    res = await fetch(`/api/books/${bookId}/home`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        to: 'device', move: true, deviceId: thisDevice, label: deviceLabel(navigator.userAgent), verified,
      }),
    })
  } catch {
    // M8: the re-read runs on the same connection that just failed, so it
    // can fail too - that is "unknown", not "still in the cloud", and must
    // not escape as a throw that leaves the transfer reading 'running'.
    const check = await fetchRenditionsList(bookId).catch(() => null)
    if (check?.home === 'device' && check.deviceId === thisDevice) return { ok: true }
    if (check?.home === 'cloud') {
      return { ok: false, reason: 'failed', message: 'The move could not finish. Your book is still in the cloud.' }
    }
    return {
      ok: false,
      reason: 'failed',
      message: 'The move may have finished, but this browser could not confirm it. Reopen the book to check.',
    }
  }
  if (res.ok) return { ok: true }
  if (res.status === 409) {
    const detail = (await res.json().catch(() => ({}))) as { error?: string }
    if (detail.error === 'incomplete') {
      return {
        ok: false,
        reason: 'failed',
        message: 'Your local copy changed during the move. Your book is still in the cloud.',
      }
    }
    if (detail.error === 'busy') {
      return { ok: false, reason: 'busy', message: 'This book is busy elsewhere. Try again shortly.' }
    }
  }
  return { ok: false, reason: 'failed', message: 'The move could not finish. Your book is still in the cloud.' }
}

/**
 * Every passage is downloaded and its size checked before the server is
 * told; until then the book is a cloud book and plays everywhere, so an
 * interrupted move costs nothing and running it again skips what is already
 * here.
 *
 * R12e (controller ruling): a mismatched download is retried once - a
 * dropped connection mid-fetch is common enough on a large book to deserve
 * one more try before telling the reader their book is stuck - and the home
 * change is POSTed only once every remaining passage has actually verified,
 * never on a mismatch that survives the retry.
 *
 * I4 (controller ruling): a live reservation on the book is resolved BEFORE
 * any bytes move, not left to fail at the home POST after everything has
 * already downloaded. This device's own generate-to-cloud reservation is
 * settled (cancelReservation's generate branch keeps whatever it already
 * uploaded); this device's own move-to-cloud reservation, or any reservation
 * held by another device, refuses outright.
 */
export async function moveToDevice(
  bookId: string,
  onProgress: (done: number, total: number) => void,
  /**
   * Task 16B: the transfer panel's Cancel for a download - there is no
   * reservation to DELETE going this direction (§5 has none), so stopping
   * means aborting the fetches themselves. Checked in the catch below via
   * AbortError, not polled per-chunk: a chunk already held locally needs no
   * network call to finish, and skipping it too would leave a cancelled
   * move partially, silently incomplete instead of cleanly stopped.
   */
  signal?: AbortSignal,
): Promise<MoveOutcome> {
  const store = await IndexedDbAudioStore.open()
  const blocked = await refuseIfRunActive(store, bookId)
  if (blocked) return blocked

  const thisDevice = await store.deviceId()

  // I1: marked from here through the end of this call (cleared in the
  // `finally` below) - presence() reports 'moving' instead of 'stale-here'
  // for this book while it is fresh, and the runner refuses to start a
  // generation run against it, so nothing writes new local state this call
  // is about to read and vouch for.
  await store.markMoving(bookId)
  try {
    let list = await fetchRenditionsList(bookId)
    if (!list) {
      return { ok: false, reason: 'failed', message: 'Could not read this book. Your book is still in the cloud.' }
    }

    if (list.reservation) {
      if (list.reservation.kind === 'generate-to-cloud' && list.reservation.deviceId === thisDevice) {
        // I4: this device's own run is (or was, before a crash) still
        // uploading to the cloud copy - settle it first. cancelReservation's
        // generate-to-cloud branch settles rather than undoes it, so
        // whatever this device already uploaded stays real; only the
        // reservation slot is freed, which the move needs.
        const cancelRes = await fetch(`/api/books/${bookId}/reservation`, {
          method: 'DELETE',
          headers: { 'x-device-id': thisDevice },
        })
        if (!cancelRes.ok && cancelRes.status !== 404) {
          return { ok: false, reason: 'failed', message: 'Could not stop generating. Your book is unchanged.' }
        }
        list = await fetchRenditionsList(bookId)
        if (!list) {
          return { ok: false, reason: 'failed', message: 'Could not read this book. Your book is still in the cloud.' }
        }
      } else if (list.reservation.deviceId === thisDevice) {
        // I4: a move-to-cloud reservation THIS device itself holds - cancel
        // that move first, rather than race it with the opposite one.
        return { ok: false, reason: 'busy', message: 'Cancel the move to the cloud first.' }
      } else {
        // I4: a reservation of either kind held by ANOTHER device - as
        // today, this refuses up front rather than downloading everything
        // only to be told so by the home POST's own ReservationBusyError at
        // the very end.
        return { ok: false, reason: 'busy', message: 'This book is busy on another device. Try again shortly.' }
      }
    }

    // P5-3 (controller ruling): a keyless row - generated on some OTHER
    // device and never uploaded (the book's home was 'cloud' throughout, so
    // moveToCloud's own I3 precheck never ran against it) - is silently
    // skipped by the `remote` filter just below, which only downloads rows
    // that actually have bytes on the server. Left unchecked, the move
    // would finish and flip the book to this device missing exactly those
    // passages, with nothing telling the reader so. Checked before any
    // bytes move: a row this device does not hold AND the server has no
    // file for is refused outright, the same shape as moveToCloud's own
    // 'incomplete-here' outcome (I3) for the same reason in the opposite
    // direction.
    const held = await store.heldRenditions(bookId)
    const heldKeys = new Set(held.map((h) => `${h.chunkId}:${h.providerId}:${h.voiceId}`))
    const missingHere = list.renditions.filter(
      (r) => !r.storageKey && !heldKeys.has(`${r.chunkId}:${r.providerId}:${r.voiceId}`),
    ).length
    if (missingHere > 0) {
      return { ok: false, reason: 'incomplete-here', missing: missingHere }
    }

    const remote = list.renditions.filter((r) => r.storageKey)
    const total = remote.reduce((n, r) => n + (r.sizeBytes ?? 0), 0)
    const estimate = await navigator.storage?.estimate?.()
    if (estimate?.quota !== undefined && estimate.usage !== undefined && estimate.quota - estimate.usage < total) {
      return { ok: false, reason: 'no-room-here', message: 'This browser does not have room for this book.' }
    }
    await navigator.storage?.persist?.()

    useTransferStore.getState().begin(bookId, 'down', total)
    // M8: where the book is if something below THROWS rather than returns
    // - a dropped connection mid-download, a full disk under store.put - so
    // the transfer still ends 'blocked' and the reader is told the truth
    // instead of watching a move that reads 'running' forever.
    let stage: 'downloading' | 'confirming' | 'flipped' = 'downloading'
    try {
      let done = 0
      for (const r of remote) {
        // Part 5 final review, I3: names the passage actually being fetched,
        // so the roll's middle line and the chapter breadcrumb follow the
        // real download order rather than a count into reading order.
        useTransferStore.getState().apply({ type: 'start', bookId, chunkId: r.chunkId, total: r.sizeBytes ?? 0 })
        const have = await store.get(r.chunkId, r.providerId, r.voiceId)
        if (!have || have.size !== r.sizeBytes) {
          // M8: no-store - a cached (possibly partial, possibly stale) response
          // for this same URL must never stand in for a fresh download here.
          let blob = await (await fetch(audioUrl(r.storageKey!, r.id), { cache: 'no-store', signal })).blob()
          if (blob.size !== r.sizeBytes) {
            // One retry (R12e) before this is reported as a failure.
            blob = await (await fetch(audioUrl(r.storageKey!, r.id), { cache: 'no-store', signal })).blob()
          }
          if (blob.size !== r.sizeBytes) {
            const message = 'A passage arrived incomplete. Your book is still in the cloud; try again.'
            // M8: a failed move reports 'blocked', not a transfer stuck
            // forever reading 'running'.
            useTransferStore.getState().apply({ type: 'blocked', bookId, error: message })
            return { ok: false, reason: 'failed', message }
          }
          await store.put({
            chunkId: r.chunkId, bookId, providerId: r.providerId, voiceId: r.voiceId,
            durationMs: r.durationMs, bytes: blob,
          })
        }
        done += r.sizeBytes ?? 0
        useTransferStore.getState().apply({ type: 'done', bookId, chunkId: r.chunkId, total: r.sizeBytes ?? 0 })
        onProgress(done, total)
      }

      // I1: re-verify, right here, immediately before the server hears
      // anything - every rendition this device is about to vouch for, not
      // only the ones the loop above just downloaded (I4: a keyless row,
      // generated on this device and never uploaded, counts as satisfied by
      // still being held). Read fresh rather than trusting the loop's own
      // bookkeeping, in case the local copy changed underneath this call -
      // another tab cleared it, the browser evicted it - between the last
      // write above and now.
      const heldNow = await store.heldRenditions(bookId)
      const heldMap = new Map(heldNow.map((h) => [`${h.chunkId}:${h.providerId}:${h.voiceId}`, h]))
      for (const r of remote) {
        const h = heldMap.get(`${r.chunkId}:${r.providerId}:${r.voiceId}`)
        if (!h || h.sizeBytes !== r.sizeBytes) {
          const message = 'Your local copy changed during the move. Your book is still in the cloud.'
          useTransferStore.getState().apply({ type: 'blocked', bookId, error: message })
          return { ok: false, reason: 'failed', message }
        }
      }

      // Only after every passage above has verified does the server hear
      // about this at all - a client that lied here risks only its own audio
      // (§5), but nothing here should ever let it lie by omission.
      const verified = heldNow.map((h) => ({ chunkId: h.chunkId, providerId: h.providerId, voiceId: h.voiceId }))
      stage = 'confirming'
      const outcome = await postHomeAndConfirm(bookId, thisDevice, verified)
      if (!outcome.ok) {
        useTransferStore.getState().apply({
          type: 'blocked',
          bookId,
          error: 'message' in outcome ? outcome.message : 'failed',
        })
        return outcome
      }
      stage = 'flipped'

      // I4: this device's own outbox for this book, if anything survived from
      // a half-finished generate-to-cloud run, would otherwise try to upload
      // straight into what is now a device book - the flip above already
      // accounted for every passage this device holds.
      for (const entry of await store.outbox(bookId)) {
        await store.dequeue(entry.chunkId, entry.providerId, entry.voiceId)
      }

      // M9: 'arrived', not 'settled' - UploadQueueHost deletes local copies
      // only on a 'settled' event (an UPLOAD's reservation clearing), and
      // must never do that to a book that was just DOWNLOADED to this device.
      useTransferStore.getState().apply({ type: 'arrived', bookId })
      return { ok: true }
    } catch (err) {
      // Task 16B: the reader's own Cancel, not a failure - reported and
      // worded differently so it never reads as something having gone
      // wrong. Checked ahead of every other branch below: an abort mid-flip
      // (stage 'confirming'/'flipped') still needs THOSE messages, since by
      // then bytes have already moved further than a plain "cancelled" would
      // honestly describe.
      if (stage === 'downloading' && err instanceof DOMException && err.name === 'AbortError') {
        const message = 'Cancelled. Your book is still in the cloud.'
        useTransferStore.getState().apply({ type: 'blocked', bookId, error: message })
        return { ok: false, reason: 'failed', message }
      }
      // Nothing is deleted here on any stage: before the flip the cloud copy
      // is still the book and what already downloaded is reused next time;
      // after it, the local copy IS the book.
      const message =
        stage === 'flipped'
          ? 'Your book is now on this device, but tidying up after the move did not finish.'
          : stage === 'confirming'
            ? 'The move may have finished, but this browser could not confirm it. Reopen the book to check.'
            : err instanceof DOMException && err.name === 'QuotaExceededError'
              ? 'This browser is out of space. Your book is still in the cloud.'
              : 'The move stopped partway. Your book is still in the cloud; try again.'
      useTransferStore.getState().apply({ type: 'blocked', bookId, error: message })
      return { ok: false, reason: 'failed', message }
    }
  } finally {
    await store.clearMoving(bookId)
  }
}
