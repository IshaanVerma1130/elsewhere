/**
 * Whether - and how - to seed the transfer store with "Resuming · N
 * passages left" when the Studio opens after a reload interrupted an
 * upload mid-move (spec §12, moved here from Task 16B).
 *
 * A page reload loses nothing real - the outbox and the server's
 * reservation both survive it - but it DOES lose the transfer store's own
 * in-memory state, so the panel would otherwise show nothing at all until
 * UploadQueueHost's next drain pass reaches this book and the queue starts
 * reporting events again. This fills that gap: pure so the one decision
 * that matters (never clobbering an entry that is already live) is
 * testable without a browser, IndexedDB or a running queue.
 */

export type ReservationForResume = { kind: string; deviceId: string; bytes: number } | null

export type ResumeSeedInput = {
  /** This book's live reservation from GET /api/storage, or null. */
  reservation: ReservationForResume
  /** This device's own id (IndexedDbAudioStore.deviceId()). */
  deviceId: string
  /** Every chunk id still waiting in this browser's outbox for this book. */
  outboxChunkIds: string[]
  /** Every passage in the move's scope, in chunk order (SynthesisPanel's transferLines). */
  lineChunkIds: string[]
  /**
   * Whether the transfer store already holds ANY entry for this book -
   * running, offline, blocked, or done. A 'done' entry is mid-exit
   * (WhereItLives holds it a couple of seconds to be read before it
   * leaves) and resetting it out from under that would be exactly the
   * same clobber as resetting a live one.
   */
  hasEntry: boolean
  /**
   * Fix round 1 (controller ruling): whether stores/transferStore.ts's own
   * `cleared` set already tombstones this book - the reader pressed
   * Cancel, and nothing since has been an explicit `begin()` or a queue
   * `'start'` (the only two things `apply()` lets lift a tombstone). A
   * stale reload resuming what the reader just cancelled would be the same
   * clobber `hasEntry` already guards against, just arriving a moment
   * later instead of finding the entry still there.
   */
  tombstoned: boolean
  /**
   * Fix round 1: sizeBytes for every rendition the server already holds
   * (a row with `storageKey` set), keyed by chunkId - from
   * GET /api/books/[id]/renditions. Used only to seed `doneBytes` for the
   * chunk ids this plan marks `finished`; a finished id absent here (should
   * not happen - "finished" means the server already has it) contributes 0
   * rather than throwing.
   */
  serverSizes: Record<string, number>
}

export type ResumeSeedPlan = {
  totalBytes: number
  /**
   * Fix round 1 (Important): seeded from `serverSizes`, not left at 0.
   * Without this the byte bar and its `aria-valuetext` restarted at 0 and
   * understated real progress for the rest of the session - a book 280MB
   * into a 300MB move read as freshly begun.
   */
  doneBytes: number
  /** Chunk ids to seed as already confirmed - every line not still in the outbox. */
  finished: string[]
  /** The courtesy count: how many passages are still waiting to go up. */
  left: number
}

/**
 * Null means don't seed: nothing is reserved here, the reservation belongs
 * to another device (this browser has nothing to resume) or is not a move
 * to the cloud (a generate run's upload has no whole-book total), the outbox is
 * already empty (there is nothing left to resume), an entry already exists
 * for this book, or this book is tombstoned (Cancel, and nothing has lifted
 * it since).
 */
export function planResumeSeed(input: ResumeSeedInput): ResumeSeedPlan | null {
  if (input.hasEntry) return null
  if (input.tombstoned) return null
  if (!input.reservation) return null
  if (input.reservation.deviceId !== input.deviceId) return null
  // Part 5 final review, I2: only a move-to-cloud has a total that matches
  // the whole book. A generate-to-cloud reservation's bytes are that run's
  // own estimate, so seeding from it would print a byte figure and a
  // passage count that describe nothing - its entry comes from the queue's
  // own events instead.
  if (input.reservation.kind !== 'move-to-cloud') return null
  if (input.outboxChunkIds.length === 0) return null

  const outboxSet = new Set(input.outboxChunkIds)
  const finished = input.lineChunkIds.filter((id) => !outboxSet.has(id))
  const doneBytes = finished.reduce((n, id) => n + (input.serverSizes[id] ?? 0), 0)
  return { totalBytes: input.reservation.bytes, doneBytes, finished, left: input.outboxChunkIds.length }
}
