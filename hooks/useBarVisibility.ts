'use client'

import { useEffect, useReducer, type RefObject } from 'react'
import { useReaderChrome } from '@/stores/readerChromeStore'

export type BarEvent =
  | { kind: 'scroll'; dy: number }
  | { kind: 'pointerTop'; inZone: boolean }
  | { kind: 'escape' }
  | { kind: 'idle' }
  | { kind: 'focus'; inside: boolean }

export type BarState = {
  shown: boolean
  pointerInZone: boolean
  focusInside: boolean
  /** Distance scrolled in the current direction: negative up, positive down. */
  travel: number
  /** Shown by a scroll up, which keeps it until the reader scrolls down. */
  byScroll: boolean
}

/** A scroll up shorter than this is reading jitter, not a request for the bar. */
const SCROLL_UP_PX = 40
/** A scroll down shorter than this is the bounce at the end of a fling. */
const SCROLL_DOWN_PX = 24
/** How long the bar lingers once nothing is asking for it. */
export const IDLE_MS = 2500
/** The band at the top of the window that summons the bar. */
export const TOP_ZONE_PX = 80

/**
 * The bar's whole decision, kept pure so it can be tested without a browser.
 * `held` means something needs the bar to stay: an open panel, or the tour.
 * Focus inside the bar holds it too - a keyboard user who tabbed into it
 * must be able to see where they are.
 */
export function barReducer(s: BarState, e: BarEvent, held: boolean): BarState {
  const stays = held || s.focusInside
  switch (e.kind) {
    case 'scroll': {
      // Added up per direction: a touch scroll arrives as many small steps,
      // and no one of them is ever 40px.
      const travel = Math.sign(e.dy) === Math.sign(s.travel) ? s.travel + e.dy : e.dy
      if (travel <= -SCROLL_UP_PX) return { ...s, travel, shown: true, byScroll: true }
      if (travel >= SCROLL_DOWN_PX && !stays && !s.pointerInZone) return { ...s, travel, shown: false, byScroll: false }
      return { ...s, travel }
    }
    case 'pointerTop':
      return { ...s, pointerInZone: e.inZone, shown: e.inZone ? true : s.shown }
    case 'escape':
      return { ...s, shown: true }
    case 'idle':
      return stays || s.pointerInZone || s.byScroll ? s : { ...s, shown: false }
    case 'focus':
      return { ...s, focusInside: e.inside, shown: e.inside ? true : s.shown }
  }
}

const isHeld = () => {
  const { panel, pinned } = useReaderChrome.getState()
  return panel !== null || pinned
}

/**
 * Whether the reader's bar is on screen, and a dispatch for the page's own
 * signals (a tap on the text, on a phone). Starts shown, so arriving on a
 * book says where the controls are, then idles away. Only a mouse summons
 * it by position: a touch has no hover.
 */
export function useBarVisibility(barRef: RefObject<HTMLElement | null>): [boolean, (e: BarEvent) => void] {
  const held = useReaderChrome((s) => s.panel !== null || s.pinned)
  const [state, dispatch] = useReducer((s: BarState, e: BarEvent) => barReducer(s, e, isHeld()), {
    shown: true,
    pointerInZone: false,
    focusInside: false,
    travel: 0,
    byScroll: false,
  })

  useEffect(() => {
    let lastY = Math.max(0, window.scrollY)
    let timer: ReturnType<typeof setTimeout> | null = null
    const armIdle = () => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => dispatch({ kind: 'idle' }), IDLE_MS)
    }
    const onScroll = () => {
      // Clamped: iOS overscrolls past the top and springs back, which would
      // read as a scroll down the moment the reader reaches the start.
      const y = Math.max(0, window.scrollY)
      dispatch({ kind: 'scroll', dy: y - lastY })
      lastY = y
      armIdle()
    }
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return
      dispatch({ kind: 'pointerTop', inZone: e.clientY <= TOP_ZONE_PX })
      armIdle()
    }
    const onKey = (e: KeyboardEvent) => {
      // Esc with a panel open closes the panel (the dialog's own job).
      if (e.key === 'Escape' && !useReaderChrome.getState().panel) {
        dispatch({ kind: 'escape' })
        armIdle()
      }
    }
    const onFocus = () =>
      dispatch({ kind: 'focus', inside: Boolean(barRef.current?.contains(document.activeElement)) })
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('pointermove', onMove)
    window.addEventListener('keydown', onKey)
    document.addEventListener('focusin', onFocus)
    document.addEventListener('focusout', onFocus)
    armIdle()
    return () => {
      if (timer) clearTimeout(timer)
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('keydown', onKey)
      document.removeEventListener('focusin', onFocus)
      document.removeEventListener('focusout', onFocus)
    }
  }, [barRef])

  return [state.shown || held, dispatch]
}
