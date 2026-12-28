'use client'

import { useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import { bridgeExtensions, type BarSpan } from '@/lib/reader/bar-bridge'

/** How far into the left margin the bars sit, in px. */
const GUTTER = 20

/**
 * Puts each passage's bar in the left margin.
 *
 * A bar is a child of the passage it marks, so CSS gives it the right
 * HEIGHT for free: `top: 0; bottom: 0` against a relatively positioned
 * inline box spans that box's first line to its last, however many lines
 * the passage wraps to.
 *
 * What CSS cannot give is the x. Measured in a browser: a passage that
 * starts mid-line and wraps three lines put its bar at x=610 when the
 * margin was at x=100, because the containing block of an inline box
 * starts where its FIRST FRAGMENT starts, not where the paragraph does.
 * So `left` - and only `left` - is measured here.
 *
 * Measured from the text COLUMN (the root), not from each passage's own
 * block. Inside a list the block is the <li>, which starts 24px in from
 * the column with its "1." hanging outside it; bars placed against it sat
 * on the numbers. Every bar shares one margin, so one rect serves them all.
 *
 * Every rect is read before any style is written. Interleaving them makes
 * the browser lay the page out again on each read, which turns one pass
 * over a long chapter into thousands.
 */
export function useChunkBars(
  root: { current: HTMLElement | null },
  /** Re-place the bars when the text they mark changes. */
  signal: unknown,
) {
  const frame = useRef<number | null>(null)

  const place = useCallback(() => {
    const el = root.current
    if (!el) return

    const bars = el.querySelectorAll<HTMLElement>('[data-chunk-bar]')

    // Undo the previous pass BEFORE measuring. A bar still carrying its
    // bridge would measure as already reaching the next part, the gap
    // would come out as zero, and the bar would collapse back to one
    // paragraph on the first resize.
    for (const bar of bars) bar.style.bottom = ''

    const columnLeft = el.getBoundingClientRect().left
    const placed: HTMLElement[] = []
    const lefts: number[] = []
    const spans: BarSpan[] = []

    for (const bar of bars) {
      const piece = bar.parentElement
      if (!piece) continue
      const barBox = bar.getBoundingClientRect()
      placed.push(bar)
      // The first line's box, not the piece's bounding box: for a passage
      // that wraps, the bounding box spans every line and so starts at the
      // margin, while the bar is offset from where the first line starts.
      // Measured that way, a passage starting mid-line drew its bar down
      // the middle of the paragraph.
      const firstLine = piece.getClientRects()[0] ?? piece.getBoundingClientRect()
      lefts.push(columnLeft - firstLine.left - GUTTER)
      spans.push({
        chunkId: piece.getAttribute('data-chunk-id') ?? '',
        top: barBox.top,
        bottom: barBox.bottom,
      })
    }

    // A passage covering three paragraphs is ONE passage, so it gets one
    // unbroken bar rather than three that read as three passages.
    const bridge = bridgeExtensions(spans)

    for (let i = 0; i < placed.length; i += 1) {
      placed[i].style.left = `${lefts[i]}px`
      const extend = bridge.get(i)
      placed[i].style.bottom = extend === undefined ? '' : `${-extend}px`
    }
  }, [root])

  /** Before paint, so a bar is never seen in the wrong place first. */
  useLayoutEffect(place, [place, signal])

  useEffect(() => {
    const el = root.current
    if (!el || typeof ResizeObserver === 'undefined') return

    // Coalesced to one placement per frame. A drag of the window edge
    // fires this continuously, and each pass reads layout.
    const schedule = () => {
      if (frame.current !== null) return
      frame.current = requestAnimationFrame(() => {
        frame.current = null
        place()
      })
    }

    const ro = new ResizeObserver(schedule)
    ro.observe(el)
    // A webfont arriving re-wraps every line under it.
    document.fonts?.ready.then(schedule).catch(() => {})
    return () => {
      ro.disconnect()
      if (frame.current !== null) cancelAnimationFrame(frame.current)
    }
  }, [root, place])
}
