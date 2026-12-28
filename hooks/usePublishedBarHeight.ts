'use client'

import { useEffect, type RefObject } from 'react'

/** Read by anything that must float clear of the transport. */
export const PLAYER_BAR_HEIGHT_VAR = '--player-bar-height'

/**
 * Publishes how much of the transport is actually covering the page, as a CSS
 * custom property on the document element.
 *
 * A constant offset cannot work here. The transport is one height with the
 * scrubber drawer open and another with it collapsed, so anything floating
 * above it with a fixed `bottom` is either hovering in empty space or hidden
 * behind the bar - the latter is exactly how the "back to the narration" pill
 * disappeared whenever the drawer was open.
 *
 * Measured as `innerHeight - top` rather than the element's own height,
 * because collapsing slides the bar down with a transform: its height never
 * changes, only how much of it is still on screen.
 *
 * A custom property rather than lifted state, because the two components are
 * in unrelated trees - the transport is a sibling of the reader, not an
 * ancestor - and CSS is the one channel they already share.
 *
 * `scope` is for a transport docked inside a box of its own (a landing
 * stage): the height is published on that box instead, measured against the
 * box's foot rather than the window's, so the reader inside it - which reads
 * the property from its scroller (lib/reader/glide.ts) - keeps its reading
 * line clear of the bar, and the page around the box is not padded for a
 * bar that is not floating over it.
 */
export function usePublishedBarHeight(
  ref: RefObject<HTMLElement | null>,
  deps: unknown[] = [],
  scope: RefObject<HTMLElement | null> | null = null,
) {
  useEffect(() => {
    const el = ref.current
    const root = scope ? scope.current : document.documentElement
    if (!root) return
    if (!el) {
      root.style.setProperty(PLAYER_BAR_HEIGHT_VAR, '0px')
      return
    }

    const foot = () => (scope ? root.getBoundingClientRect().bottom : window.innerHeight)
    const publish = () => {
      const visible = Math.max(0, foot() - el.getBoundingClientRect().top)
      root.style.setProperty(PLAYER_BAR_HEIGHT_VAR, `${Math.round(visible)}px`)
    }

    publish()
    const observer = new ResizeObserver(publish)
    observer.observe(el)
    window.addEventListener('resize', publish)
    // The collapse is a transition, so the final position is only true once it
    // has finished. Without this the pill would settle against where the bar
    // used to be.
    el.addEventListener('transitionend', publish)

    return () => {
      observer.disconnect()
      window.removeEventListener('resize', publish)
      el.removeEventListener('transitionend', publish)
      root.style.setProperty(PLAYER_BAR_HEIGHT_VAR, '0px')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ref, scope, ...deps])
}
