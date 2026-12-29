'use client'

import { useEffect } from 'react'
import { IndexedDbAudioStore } from '@/lib/audio/browser-store'
import { sendRendition } from '@/lib/audio/transport'
import { UploadQueue, RUN_HEARTBEAT_STALE_MS, type MissingRendition, type SettleOutcome, type TransferEvent } from '@/lib/audio/upload-queue'
import { setLocalQueue, subscribeSignals } from '@/lib/audio/queue-signal'
import { broadcastLocalCleared, broadcastTransferEvent, subscribeTransferRelay } from '@/lib/audio/transfer-relay'
import { useTransferStore } from '@/stores/transferStore'
import { announceLocalCleared } from '@/lib/player/rendition-events'
import type { BrowserAudioStore } from '@/lib/audio/browser-store'

/**
 * Talks to `POST …/reservation/settle` and turns its answer into R8's
 * outcomes - see the controller ruling in lib/audio/upload-queue.ts for why
 * this is richer than the brief's three-state return type. A 409
 * 'incomplete' body's `missing` array has to survive this translation or
 * the queue has no way to know which passages to re-enqueue.
 *
 * A closure over `deviceId`, not a plain function (A, residual review): the
 * route requires x-device-id and refuses (409 'wrong-device') a settle for
 * a reservation this device does not hold - defence in depth against a
 * signal that should already be cloud-mode-only by the time it reaches
 * here (see browser-runner.ts). Treated exactly like 'no-reservation':
 * parked, dropped from toSettle, nothing destructive.
 */
function makeSettle(deviceId: string): (bookId: string) => Promise<SettleOutcome> {
  return async (bookId) => {
    const res = await fetch(`/api/books/${bookId}/reservation/settle`, {
      method: 'POST',
      headers: { 'x-device-id': deviceId },
    })
    if (res.status === 204) return { outcome: 'settled' }
    // E, residual review: the book itself is gone. Distinct from a plain
    // 'error' - a deleted book 404s identically forever, and must stop
    // being retried rather than spin on every future wake().
    if (res.status === 404) return { outcome: 'not-found' }
    if (res.status === 409) {
      const body = (await res.json().catch(() => ({}))) as { error?: string; missing?: MissingRendition[] }
      if (body.error === 'incomplete') return { outcome: 'incomplete', missing: body.missing ?? [] }
      if (body.error === 'no-reservation' || body.error === 'wrong-device') return { outcome: 'no-reservation' }
    }
    return { outcome: 'error' }
  }
}

/**
 * I1, final review: books this device holds a LIVE reservation for, per the
 * server's own view - what seeds `toSettle` at host start. Without this, a
 * book whose upload finished (and outbox emptied) before this particular
 * queue instance existed - a reload right after the last upload, or a run
 * that ended while no host was mounted at all - would never be settled,
 * because nothing IN this browser session ever saw it need settling.
 * Best-effort: a failed read here just means this pass relies on a later
 * wake()/resume() instead, the same as any other transient network error.
 */
async function reservedBookIds(deviceId: string, signal: AbortSignal): Promise<string[]> {
  try {
    const res = await fetch('/api/storage', { signal })
    if (!res.ok) return []
    const summary = (await res.json()) as {
      books: { id: string; reservation: { deviceId: string } | null }[]
    }
    return summary.books.filter((b) => b.reservation?.deviceId === deviceId).map((b) => b.id)
  } catch {
    return []
  }
}

/**
 * R12c (controller ruling, overrides the brief's plain "on settled, delete
 * the book"): a 204 settle for THIS reservation does not mean nothing else
 * is still touching the book - a run for a DIFFERENT voice of the same book
 * can be generating (and therefore holding a live heartbeat) at the very
 * moment an earlier upload's reservation settles, and deleting local copies
 * then would erase audio that heartbeat says is still being read from this
 * device. Re-checked HERE, at delete time, rather than trusting whatever the
 * heartbeat said when the settle event was reported - time passes between
 * the two, long enough for a run to have started in between.
 *
 * A plain async function, not a hook: it has no state or lifecycle of its
 * own, and keeping it free of React lets it run from `report` (a plain
 * callback) and be exercised directly in a test without mounting anything.
 */
export async function clearLocalCopiesIfIdle(store: BrowserAudioStore, bookId: string): Promise<void> {
  const since = await store.runActiveSince(bookId)
  const runStillGoing = since !== null && Date.now() - since < RUN_HEARTBEAT_STALE_MS
  if (runStillGoing) return
  await store.deleteBook(bookId)
  announceLocalCleared(bookId)
  // P5-6: this tab's own player already heard it (the line above); every
  // OTHER open tab's does not until this crosses BroadcastChannel.
  broadcastLocalCleared(bookId)
}

export function UploadQueueHost({ userId }: { userId: string }) {
  // P5-6: every tab applies transfer events and local-cleared signals to
  // its OWN transfer store and window, not only whichever tab happens to
  // hold the upload queue's Web Lock below - a tab that never acquires the
  // lock (another tab already holds it) would otherwise never learn a move
  // even finished. Independent of the lock effect: this one runs in every
  // tab, always.
  useEffect(() => {
    return subscribeTransferRelay(
      (event) => useTransferStore.getState().apply(event),
      (bookId) => announceLocalCleared(bookId),
    )
  }, [])

  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.locks) return
    const stop = new AbortController()
    // Web Locks: two tabs never upload the same passage. The second tab
    // waits here and takes over if the first one closes.
    void navigator.locks
      .request('audio-upload', { signal: stop.signal }, async () => {
        const store = await IndexedDbAudioStore.open()
        // M8, final review: a sign-out (or navigation) mid-open must release
        // the lock rather than go on to build a queue nobody will ever stop
        // cleanly - checked after EVERY await in this callback.
        if (stop.signal.aborted) return
        const deviceId = await store.deviceId()
        if (stop.signal.aborted) return

        const queue = new UploadQueue({
          store,
          send: sendRendition,
          settle: makeSettle(deviceId),
          deviceId,
          // R12d: this queue instance only ever sends, settles for, or
          // dequeues entries that carry this userId (or none at all, for
          // entries written before that field existed) - see drain()'s
          // filter.
          userId,
          report: (raw) => {
            // Fix round 1, issue 4: tagged here, at the one boundary where
            // an event is KNOWN to have come from the upload queue (always
            // an upload) - never inside upload-queue.ts itself, and never
            // by lib/audio/moves.ts's own direct apply() calls, which
            // already know their own direction.
            const e: TransferEvent = { ...raw, origin: 'queue' }
            useTransferStore.getState().apply(e)
            // P5-6: every other open tab's transfer store hears this too.
            broadcastTransferEvent(e)
            // R12c: local copies are transit copies once a move-to-cloud
            // reservation exists; a settle is the server's confirmation
            // every one of them arrived, so - unless something is still
            // actively writing more - this browser's job holding them is
            // done.
            if (e.type === 'settled') void clearLocalCopiesIfIdle(store, e.bookId)
          },
        })
        setLocalQueue(queue)
        // I2(b): forwards wake/resume/runEnded posted by other tabs (the
        // runner may be in a tab that does not hold this lock) to this
        // queue.
        const unsubscribeSignals = subscribeSignals()
        const wake = () => queue.wake()
        window.addEventListener('online', wake)
        document.addEventListener('visibilitychange', wake)

        const cleanup = () => {
          window.removeEventListener('online', wake)
          document.removeEventListener('visibilitychange', wake)
          unsubscribeSignals()
          setLocalQueue(null)
          queue.stop()
        }

        const seedIds = await reservedBookIds(deviceId, stop.signal)
        if (stop.signal.aborted) {
          cleanup()
          return
        }
        queue.seedToSettle(seedIds)
        queue.wake()

        await new Promise<void>((resolve) => {
          stop.signal.addEventListener('abort', () => resolve(), { once: true })
        })
        cleanup()
      })
      .catch(() => {})
    return () => stop.abort()
    // M5, final review: rebuilds the whole queue (releasing and
    // re-acquiring the Web Lock) when the signed-in user changes - R12d's
    // per-user filter is captured in this closure at queue construction
    // time, so an empty dependency list would leave a queue built for the
    // FIRST account running (and filtering) forever, even after switching
    // to a second account in the same browser tab.
  }, [userId])
  return null
}
