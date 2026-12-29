import { create } from 'zustand'

/**
 * A remote control for the book page's narration panel, NOT the run.
 *
 * The run itself lives in lib/synthesis/run-controller.ts and outlives the
 * page; its state is in stores/runStore.ts, which is what anything asking
 * "is something generating?" reads. This handle is only what belongs to the
 * page on screen: its book's count as the page sees it (server manifest
 * plus what this browser holds), and the panel's own actions - starting a
 * run the way the panel would (voice, storage choice, reservation) and
 * opening its Studio - for the running head, the transport and the finish
 * panel, which sit outside the panel's tree.
 *
 * Registered while the panel is mounted and cleared on unmount, so nothing
 * holds a callback into a page that is gone.
 */
export type SynthesisHandle = {
  /** T16C: lets an ambient surface (the running head's chip) look up this book's own transfer state - useTransferStore.byBook[bookId] - without a second prop just for that. */
  bookId: string
  ready: number
  total: number
  /** Duration of what's currently generated, in ms - the same figure behind the ribbon's "N min ready to play". */
  voicedMs: number
  start: () => void
  stop: () => void
  openStudio: () => void
  /** Set when the book cannot be narrated (a comic): the bar offers nothing to listen to. */
  unnarratable?: boolean
}

export type SynthesisState = {
  /** Null until a panel mounts, and again once it unmounts. */
  handle: SynthesisHandle | null
  setHandle: (handle: SynthesisHandle | null) => void
}

export const useSynthesisStore = create<SynthesisState>((set) => ({
  handle: null,
  setHandle: (handle) => set({ handle }),
}))
