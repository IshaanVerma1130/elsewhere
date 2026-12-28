'use client'

import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { sanitizeStored } from '@/lib/book/clean'
import { BOOK_SCOPE } from '@/lib/book/css-clean'
import { indexChapter, type TextIndex } from '@/lib/book/text-walk'
import { caretPoint, htmlPointToChunk, registerHtmlChapter, setHtmlNarrated, htmlNarrated } from '@/lib/reader/html-chapters'
import { paint, unpaint, MARK_COLOURS } from '@/lib/reader/paint'
import { colourise, isVerse, loadHighlighter, namedLanguage } from '@/lib/reader/code-highlight'
import { goToPlace } from '@/lib/reader/places'
import type { LinkRange } from '@/lib/db/schema'
import { NotePopover } from './BookNote'
import { useHalo } from './halo-context'
import type { ReaderChunk, ReaderMark, SentenceOffset } from './ReaderPane'

type Jump = {
  onJump: (chunkIndex: number, charOffset: number, target?: EventTarget | null, at?: { x: number; y: number }) => void
  canJump: (chunkIndex: number) => boolean
  onUnvoiced?: (chunkIndex: number, target?: EventTarget | null) => void
}

/**
 * A chapter in the book's own markup.
 *
 * The stored markup is sanitised again and set into the page as it is; the
 * one text walk (lib/book/text-walk.ts) then indexes the nodes on screen.
 * Before the markup is trusted, every chunk's text must be exactly what the
 * walk gives at that chunk's offsets - the guarantee that narration, marks
 * and listening land on the words they were made for. If any chunk
 * disagrees, the chapter is shown from its blocks instead (`fallback`),
 * which is how every book read before this.
 *
 * Nothing in the book's DOM is wrapped or rewritten to paint it: the
 * narrated sentence, its halo and the reader's marks are CSS highlights
 * over Ranges (lib/reader/paint.ts), so nothing can reflow.
 */
export const HtmlChapter = memo(function HtmlChapter({
  chapterId,
  chapterIndex,
  html,
  chunks,
  links,
  imageIds,
  activeChunkIndex,
  activeSentence,
  marks,
  jump,
  fallback,
}: {
  chapterId: string
  chapterIndex: number
  html: string
  /** This chapter's chunks, in order. */
  chunks: ReaderChunk[]
  /** The chapter's links into the book, resolved at upload (from its blocks). */
  links: LinkRange[]
  /** Picture key (`data-ew-img`) to the id the image route serves it by. */
  imageIds: Map<string, string>
  activeChunkIndex?: number
  activeSentence?: number
  marks: ReaderMark[]
  jump: Jump
  fallback: ReactNode
}) {
  const root = useRef<HTMLElement | null>(null)
  const index = useRef<TextIndex | null>(null)
  const [state, setState] = useState<'pending' | 'ready' | 'fallback'>('pending')
  // Bumped every time the chapter is indexed: painting holds Ranges over
  // the indexed nodes, so it must run again whenever they are new.
  const [indexed, setIndexed] = useState(0)
  // Bumped when listings have been coloured: their text nodes are new, so
  // the chapter is indexed again (the markup itself is kept, see below).
  const [coloured, setColoured] = useState(0)
  const shown = useRef<string | null>(null)
  const [note, setNote] = useState<{ anchor: { x: number; top: number; bottom: number }; text: string; owner: Element } | null>(null)

  // Set imperatively, never through React: React must not reconcile the
  // book's nodes, and the walk has to see exactly what is on screen.
  useLayoutEffect(() => {
    const el = root.current
    if (!el) return
    // Set again only when the markup itself changed. A new chunk list (the
    // page refreshing once generation finishes) needs a new index, not new
    // nodes - rebuilding them left the painted narration on detached nodes,
    // so the highlight vanished until the next sentence.
    const markup = prepare(html, imageIds)
    if (shown.current !== markup) {
      el.innerHTML = markup
      shown.current = markup
      // A <pre> holding writing is set as the book's text, not as a listing.
      for (const pre of Array.from(el.querySelectorAll('pre'))) {
        if (pre.querySelector('code') || namedLanguage(pre.getAttribute('class'))) continue
        if (isVerse(pre.textContent ?? '')) pre.setAttribute('data-ew-verse', '')
      }
    }
    const built = indexChapter(el)
    const agrees = chunks.every((c) => {
      const start = c.charStart ?? 0
      return built.text.slice(start, c.charEnd ?? start + c.rawText.length) === c.rawText
    })
    if (!agrees) {
      el.innerHTML = ''
      shown.current = null
      setState('fallback')
      return
    }
    index.current = built
    setState('ready')
    setIndexed((n) => n + 1)
    const unregister = registerHtmlChapter({
      chapterId,
      root: el,
      index: built,
      chunks: chunks.map((c) => ({
        id: c.id,
        index: c.index,
        charStart: c.charStart ?? 0,
        charEnd: c.charEnd ?? (c.charStart ?? 0) + c.rawText.length,
      })),
    })
    return () => {
      unregister()
      unpaint(chapterId)
      index.current = null
    }
  }, [html, imageIds, chunks, chapterId, coloured])

  // Program listings are coloured once they come near the screen. Only the
  // text nodes inside <code> are swapped for token spans over the same text,
  // then the layout effect above indexes the chapter again, so narration and
  // marks resolve on the new nodes. A listing whose text would change by even
  // a character is left as it was.
  useEffect(() => {
    const el = root.current
    if (state !== 'ready' || !el || typeof IntersectionObserver === 'undefined') return
    const waiting = new Map<Element, HTMLElement>()
    for (const pre of Array.from(el.querySelectorAll('pre:not([data-ew-coloured], [data-ew-verse])'))) {
      const target = pre.querySelector(':scope > code') ?? pre
      if (target.childElementCount === 0 && target.textContent) waiting.set(pre, target as HTMLElement)
    }
    if (waiting.size === 0) return
    let cancelled = false
    const observer = new IntersectionObserver(
      (entries) => {
        const seen = entries.filter((e) => e.isIntersecting && waiting.has(e.target))
        if (seen.length === 0) return
        void loadHighlighter()
          .then((hljs) => {
            if (cancelled) return
            let changed = false
            for (const { target: pre } of seen) {
              const code = waiting.get(pre)
              if (!code || !code.isConnected) continue
              observer.unobserve(pre)
              waiting.delete(pre)
              pre.setAttribute('data-ew-coloured', '')
              const text = code.textContent ?? ''
              const value = colourise(hljs, text, namedLanguage(pre.getAttribute('class'), code.getAttribute('class')))
              if (value === null) continue
              const staged = document.createElement('code')
              staged.innerHTML = value
              if (staged.textContent !== text) continue
              code.replaceChildren(...Array.from(staged.childNodes))
              pre.classList.add('code-listing')
              changed = true
            }
            if (changed) setColoured((n) => n + 1)
          })
          .catch(() => {})
      },
      { rootMargin: '600px 0px' },
    )
    for (const pre of waiting.keys()) observer.observe(pre)
    return () => {
      cancelled = true
      observer.disconnect()
    }
  }, [state, indexed])

  // The narrated sentence (ink), the passages either side of it (dimmed),
  // and where follow-scroll and the margin cursor should look.
  const dim = useHalo()
  useEffect(() => {
    const built = index.current
    if (state !== 'ready' || !built) return
    const at = activeChunkIndex === undefined ? -1 : chunks.findIndex((c) => c.index === activeChunkIndex)
    if (at < 0) {
      paint('halo', chapterId, [])
      paint('narration', chapterId, [])
      const mine = htmlNarrated()
      if (mine && root.current?.contains(mine.startContainer)) setHtmlNarrated(null)
      return
    }
    const chunk = chunks[at]
    const start = chunk.charStart ?? 0
    const sentence: SentenceOffset | undefined =
      activeSentence !== undefined && activeSentence >= 0 ? chunk.sentenceOffsets?.[activeSentence] : undefined
    const lit = sentence
      ? built.rangeFor(start + sentence.start, start + sentence.end)
      : built.rangeFor(start, chunk.charEnd ?? start + chunk.rawText.length)
    // The passages either side, dimmed - prose only: a heading keeps its
    // ink, as in the block reader, and the chunker gives every heading a
    // passage of its own.
    const halo = (dim ? chunks : [])
      .slice(Math.max(0, at - 1), at + 2)
      .map((c) => built.rangeFor(c.charStart ?? 0, c.charEnd ?? (c.charStart ?? 0) + c.rawText.length))
      .filter((r): r is Range => r !== null && !inHeading(r))
    paint('halo', chapterId, halo)
    paint('narration', chapterId, lit ? [lit] : [])
    setHtmlNarrated(lit)
  }, [state, indexed, chunks, activeChunkIndex, activeSentence, chapterId, dim])

  // The reader's marks: a wash per colour, a rule per colour.
  useEffect(() => {
    const built = index.current
    if (state !== 'ready' || !built) return
    const startOf = new Map(chunks.map((c) => [c.id, c.charStart ?? 0]))
    const wash = new Map<string, Range[]>()
    const rule = new Map<string, Range[]>()
    for (const m of marks) {
      const base = startOf.get(m.chunkId)
      if (base === undefined) continue
      const range = built.rangeFor(base + m.start, base + m.end)
      if (!range) continue
      if (m.style !== 'underline') (wash.get(m.colour) ?? wash.set(m.colour, []).get(m.colour)!).push(range)
      if (m.style !== 'highlight') (rule.get(m.colour) ?? rule.set(m.colour, []).get(m.colour)!).push(range)
    }
    for (const colour of MARK_COLOURS) {
      paint(`mark-${colour}`, chapterId, wash.get(colour) ?? [])
      paint(`rule-${colour}`, chapterId, rule.get(colour) ?? [])
    }
  }, [state, indexed, marks, chunks, chapterId])

  const onClick = useCallback(
    (e: MouseEvent<HTMLElement>) => {
      const target = e.target as Element
      const link = target.closest('a')
      // The book's own note reference opens its note beside it.
      if (link?.hasAttribute('data-ew-note')) {
        e.preventDefault()
        e.stopPropagation()
        const r = link.getBoundingClientRect()
        setNote({ anchor: { x: r.left + r.width / 2, top: r.top, bottom: r.bottom }, text: link.getAttribute('data-ew-note') ?? '', owner: link })
        return
      }
      const href = link?.getAttribute('href') ?? ''
      if (link && /^(https?:|mailto:)/i.test(href)) {
        e.stopPropagation()
        return
      }
      if (link && href.startsWith('book:')) {
        e.preventDefault()
        e.stopPropagation()
        const point = caretPoint(e.clientX, e.clientY)
        const at = point ? index.current?.offsetAt(point.node, point.offset) : null
        const to = at === null || at === undefined ? undefined : links.find((l) => at >= l.start && at < l.end && l.chapter !== undefined)
        if (to?.chapter !== undefined && to.at !== undefined) goToPlace(to.chapter, to.at)
        return
      }
      if (target.closest('img, [data-image-zoom], button')) return
      // Anything else in the text listens from the word that was clicked.
      const point = caretPoint(e.clientX, e.clientY)
      const found = point ? htmlPointToChunk(point.node, point.offset) : null
      if (!found) return
      // On a mark, the click is the mark's (useMarks opens it).
      if (marks.some((m) => m.chunkId === found.chunk.id && found.offset >= m.start && found.offset < m.end)) return
      if (jump.canJump(found.chunk.index)) jump.onJump(found.chunk.index, found.offset, e.target, { x: e.clientX, y: e.clientY })
      else jump.onUnvoiced?.(found.chunk.index, e.target)
    },
    [jump, links, marks],
  )

  // Over a passage that can play, the pointer says so - the book's markup
  // has no element per passage to carry a cursor, so it is decided by where
  // the pointer is, once a frame.
  const hoverFrame = useRef<number | null>(null)
  const onMouseMove = useCallback(
    (e: MouseEvent<HTMLElement>) => {
      if (hoverFrame.current !== null) return
      const { clientX, clientY, target } = e
      hoverFrame.current = requestAnimationFrame(() => {
        hoverFrame.current = null
        const el = root.current
        if (!el) return
        if ((target as Element).closest('a, img, button')) return void (el.style.cursor = '')
        const point = caretPoint(clientX, clientY)
        const found = point ? htmlPointToChunk(point.node, point.offset) : null
        el.style.cursor = found && jump.canJump(found.chunk.index) ? 'pointer' : ''
      })
    },
    [jump],
  )
  useEffect(() => () => {
    if (hoverFrame.current !== null) cancelAnimationFrame(hoverFrame.current)
  }, [])

  if (state === 'fallback') return <>{fallback}</>
  return (
    <>
      <section
        ref={root}
        id={`chapter-${chapterIndex}`}
        data-chapter-id={chapterId}
        data-html-chapter=""
        onClick={onClick}
        onMouseMove={onMouseMove}
        className={`${BOOK_SCOPE} scroll-mt-24 pt-14 first:pt-0`}
      />
      {note ? <NotePopover anchor={note.anchor} note={note.text} owner={note.owner} onClose={() => setNote(null)} /> : null}
    </>
  )
})

const inHeading = (r: Range) => {
  const el = r.startContainer instanceof Element ? r.startContainer : r.startContainer.parentElement
  return Boolean(el?.closest('h1, h2, h3, h4, h5, h6'))
}

/**
 * Stored markup, made ready for the page: sanitised again, pictures given
 * their address (or dropped when the book never shipped them), web links
 * opened in a new tab.
 */
function prepare(html: string, imageIds: Map<string, string>): string {
  const holder = document.createElement('div')
  holder.innerHTML = sanitizeStored(html)
  for (const img of Array.from(holder.querySelectorAll<HTMLImageElement>('img[data-ew-img]'))) {
    const id = imageIds.get(img.getAttribute('data-ew-img') ?? '')
    if (!id) {
      img.remove()
      continue
    }
    img.src = `/api/images/${id}`
    img.alt = img.alt || ''
    img.loading = 'lazy'
    img.decoding = 'async'
  }
  for (const image of Array.from(holder.querySelectorAll('image[data-ew-img]'))) {
    const id = imageIds.get(image.getAttribute('data-ew-img') ?? '')
    if (id) image.setAttribute('href', `/api/images/${id}`)
  }
  for (const a of Array.from(holder.querySelectorAll('a[href^="http"], a[href^="mailto:"]'))) {
    a.setAttribute('target', '_blank')
    a.setAttribute('rel', 'noopener noreferrer nofollow')
  }
  return holder.innerHTML
}
