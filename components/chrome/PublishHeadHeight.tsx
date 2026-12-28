'use client'

import { useEffect, useRef } from 'react'

/** Read by the page's scrollbar, which starts below the running head. */
export const HEAD_HEIGHT_VAR = '--head-height'

/**
 * Publishes the running head's height as a CSS custom property, the way
 * the transport publishes its own (usePublishedBarHeight).
 *
 * The page scrollbar's track starts below it (globals.css): the head sits
 * over the page, so a scrollbar running up beside it began above the text
 * it scrolls. Measured rather than assumed, because the head changes
 * height with the viewport and vanishes in focus mode.
 *
 * Renders an empty span inside the header; a server component cannot
 * measure itself.
 */
export function PublishHeadHeight() {
  const probe = useRef<HTMLSpanElement | null>(null)
  useEffect(() => {
    const head = probe.current?.closest('header')
    const root = document.documentElement
    if (!head) return
    const publish = () => root.style.setProperty(HEAD_HEIGHT_VAR, `${Math.round(head.getBoundingClientRect().height)}px`)
    publish()
    const observer = new ResizeObserver(publish)
    observer.observe(head)
    return () => {
      observer.disconnect()
      root.style.removeProperty(HEAD_HEIGHT_VAR)
    }
  }, [])
  return <span ref={probe} hidden />
}
