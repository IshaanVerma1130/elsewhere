'use client'

import { useRef, type ReactNode } from 'react'
import type { Theme } from '@/lib/theme'
import { ScrollRootContext } from '@/lib/reader/scroll-root'
import { ThemeScope } from './ThemeScope'
import './stage.css'

/**
 * A box of a given height that the app's real reader and player run inside,
 * as though it were their whole window.
 *
 * Every landing demo is the real component, not a replica, and those
 * components were written for a page of their own: fixed chrome, and a
 * narration that follows by scrolling the window. Here the fixed chrome
 * pins to the stage (stage.css says how), and the stage hands its scroller
 * down as the scroll root (lib/reader/scroll-root.ts), so following the
 * narration scrolls the stage and never the landing page around it.
 *
 * The scroller is `overflow: hidden` unless `scrollable`: a stage often holds
 * far more than it shows (the hero holds a whole book), and a scroller that
 * took the wheel would trap a visitor passing over it. Hidden still scrolls
 * from script, so the narration follow keeps moving the text, while wheel and
 * touch go on to the page.
 *
 * The scroller goes down as a ref, read at call time, so the reader's very
 * first effects already scroll the stage (see ScrollRootContext).
 */
export function ReaderStage({
  theme,
  height,
  label,
  scrollable = false,
  children,
}: {
  theme: Theme
  /** Any CSS length, e.g. `'32rem'` or `'70vh'`. */
  height: string
  /** Names the region for assistive tech, e.g. "The reader following the narration". */
  label: string
  /** Let the visitor scroll the stage themselves (a long demo they need to reach into). */
  scrollable?: boolean
  children: ReactNode
}) {
  const scroller = useRef<HTMLDivElement | null>(null)
  return (
    <ThemeScope theme={theme} className="reader-stage" style={{ height }}>
      <div ref={scroller} role="region" aria-label={label} className="reader-stage-scroller"
        data-scrollable={scrollable ? '' : undefined}
      >
        <ScrollRootContext.Provider value={scroller}>{children}</ScrollRootContext.Provider>
      </div>
    </ThemeScope>
  )
}
