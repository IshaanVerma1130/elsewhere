'use client'

import { useContext, useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from 'react'
import { createPortal } from 'react-dom'
import { useTranslations } from 'next-intl'
import { ScrollRootContext } from '@/lib/reader/scroll-root'
import { placeInFrame } from './MarkPopover'

type Anchor = { x: number; top: number; bottom: number }

/**
 * A footnote or endnote reference, kept where the book put it and opening
 * the note beside it: a note parked at the back of the book is a trip out
 * of the sentence and, here, a trip the reader has no way back from.
 *
 * The marker is not in the chapter's text - narration would read "one"
 * mid-sentence - so it is drawn here, and the note is portalled out of the
 * passage: neither adds a character to what offsets into the text count.
 */
export function BookNote({ label, note }: { label: string; note: string }) {
  const t = useTranslations('reader')
  const [anchor, setAnchor] = useState<Anchor | null>(null)
  const button = useRef<HTMLButtonElement | null>(null)

  return (
    <>
      <button
        ref={button}
        type="button"
        data-book-note=""
        aria-expanded={anchor !== null}
        data-label={`[${label}]`}
        aria-label={t('bookNote.label', { label })}
        onClick={(e: MouseEvent<HTMLButtonElement>) => {
          // A click in a passage plays from it; this one opens the note.
          e.stopPropagation()
          if (anchor) return setAnchor(null)
          const r = e.currentTarget.getBoundingClientRect()
          setAnchor({ x: r.left + r.width / 2, top: r.top, bottom: r.bottom })
        }}
        onMouseUp={(e: MouseEvent) => e.stopPropagation()}
        // Raised to no line height, so the hit area is the ::before: 24px
        // tall around a glyph that is not.
        // The marker is drawn, not written: generated content is no text
        // node, so selecting, marking and following the narration all
        // measure the book's words exactly as if it were not there.
        className="relative cursor-pointer select-none px-px align-super text-[0.72em] leading-[0] font-semibold text-ink-soft before:absolute before:-inset-x-2 before:-inset-y-3 before:content-[''] after:content-[attr(data-label)] hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--focus)]"
      />
      {anchor ? <NotePopover anchor={anchor} note={note} owner={button.current} onClose={() => setAnchor(null)} /> : null}
    </>
  )
}

/**
 * The note itself, placed beside its reference. Shared by the drawn marker
 * above and by a book's own reference in its markup (HtmlChapter), which
 * is the book's element and so cannot hold this as a child.
 *
 * On the reader's own page it is portalled to the body and kept to the
 * window. Inside a reader stage (the landing's demos, ScrollRootContext)
 * it is portalled into the stage and kept to the stage's box, as
 * MarkPopover is (placeInFrame): kept to the window, a note opened near
 * the stage's edge landed beside the stage, over the landing's own copy.
 */
export function NotePopover({
  anchor,
  note,
  owner,
  onClose,
}: {
  anchor: Anchor
  note: string
  /** The reference: a press on it toggles rather than counting as "away". */
  owner: Element | null
  onClose: () => void
}) {
  const box = useRef<HTMLDivElement | null>(null)
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null)
  const stage = useContext(ScrollRootContext)
  // The stage's transformed box, which `position: fixed` resolves against:
  // the same box placeInFrame measures.
  const frame = stage?.current ?? null
  const host = frame ? (frame.closest<HTMLElement>('.reader-stage') ?? frame) : document.body

  useLayoutEffect(() => {
    const el = box.current
    if (!el) return setPlace(null)
    setPlace(placeInFrame(anchor, { width: el.offsetWidth, height: el.offsetHeight }, stage?.current ?? null))
  }, [anchor, stage])

  useEffect(() => {
    const away = (e: Event) => {
      const t = e.target as Node
      if (!box.current?.contains(t) && !owner?.contains(t)) onClose()
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      onClose()
      if (owner instanceof HTMLElement) owner.focus()
    }
    document.addEventListener('mousedown', away)
    document.addEventListener('keydown', escape)
    // It is placed against the marker, so it closes rather than drifting
    // off it when the page scrolls - unless the note itself is scrolled.
    const scroll = (e: Event) => {
      if (!box.current?.contains(e.target as Node)) onClose()
    }
    window.addEventListener('scroll', scroll, true)
    return () => {
      document.removeEventListener('mousedown', away)
      document.removeEventListener('keydown', escape)
      window.removeEventListener('scroll', scroll, true)
    }
  }, [owner, onClose])

  return createPortal(
    <div
      ref={box}
      data-dismissable
      role="note"
      data-book-note-text=""
      style={{
        ...(place ? { left: place.left, top: place.top } : { left: 0, top: 0, visibility: 'hidden' }),
        // In a stage, as wide as the stage allows rather than the window: a
        // percentage on a fixed box is of the stage it resolves against.
        ...(frame ? { maxWidth: 'min(28rem, calc(100% - 1rem))', maxHeight: 'calc(100% - 1rem)' } : null),
      }}
      className="m-pop fixed z-50 max-h-[50vh] w-max max-w-[min(28rem,calc(100vw-1rem))] overflow-y-auto rounded-float border border-rule bg-ground px-4 py-3 text-[0.9375rem] leading-relaxed text-ink shadow-float [font-family:var(--reading-face,var(--font-literata))]"
    >
      {note}
    </div>,
    host,
  )
}
