import { createContext, useContext, useMemo, type RefObject } from 'react'

/**
 * What the reader scrolls: the window, or one element standing in for it.
 *
 * The reader was written for a page of its own, so following the narration
 * moved the window. The landing shows the real reader inside a box on a long
 * page (components/landing/stage/ReaderStage.tsx), and there the follow has
 * to move the box: moving the window dragged the visitor down the landing to
 * whichever demo was playing. Null, the default, is the window, so the
 * reader on its own page behaves exactly as it always has.
 *
 * A ref, not the element. Given the element (held in state), a stage's
 * first commit handed down null: the reader inside ran its first effects
 * against the window, and its first placement jumped the landing page. A
 * ref is attached before any effect runs, and is read at call time.
 */
export const ScrollRootContext = createContext<RefObject<HTMLElement | null> | null>(null)

export type ScrollRoot = {
  /** The element that scrolls, or null for the window. */
  el: HTMLElement | null
  /** How far it is scrolled, in px. */
  top(): number
  /** The height of what can be seen of it, in px. */
  height(): number
  scrollTo(y: number): void
}

/**
 * A ScrollRoot for the element `ref` holds, read lazily on every call.
 * Plain, not a hook, so the non-React helpers in glide.ts can be handed one
 * by the hook that calls them rather than reading which root is current
 * from global state. Before the element exists it scrolls nothing - never
 * the window.
 */
export function scrollRootFor(ref: RefObject<HTMLElement | null>): ScrollRoot {
  return {
    get el() {
      return ref.current
    },
    top: () => ref.current?.scrollTop ?? 0,
    height: () => ref.current?.clientHeight ?? 0,
    scrollTo: (y) => {
      if (ref.current) ref.current.scrollTop = y
    },
  }
}

export const WINDOW_ROOT: ScrollRoot = {
  el: null,
  top: () => window.scrollY,
  height: () => window.innerHeight,
  scrollTo: (y) => window.scrollTo(0, y),
}

/** The scroll root this part of the tree reads and moves. */
export function useScrollRoot(): ScrollRoot {
  const ref = useContext(ScrollRootContext)
  return useMemo(() => (ref ? scrollRootFor(ref) : WINDOW_ROOT), [ref])
}
