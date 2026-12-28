import { create } from 'zustand'
import type { TransferEvent } from '@/lib/audio/upload-queue'

export type BookTransfer = {
  status: 'running' | 'offline' | 'blocked' | 'done'
  direction: 'up' | 'down'
  totalBytes: number
  doneBytes: number
  current: { chunkId: string; loaded: number; total: number } | null
  finished: string[]
  error?: string
}

const empty = (): BookTransfer => ({
  status: 'running',
  direction: 'up',
  totalBytes: 0,
  doneBytes: 0,
  current: null,
  finished: [],
})

export const useTransferStore = create<{
  byBook: Record<string, BookTransfer>
  /**
   * Fix round 1, issue 4 (controller ruling): bookIds Cancel has
   * tombstoned - see `clear`. Internal bookkeeping, not meant to be read
   * by components; `apply`/`begin` are the only things that consult it.
   */
  cleared: Set<string>
  apply: (e: TransferEvent) => void
  /**
   * `seed`, when given, is T16C's "Resuming · N passages left" (spec §12):
   * the chunk ids already confirmed server-side before this browser ever
   * saw them this session, and the bytes those chunks already account for
   * (`lib/storage/resume-seed.ts`'s `planResumeSeed` computes both from the
   * outbox and the server's own rendition sizes). Omitted for every
   * ordinary call - a fresh moveToCloud/moveToDevice always begins with
   * nothing finished yet, since it is what enqueues every passage itself.
   */
  begin: (
    bookId: string,
    direction: 'up' | 'down',
    totalBytes: number,
    seed?: { finished: string[]; doneBytes: number },
  ) => void
  /**
   * Task 16B: drops this book's transfer state (and tombstones it - see
   * `cleared`). Cancel (either direction) ends the move without the queue
   * or moveToDevice ever reporting a 'done'/'settled'/'arrived' event for
   * it - there is nothing else that would move the panel back to its idle
   * state, so Cancel clears it directly once its own outcome (the
   * reservation deleted, or the download aborted) has been dealt with.
   */
  clear: (bookId: string) => void
}>((set) => ({
  byBook: {},
  cleared: new Set(),
  begin: (bookId, direction, totalBytes, seed) =>
    set((s) => {
      // A fresh, explicit move is the one unambiguous "this book is live
      // again" signal - always lifts whatever tombstone Cancel left. Only
      // clones `cleared` when there is actually something to remove, so
      // this never touches the live Set otherwise.
      let cleared = s.cleared
      if (cleared.has(bookId)) {
        cleared = new Set(cleared)
        cleared.delete(bookId)
      }
      return {
        byBook: {
          ...s.byBook,
          [bookId]: {
            ...empty(),
            direction,
            totalBytes,
            finished: seed?.finished ?? [],
            doneBytes: seed?.doneBytes ?? 0,
          },
        },
        cleared,
      }
    }),
  clear: (bookId) =>
    set((s) => {
      if (!(bookId in s.byBook) && s.cleared.has(bookId)) return s
      const rest = { ...s.byBook }
      delete rest[bookId]
      const cleared = new Set(s.cleared)
      cleared.add(bookId)
      return { byBook: rest, cleared }
    }),
  apply: (e) =>
    set((s) => {
      let cleared = s.cleared
      if (cleared.has(e.bookId)) {
        // Fix round 1, issue 4(a) (controller ruling): a tombstoned book
        // ignores every event until something genuinely starts a new
        // transfer for it - never a straggler from whatever was just
        // cancelled (the 409 an in-flight request for an already-sent
        // chunk gets back once its reservation is deleted, say). A queue
        // 'start' is the one exception: it fires exactly once per chunk,
        // right before the queue actually sends it, so it can only be
        // about a passage freshly pulled from THIS pass's outbox scan -
        // never a replay of the cancelled move's, since Cancel
        // (AudioStudioDrawer.tsx's cancelMove) drains this book's local
        // outbox first. Without this exception a book cancelled once would
        // never show transfer progress again - not even for an unrelated
        // Generate-to-cloud run later, which has no `begin()` call of its
        // own to lift the tombstone.
        if (e.origin === 'queue' && e.type === 'start') {
          cleared = new Set(cleared)
          cleared.delete(e.bookId)
        } else {
          return s
        }
      }
      const existing = s.byBook[e.bookId]
      // Part 5 final review, I2: a queue 'start' after a transfer already
      // reached 'done' is a NEW upload (the next Generate-to-cloud run, say),
      // never a continuation - `done` entries are kept for the exit beat and
      // never removed, so without this the new run inherited the old move's
      // finished list, bytes and direction.
      const t = !existing || (existing.status === 'done' && e.origin === 'queue' && e.type === 'start')
        ? empty()
        : existing
      // Fix round 1, issue 4(b) (controller ruling): every queue event is
      // about an UPLOAD - one that arrives for a book whose live transfer
      // is currently a DOWNLOAD ("Keep it on this device" just began one
      // with `begin(bookId, 'down', …)`) is a straggler from before the
      // flip and must never clobber it with upload-shaped state.
      if (e.origin === 'queue' && t.direction === 'down') {
        return cleared === s.cleared ? s : { byBook: s.byBook, cleared }
      }
      let next: BookTransfer = t
      if (e.type === 'start') next = { ...t, status: 'running', current: { chunkId: e.chunkId!, loaded: 0, total: e.total! } }
      if (e.type === 'progress') next = { ...t, current: { chunkId: e.chunkId!, loaded: e.loaded!, total: e.total! } }
      if (e.type === 'done') next = { ...t, doneBytes: t.doneBytes + e.total!, current: null, finished: [...t.finished, e.chunkId!] }
      if (e.type === 'blocked') next = { ...t, status: 'blocked', error: e.error }
      if (e.type === 'offline') next = { ...t, status: 'offline' }
      // 'arrived' (M9): moveToDevice's own completion event - reaches 'done'
      // the same way 'settled' does, but stays a distinct TYPE so nothing
      // that keys off 'settled' specifically (UploadQueueHost's delete of
      // local copies) can ever mistake a download for an upload finishing.
      if (e.type === 'settled' || e.type === 'arrived') next = { ...t, status: 'done', current: null }
      return { byBook: { ...s.byBook, [e.bookId]: next }, cleared }
    }),
}))
