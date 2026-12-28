import { create } from 'zustand'
import type { ReaderChunk, ReaderMark } from '@/components/reader/ReaderPane'

/**
 * The marks in the open book, and the passages they point into.
 *
 * A store rather than useMarks' own state because the index that lists
 * them opens from the running head - a different tree, under a server
 * component that cannot hand anything down. readerStore exists for the
 * same reason.
 *
 * The chunks are the ones the reader already holds, published here by
 * reference. Sending them from the server a second time would put the
 * whole book's text in the page payload twice.
 */
export type MarksState = {
  marks: ReaderMark[]
  chunks: ReaderChunk[]
  setMarks: (next: ReaderMark[] | ((prev: ReaderMark[]) => ReaderMark[])) => void
  setChunks: (chunks: ReaderChunk[]) => void
}

/**
 * A marks store of its own. The reader uses the one below; a demo that runs
 * the real marking code beside a real reader (the landing page) makes its
 * own, so its marks never land in, or clear, the reader's.
 */
export const createMarksStore = () =>
  create<MarksState>((set) => ({
    marks: [],
    chunks: [],
    setMarks: (next) =>
      set((s) => ({ marks: typeof next === 'function' ? next(s.marks) : next })),
    setChunks: (chunks) => set({ chunks }),
  }))

export type MarksStore = ReturnType<typeof createMarksStore>

export const useMarksStore: MarksStore = createMarksStore()
