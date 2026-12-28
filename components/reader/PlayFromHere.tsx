'use client'

import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Play } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { ScrollRootContext } from '@/lib/reader/scroll-root'
import { useReaderView } from '@/stores/readerViewStore'
import { placeInFrame, type Placed } from './MarkPopover'

/** Half a line of text: the popover clears the line that was clicked. */
const HALF_LINE = 14

/**
 * "Play from here", offered where a passage with audio was clicked.
 *
 * A click on the text used to start playing at once, so every click meant
 * for something else - putting the caret down, tapping to bring the bar
 * back, a stray click while reading - also jumped the narration there.
 * Now the click only asks; playing is this button.
 *
 * It goes away on Escape, on a press anywhere else, and as soon as the
 * page moves under it (a scroll, a page turn): anchored to a point in the
 * text, it would otherwise float over words it is not about.
 */
export function PlayFromHere({
  at,
  anchor: over,
  onPlay,
  onDismiss,
  autoFocus = true,
}: {
  at?: { x: number; y: number }
  /** A box to sit beside instead of a point (the mark popover, on a desktop). */
  anchor?: { x: number; top: number; bottom: number }
  onPlay: () => void
  onDismiss: () => void
  /** Off where focus must stay put, as with a selection being marked. */
  autoFocus?: boolean
}) {
  const t = useTranslations('reader')
  const box = useRef<HTMLDivElement | null>(null)
  const [place, setPlace] = useState<Placed | null>(null)
  const anchor = over ?? { x: at!.x, top: at!.y - HALF_LINE, bottom: at!.y + HALF_LINE }
  // Inside a reader stage, placed against the stage (see placeInFrame).
  const stage = useContext(ScrollRootContext)

  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    setPlace(placeInFrame(anchor, { width: el.offsetWidth, height: el.offsetHeight }, stage?.current ?? null))
    // Placed once per click; the anchor is derived from `at`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [at, over?.x, over?.top, over?.bottom, stage])

  // A stage scrolls itself, not the window, so its scroll counts as the
  // page moving too (the window's is handled below).
  useEffect(() => {
    const el = stage?.current
    if (!el) return
    el.addEventListener('scroll', onDismiss, { passive: true })
    return () => el.removeEventListener('scroll', onDismiss)
  }, [stage, onDismiss])

  // A page turn moves the text without scrolling.
  const spread = useReaderView((s) => s.position)
  const opened = useRef(spread)
  useEffect(() => {
    if (spread !== opened.current) onDismiss()
  }, [spread, onDismiss])

  useEffect(() => {
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) onDismiss()
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onDismiss()
    }
    // Registered after the click that opened this, so that click's own
    // press is already over and cannot close it.
    document.addEventListener('pointerdown', away, true)
    document.addEventListener('keydown', escape)
    window.addEventListener('scroll', onDismiss, { passive: true })
    window.addEventListener('wheel', onDismiss, { passive: true })
    window.addEventListener('resize', onDismiss)
    return () => {
      document.removeEventListener('pointerdown', away, true)
      document.removeEventListener('keydown', escape)
      window.removeEventListener('scroll', onDismiss)
      window.removeEventListener('wheel', onDismiss)
      window.removeEventListener('resize', onDismiss)
    }
  }, [onDismiss])

  const above = place ? place.above : true
  return (
    <div
      ref={box}
      data-chrome
      style={place ? { left: place.left, top: place.top } : { left: 0, top: 0, visibility: 'hidden' }}
      className={`${above ? 'm-pop-up' : 'm-pop'} fixed z-50 w-max rounded-float border border-rule bg-ground p-1 shadow-float`}
    >
      <button
        type="button"
        // Focused on arrival, so Enter plays and Escape closes from the keyboard.
        autoFocus={autoFocus}
        onClick={onPlay}
        className="press inline-flex h-9 items-center gap-2 rounded-control pl-2.5 pr-3 font-text text-[13px] font-semibold text-ink hover:bg-ground-sunk focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)] pointer-coarse:h-11"
      >
        <Play aria-hidden className="h-3.5 w-3.5 fill-current" />
        {t('playFromHere.label')}
      </button>
    </div>
  )
}
