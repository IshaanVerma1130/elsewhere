import { create } from 'zustand'

export type ReaderPanel = 'contents' | 'opening' | 'notes' | 'bookmarks' | 'settings' | 'menu' | null

/**
 * The reader's chrome: which panel is open, and whether something (an open
 * panel, the tour) is holding the hidden bar on screen. One panel at a
 * time - opening one closes the other, as Apple Books does.
 */
export const useReaderChrome = create<{
  panel: ReaderPanel
  open: (p: Exclude<ReaderPanel, null>) => void
  close: () => void
  pinned: boolean
  setPinned: (on: boolean) => void
  /**
   * The player's pill has sunk into the page while narration plays. Held
   * here, not in the pill, because the phone's menu button is the pill's
   * neighbour and sinks with it.
   */
  resting: boolean
  setResting: (on: boolean) => void
}>((set) => ({
  panel: null,
  open: (panel) => set({ panel }),
  close: () => set({ panel: null }),
  pinned: false,
  setPinned: (pinned) => set({ pinned }),
  resting: false,
  setResting: (resting) => set({ resting }),
}))
