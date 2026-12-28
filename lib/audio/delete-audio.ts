import type { BrowserAudioStore } from './browser-store'
import { RUN_HEARTBEAT_STALE_MS } from './upload-queue'
import { MOVE_MARKER_STALE_MS } from './moves'
import { useRunStore } from '@/stores/runStore'
import { useTransferStore } from '@/stores/transferStore'
import { announceHeldChanged, announceLocalCleared, announceRenditionProgress } from '@/lib/player/rendition-events'
import { broadcastLocalCleared } from './transfer-relay'
import { releaseOwnReservation, runLiveInThisBrowser } from './run-lock'

export type DeleteScope = { kind: 'all' } | { kind: 'voice'; providerId: string; voiceId: string }
export type DeleteOutcome = { ok: true } | { ok: false; message: string }

/**
 * Why audio cannot be deleted from here right now, judged from what this
 * browser can see without asking the server, or null. Checked again live,
 * at the press (deleteAudio below), since a run or a transfer can begin
 * between a render and a click.
 *
 * Each refusal protects a writer that would otherwise land after the
 * delete: a run in this tab stores passages straight back into what is
 * being cleared; a transfer here is uploading or downloading the very
 * passages; a run in another tab of this browser leaves only its heartbeat.
 */
export function whyDeleteIsBlocked(bookId: string): string | null {
  const run = useRunStore.getState()
  if (run.bookId === bookId && run.phase !== 'idle') return 'Stop generating first.'
  const transfer = useTransferStore.getState().byBook[bookId]
  if (transfer && transfer.status !== 'done') {
    return transfer.direction === 'down'
      ? 'This book is moving to this device. Delete once it has arrived.'
      : 'This book’s audio is still uploading. Delete once it finishes.'
  }
  return null
}

const fresh = (since: number | null, staleMs: number) => since !== null && Date.now() - since < staleMs

/**
 * Deletes a book's audio - one voice, or all of it - everywhere it is:
 * the server's renditions and cloud files (freeing the quota), and this
 * browser's own copies together with any of them still queued to upload,
 * so nothing deleted can be sent back up. The book, its text, marks and
 * reading position stay; with nothing left, the book's home is reset and
 * "Store in" is offered again.
 *
 * What is refused, and why:
 * - Anything live in this browser (whyDeleteIsBlocked, plus another tab's
 *   run heartbeat or move marker): those writers would put audio back.
 * - Anything live on another device: the server refuses while the book
 *   holds a reservation (a cloud run, a move to the cloud), whoever holds
 *   it. A reservation THIS browser holds with nothing running here is a
 *   leftover from a run that died (a closed tab) and would otherwise block
 *   the delete for its whole seven-day life, so it is released first - it
 *   only ever covers audio this delete removes anyway.
 * - A device book from a browser that is not its home: the only copy is in
 *   that browser, which this one cannot reach.
 *
 * Server first, then local: a refused or failed server delete leaves every
 * copy exactly where it was.
 */
export async function deleteAudio({
  bookId,
  home,
  scope,
  store,
}: {
  bookId: string
  /** The book's home as this page last read it; null when it has none. */
  home: 'cloud' | 'device' | null
  scope: DeleteScope
  store: BrowserAudioStore | null
}): Promise<DeleteOutcome> {
  const blocked = whyDeleteIsBlocked(bookId)
  if (blocked) return { ok: false, message: blocked }
  if (store) {
    // The run lock answers for a page that died mid-run; the heartbeat it
    // leaves behind would refuse for two minutes. Only a browser without
    // Web Locks falls back to the heartbeat.
    const live = await runLiveInThisBrowser(bookId)
    if (live === true || (live === null && fresh(await store.runActiveSince(bookId), RUN_HEARTBEAT_STALE_MS))) {
      return { ok: false, message: 'This book is generating in another tab. Stop it there first.' }
    }
    if (fresh(await store.movingSince(bookId), MOVE_MARKER_STALE_MS)) {
      return { ok: false, message: 'This book is moving to this device. Delete once it has arrived.' }
    }
  }
  const deviceId = store ? await store.deviceId() : null

  if (home !== null) {
    const query = new URLSearchParams()
    if (home === 'device') query.set('home', 'device')
    if (scope.kind === 'voice') query.set('voice', scope.voiceId)
    const qs = query.toString()
    const send = () =>
      fetch(`/api/books/${bookId}/audio${qs ? `?${qs}` : ''}`, {
        method: 'DELETE',
        headers: deviceId ? { 'x-device-id': deviceId } : undefined,
      })
    let res = await send()
    if (res.status === 409 && (await errorOf(res)) === 'busy' && deviceId && (await releaseOwnReservation(bookId, deviceId))) {
      res = await send()
    }
    if (!res.ok) return { ok: false, message: refusal(res.status, await errorOf(res)) }
  }

  if (store) {
    if (scope.kind === 'all') await store.deleteBook(bookId)
    else await store.deleteVoice(bookId, scope.providerId, scope.voiceId)
  }
  // Every reader of this book's audio looks again: the held set, presence,
  // the manifest the transport and the reader play from, and other tabs.
  announceHeldChanged(bookId)
  announceLocalCleared(bookId)
  broadcastLocalCleared(bookId)
  announceRenditionProgress(bookId, { removed: true })
  return { ok: true }
}

const bodies = new WeakMap<Response, Promise<string | null>>()
/** The `error` code of a JSON error body, read once however often it is asked for. */
function errorOf(res: Response): Promise<string | null> {
  let body = bodies.get(res)
  if (!body) {
    body = res
      .json()
      .then((b: { error?: string }) => b?.error ?? null)
      .catch(() => null)
    bodies.set(res, body)
  }
  return body
}

function refusal(status: number, error: string | null): string {
  if (status === 404) return 'This book no longer exists.'
  if (error === 'busy') return 'This book is generating or moving in another browser. Delete once that has finished.'
  if (error === 'wrong-device') return 'This book’s audio is in another browser. Delete it from there.'
  if (error === 'not-cloud' || error === 'not-device') return 'Where this book’s audio lives has just changed. Try again.'
  return 'The audio could not be deleted. Nothing was removed.'
}
