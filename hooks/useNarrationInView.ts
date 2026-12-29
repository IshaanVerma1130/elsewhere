'use client'

import { useEffect, useState } from 'react'
import { NARRATED_MOVED } from '@/lib/reader/html-chapters'
import { activePager, readingArea } from '@/lib/reader/glide'
import { useReaderView } from '@/stores/readerViewStore'
import { narratedElement } from './useFollowScroll'

/**
 * Whether the narrated line can be seen right now: on the spread showing in
 * Pages, inside the band between the running head and the transport in
 * Scroll. Null when there is nothing to measure - no narrated line in the
 * page, or no layout at all (jsdom) - which callers treat as "leave it".
 */
export function narrationVisible(): boolean | null {
  const el = narratedElement()
  if (!el) return null
  const pages = activePager()
  if (pages) return pages.shows(el)
  const rect = el.getBoundingClientRect()
  if (rect.width === 0 && rect.height === 0) return null
  const area = readingArea()
  return rect.bottom > area.top && rect.top < area.top + area.height
}

/**
 * Whether the narrated line is currently on screen, in either view.
 *
 * Measured, not observed. An IntersectionObserver used to answer this, and
 * got it wrong three ways: it said "in view" whenever the narrated element
 * was momentarily missing (a chapter in its own markup paints its sentence
 * AFTER this runs, so every new passage hid "Back to the narration" on its
 * own); it kept watching the previous sentence's paragraph for the same
 * reason; and its fixed margins took the top and bottom lines of a Pages
 * spread for off screen. Now it is measured again whenever anything that
 * moves the line or the page happens - a scroll, a resize, a page turn, a
 * new sentence painted - and a missing line keeps the last answer.
 *
 * Defaults to true: a fallback that shows no extra chrome is the right way
 * to be wrong.
 */
export function useNarrationInView(key: string): boolean {
  const [inView, setInView] = useState(true)
  // A page turn in Pages moves the text without scrolling anything.
  const spread = useReaderView((s) => s.position)

  useEffect(() => {
    const measure = () => {
      const seen = narrationVisible()
      if (seen !== null) setInView(seen)
    }
    measure()
    window.addEventListener('scroll', measure, { passive: true })
    window.addEventListener('resize', measure)
    window.addEventListener(NARRATED_MOVED, measure)
    return () => {
      window.removeEventListener('scroll', measure)
      window.removeEventListener('resize', measure)
      window.removeEventListener(NARRATED_MOVED, measure)
    }
  }, [key, spread])

  return inView
}
