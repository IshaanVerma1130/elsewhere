/**
 * A one-way notification from SynthesisPanel to PlayerBar that new audio
 * exists for a book.
 *
 * They are siblings under a server component (`app/books/[id]/page.tsx`), so
 * there is no shared client parent to hold this in React state, and lifting
 * one would mean turning the page's whole subtree into a client component.
 * A window event costs nothing when no generation is running - unlike the
 * obvious alternative of polling the manifest on a timer, which would keep
 * fetching for every reader who simply opens a partly-generated book and
 * never presses Generate.
 *
 * Deliberately carries only the bookId: the listener refetches the manifest
 * for the voice IT is playing, which is not necessarily the voice being
 * generated. Passing entries through here would let the panel's voice
 * silently replace the player's.
 */
export const RENDITION_PROGRESS_EVENT = 'audiobook:rendition-progress'

/**
 * `removed`: audio was deleted rather than made. Listeners refetch at once
 * instead of coalescing, and even when their timeline was already complete -
 * the shortcut that skips a refetch for a fully generated book is exactly
 * wrong here, and a delete is one event, not a burst of hundreds.
 */
export type RenditionProgressDetail = { bookId: string; removed?: boolean }

export function announceRenditionProgress(bookId: string, opts: { removed?: boolean } = {}): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(
    new CustomEvent<RenditionProgressDetail>(RENDITION_PROGRESS_EVENT, {
      detail: { bookId, ...(opts.removed ? { removed: true } : {}) },
    }),
  )
}

/**
 * A one-way notification from UploadQueueHost to PlayerBar that this
 * browser's copies of a book's audio were just deleted (Part 4 R12c): after
 * a move-to-cloud reservation settles and no run is still holding the
 * heartbeat, the transit copies IndexedDB was keeping are gone, so the
 * player must stop resolving them to blob URLs that now point at nothing
 * and fall back to the server route (§5, invariant 3 - nothing is deleted
 * from the source until the destination is confirmed, so by the time this
 * fires the server copy is already the truth).
 *
 * The same window-event channel as RENDITION_PROGRESS_EVENT, for the same
 * reason: UploadQueueHost and PlayerBar are not in the same client subtree
 * (the host mounts once from the root layout), so there is no shared React
 * state to carry this through.
 */
export const AUDIO_LOCAL_CLEARED_EVENT = 'audiobook:local-cleared'

export type LocalClearedDetail = { bookId: string }

export function announceLocalCleared(bookId: string): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(
    new CustomEvent<LocalClearedDetail>(AUDIO_LOCAL_CLEARED_EVENT, {
      detail: { bookId },
    }),
  )
}

/**
 * This browser's held audio for a book changed (a run stored a chunk, a
 * backup was restored): every reader of the held set should read it again.
 *
 * A broadcast rather than a call because there can be two readers of the same
 * book - the page's and the transport's, which now lives in the root layout
 * and survives navigation - and neither can reach the other's React state.
 * `chunkId`, when given, names the chunk just written, so a cached blob URL
 * for the old bytes can be dropped.
 */
export const AUDIO_HELD_EVENT = 'audiobook:local-held'

export type HeldChangedDetail = { bookId: string; chunkId?: string }

export function announceHeldChanged(bookId: string, chunkId?: string): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(
    new CustomEvent<HeldChangedDetail>(AUDIO_HELD_EVENT, { detail: { bookId, chunkId } }),
  )
}
