import { create } from 'zustand'

/** A bookmark as the reader holds it: a spot in one passage's text. */
export type Bookmark = { id: string; chunkId: string; start: number; createdAt: string }

/**
 * The open book's bookmarks. A store because the list opens from the bar
 * and the menu, a different tree from the button that adds to it, under a
 * server component that cannot hand anything down - marksStore's reason.
 */
export const useBookmarksStore = create<{
  bookmarks: Bookmark[]
  set: (next: Bookmark[]) => void
  add: (b: Bookmark) => void
  remove: (id: string) => void
}>((set) => ({
  bookmarks: [],
  set: (bookmarks) => set({ bookmarks }),
  add: (b) => set((s) => ({ bookmarks: [...s.bookmarks, b] })),
  remove: (id) => set((s) => ({ bookmarks: s.bookmarks.filter((b) => b.id !== id) })),
}))
