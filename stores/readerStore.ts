import { create } from 'zustand'

export type ReaderState = {
  /**
   * Whether the page should keep the narrated line in view.
   *
   * Shared state rather than a prop, because the two things that turn it off
   * are rendered in different trees: the reader itself (when the listener
   * scrolls away by hand) and the contents list in the left margin (when they
   * jump to a chapter). ChapterNav is rendered by a SERVER component and so
   * cannot be handed a callback at all - without a store, clicking a chapter
   * would be yanked straight back to wherever the narration is.
   */
  following: boolean
  setFollowing: (following: boolean) => void
  /**
   * Whether the spoken word is underlined. The saved reading setting,
   * mirrored here because the toggle (TypeSize) and the reader that paints
   * the word are in different trees, and turning it off must not wait for a
   * reload.
   */
  wordHighlight: boolean
  setWordHighlight: (on: boolean) => void
  /**
   * The chapter at the top of the text - the one on screen - which the
   * running head names and the contents list marks. Null until the page
   * has been measured, when both fall back to the narration's chapter.
   *
   * Not the narration's chapter: that only moves while audio plays, so
   * jumping to a chapter with nothing playing left both on the first one.
   */
  viewChapterId: string | null
  setViewChapterId: (id: string | null) => void
  /**
   * The chapter the reader last jumped to from the contents list.
   *
   * Its play control stays revealed rather than waiting for a hover. Arriving
   * somewhere on purpose and finding nothing there is the worst outcome for
   * an affordance that only exists on hover - and on a touch screen there is
   * no hover at all, so it would never appear.
   */
}

export const useReaderStore = create<ReaderState>((set) => ({
  // On by default: following the narration is the reason to have the text on
  // screen at all. Turning it off is a deliberate act by the reader.
  following: true,
  setFollowing: (following) => set({ following }),
  wordHighlight: true,
  setWordHighlight: (wordHighlight) => set({ wordHighlight }),
  viewChapterId: null,
  setViewChapterId: (viewChapterId) => set({ viewChapterId }),
}))
