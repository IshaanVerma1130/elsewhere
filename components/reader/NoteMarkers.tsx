'use client'

import { htmlChunkRange } from '@/lib/reader/html-chapters'
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from 'react'
import { useTranslations } from 'next-intl'
import { StickyNote } from 'lucide-react'
import { usePresence } from '@/hooks/usePresence'
import { layoutMarkers, pagesMarkerLeft } from '@/lib/reader/marker-layout'
import { useReaderView } from '@/stores/readerViewStore'
import { notePreview } from '@/lib/reader/note-preview'
import type { ReaderMark } from './ReaderPane'

/** The marker's hit area in px: WCAG 2.5.8's minimum target. */
const SIZE = 24
/** Air between two markers that were pushed apart. */
const GAP = 4
/** How far past the column's right edge a marker stands. */
const OFFSET = 12
/** Where the preview starts, from the marker's left edge: its width and a gap. */
const CARD_OFFSET = SIZE + 8
const CARD_MIN = 140
/** A slide turn is 460ms (globals.css); the markers wait for it to land. */
const TURN_MS = 480

type Placed = { id: string; top: number; left: number }

/**
 * The line an anchor ends, as a rect. The anchor itself is display:none at
 * this width (it would be a second control, and a second announcement), so
 * there is nothing of its own to measure: the last character before it is on
 * the line it would have sat on, and a Range reports that line's box.
 *
 * The last VISIBLE character, though: a mark ending in the space at a line
 * wrap ends in a collapsed space, which has no box (empty rect list), and the
 * fallback - the whole piece - put the marker in the middle of the paragraph.
 * So it walks back over whitespace, into earlier text nodes if need be, and
 * tries the character before again if a rect still does not come.
 */
function lineRectOf(anchor: HTMLElement): DOMRect | null {
  let prev = anchor.previousElementSibling
  while (prev && prev.hasAttribute('data-note-anchor')) prev = prev.previousElementSibling
  if (prev) {
    const walker = document.createTreeWalker(prev, NodeFilter.SHOW_TEXT)
    const texts: Text[] = []
    for (let n = walker.nextNode(); n; n = walker.nextNode()) texts.push(n as Text)
    const range = document.createRange()
    let tried = 0
    for (let t = texts.length - 1; t >= 0 && tried < 3; t -= 1) {
      const text = texts[t]
      for (let c = text.length - 1; c >= 0 && tried < 3; c -= 1) {
        if (/\s/.test(text.data[c])) continue
        range.setStart(text, c)
        range.setEnd(text, c + 1)
        const rects = range.getClientRects?.()
        if (rects && rects.length > 0) return rects[rects.length - 1]
        tried += 1
      }
    }
  }
  return anchor.parentElement?.getBoundingClientRect() ?? null
}

/**
 * The notes of a wide screen: one marker per noted mark, in the right margin
 * beside the line the note ends on, scrolling with the text.
 *
 * The inline anchors are hidden at this width (data-notes-in-margin on the
 * reader root), so each note has exactly one control. These are not children
 * of the text: a button inside a piece would add to its characters' offsets.
 *
 * Positions are measured, not scrolled with: a marker's top is fixed against
 * the reader root, so nothing is read while the page moves. They are read
 * again when the marks change, when the article changes size (type size,
 * window width, a chapter arriving) and when a webfont has re-wrapped the
 * lines. Every rect is read before any state is set.
 *
 * The narration rail uses this same margin at a fixed height, and z-30
 * keeps it above a marker that scrolls under it.
 */
export const NoteMarkers = memo(function NoteMarkers({
  root,
  marks,
  room,
  pages = false,
  onOpenNote,
}: {
  root: { current: HTMLElement | null }
  /** Only the marks that have a note. */
  marks: ReaderMark[]
  /** The margin's width in px, for sizing the preview. */
  room: number
  /**
   * In Pages the text is two columns on a spread, so a marker stands beside
   * the column its line is in, and only for the lines on the spread showing.
   */
  pages?: boolean
  onOpenNote: (markId: string) => void
}) {
  const [placed, setPlaced] = useState<{ markers: Placed[] }>({ markers: [] })

  const place = useCallback(() => {
    const el = root.current
    if (!el) return
    const article = el.querySelector('article')
    if (!article) return
    const wanted = new Set(marks.map((m) => m.id))
    const rootBox = el.getBoundingClientRect()
    const box = article.getBoundingClientRect()
    const section = pages ? article.querySelector<HTMLElement>('section[data-current]') : null
    const style = section ? getComputedStyle(section) : null
    const gap = style ? parseFloat(style.columnGap) || 0 : 0
    const double = style?.columnCount === '2'
    // The marker's left against the reader root, or null for a line that is
    // not on screen (another spread of the chapter, or a chapter not showing).
    const leftOf = (rect: DOMRect): number | null => {
      if (!pages) return Math.round(box.right - rootBox.left + OFFSET)
      const x = pagesMarkerLeft(box, gap, double, rect.left, OFFSET)
      return x === null ? null : Math.round(x - rootBox.left)
    }
    const found: Placed[] = []
    for (const anchor of el.querySelectorAll<HTMLElement>('[data-note-anchor]')) {
      const id = anchor.getAttribute('data-mark-id')
      if (!id || !wanted.has(id)) continue
      const rect = lineRectOf(anchor)
      if (!rect) continue
      const left = leftOf(rect)
      if (left === null) continue
      // Centred on the line's box, which is what the eye follows.
      found.push({ id, left, top: rect.top - rootBox.top + rect.height / 2 - SIZE / 2 })
    }
    // A noted mark in a chapter shown in the book's own markup has no
    // anchor element; its last line is measured from its Range.
    const placedIds = new Set(found.map((f) => f.id))
    for (const m of marks) {
      if (placedIds.has(m.id)) continue
      const rects = htmlChunkRange(m.chunkId, m.start, m.end)?.getClientRects()
      const rect = rects && rects.length > 0 ? rects[rects.length - 1] : null
      if (!rect) continue
      const left = leftOf(rect)
      if (left === null) continue
      found.push({ id: m.id, left, top: rect.top - rootBox.top + rect.height / 2 - SIZE / 2 })
    }
    found.sort((a, b) => a.top - b.top)
    // One column of markers per stand: two columns of a spread do not push
    // each other down, they are in different margins.
    const markers: Placed[] = []
    for (const stand of new Set(found.map((f) => f.left))) {
      const here = found.filter((f) => f.left === stand)
      const tops = layoutMarkers(
        here.map((f) => f.top),
        SIZE,
        GAP,
      )
      here.forEach((f, i) => markers.push({ id: f.id, left: stand, top: Math.round(tops[i]) }))
    }
    markers.sort((a, b) => a.top - b.top || a.left - b.left)
    setPlaced((prev) =>
      prev.markers.length === markers.length &&
      prev.markers.every((p, i) => p.id === markers[i].id && p.top === markers[i].top && p.left === markers[i].left)
        ? prev
        : { markers },
    )
  }, [root, marks, pages])

  /** Before paint, so a marker is never seen at its old line. */
  useLayoutEffect(place, [place])

  useEffect(() => {
    const article = root.current?.querySelector('article')
    if (!article) return
    // Set on cleanup: fonts.ready cannot be cancelled, and a stale `place`
    // (from marks this effect was made for) would overwrite the markers of a
    // newer run, or run after the component has gone.
    let cancelled = false
    let frame: number | null = null
    const schedule = () => {
      if (cancelled || frame !== null) return
      frame = requestAnimationFrame(() => {
        frame = null
        if (!cancelled) place()
      })
    }
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule)
    ro?.observe(article)
    // Pages centres a box of fixed width: a wider window moves it without
    // resizing it, which the observer does not report.
    if (pages) window.addEventListener('resize', schedule)
    document.fonts?.ready.then(() => !cancelled && schedule()).catch(() => {})
    return () => {
      cancelled = true
      ro?.disconnect()
      window.removeEventListener('resize', schedule)
      if (frame !== null) cancelAnimationFrame(frame)
    }
  }, [root, place, pages])

  // A turn moves every line sideways. The markers go at once and come back
  // when the spread has landed: measured mid-slide they would stand where
  // the lines were.
  const spreadAt = useReaderView((s) => (pages && s.position ? `${s.position.chapterId}:${s.position.spread}` : ''))
  const placeRef = useRef(place)
  placeRef.current = place
  useEffect(() => {
    if (!pages || !spreadAt) return
    const sliding = root.current?.querySelector('article')?.getAttribute('data-turn') === 'slide'
    if (sliding) setPlaced((prev) => (prev.markers.length ? { markers: [] } : prev))
    const id = window.setTimeout(() => placeRef.current(), sliding ? TURN_MS : 0)
    return () => window.clearTimeout(id)
  }, [root, pages, spreadAt])

  const byId = new Map(marks.map((m) => [m.id, m]))
  return (
    <>
      {placed.markers.map((p) => {
        const mark = byId.get(p.id)
        return mark?.note ? (
          <NoteMarker
            key={p.id}
            markId={p.id}
            note={mark.note}
            left={p.left}
            top={p.top}
            cardWidth={Math.max(CARD_MIN, room - CARD_OFFSET + 4)}
            onOpen={onOpenNote}
          />
        ) : null
      })}
    </>
  )
})

function NoteMarker({
  markId,
  note,
  left,
  top,
  cardWidth,
  onOpen,
}: {
  markId: string
  note: string
  left: number
  top: number
  cardWidth: number
  onOpen: (markId: string) => void
}) {
  const t = useTranslations('reader')
  const [hover, setHover] = useState(false)
  const [focus, setFocus] = useState(false)
  // Escape, and a click, put the preview away until the pointer or focus
  // comes back: it should not sit over the text while the note is read.
  const [dismissed, setDismissed] = useState(false)
  const shown = (hover || focus) && !dismissed
  const card = usePresence<HTMLDivElement>(shown, { direction: 'fade', duration: 120 })

  // Escape puts the preview away wherever the pointer or focus is (WCAG
  // 1.4.13): a hovering mouse user has no focus on the marker to key from.
  useEffect(() => {
    if (!shown) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDismissed(true)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [shown])

  return (
    <div data-note-markers="" style={{ left, top }} className="absolute">
      <button
        type="button"
        data-note-marker=""
        data-mark-id={markId}
        aria-label={t('noteAnchor.label', { preview: notePreview(note) })}
        onClick={(e: MouseEvent) => {
          e.stopPropagation()
          setDismissed(true)
          onOpen(markId)
        }}
        // useMarks opens the selection popover on ANY mouseup in the page
        // while text is selected; a release over the marker must not.
        onMouseUp={(e: MouseEvent) => e.stopPropagation()}
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => {
          setHover(false)
          setDismissed(false)
        }}
        // Keyboard focus only: closing the note sheet hands focus back here,
        // and a mouse user did not ask for a card over the text.
        onFocus={(e) => {
          if (!(e.target as Element).matches(':focus-visible')) return
          setFocus(true)
          setDismissed(false)
        }}
        onBlur={() => setFocus(false)}
        className="grid h-6 w-6 cursor-pointer select-none place-items-center text-ink-faint transition-colors duration-200 hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--focus)]"
      >
        <StickyNote aria-hidden className="h-4 w-4" />
      </button>
      {card.mounted ? (
        <div
          ref={card.ref}
          role="tooltip"
          // For sighted hover and focus only. The marker's name already
          // carries the note, so a description as well would be read twice.
          aria-hidden
          style={{ left: CARD_OFFSET, width: cardWidth }}
          // Under the rail (z-30) and the running head, over the text.
          className="m-fade pointer-events-none absolute top-0 z-20 border border-rule bg-ground px-3 py-2 text-[13px] leading-snug text-ink-soft"
        >
          <span className="line-clamp-3 break-words">{notePreview(note, 240)}</span>
        </div>
      ) : null}
    </div>
  )
}
