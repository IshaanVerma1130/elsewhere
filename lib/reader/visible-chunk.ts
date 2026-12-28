import { readingArea, readingColumns } from './glide'
import { caretPoint, htmlChunkRange, htmlPointToChunk, htmlVisible } from './html-chapters'
import type { Bookmark } from '@/stores/bookmarksStore'

/** The first and last passage showing in the reading area, as chunk indices. */
export type VisibleChunks = {
  first: number
  last: number
  /** A point on the first line of the first passage that shows, for the caret. */
  at: { x: number; y: number }
}

/**
 * The passages showing in the reading area - the top line under the header
 * down to the foot - or null when no text is on the page. Pieces are in
 * reading order, so the first whose bottom clears the top of the area is
 * the first; a passage cut by the header counts, since its rest is what is
 * on screen.
 *
 * Read once, on demand, not on scroll. Works in Pages too: a passage in a
 * column off the spread does not count, judged against Pages' own box
 * (readingColumns) rather than the window.
 */
export function visibleChunks(): VisibleChunks | null {
  const { top, height } = readingArea()
  const bottom = top + height
  const { left, right } = readingColumns()
  // Chapters in the book's own markup have no pieces; whichever of the two
  // kinds of chapter is higher on screen holds the first visible passage.
  const markup = htmlVisible(top, bottom, left, right)
  let first: number | null = null
  let firstY = Infinity
  let at = { x: left + 24, y: top + 12 }
  let last = -1
  for (const piece of document.querySelectorAll<HTMLElement>('[data-chunk-index]')) {
    const rect = piece.getBoundingClientRect()
    if (rect.height === 0 || rect.bottom <= top) continue
    // Pages: on screen in y, but in a column off the spread.
    if (rect.right <= left || rect.left >= right) continue
    if (rect.top >= bottom) break
    const index = Number(piece.dataset.chunkIndex)
    if (!Number.isFinite(index)) continue
    if (first === null) {
      first = index
      firstY = rect.top
      // Within the piece and the box, not at the top of the window: a
      // passage can begin on the spread before.
      at = { x: Math.max(rect.left, left) + 24, y: Math.max(rect.top, top) + 12 }
    }
    last = Math.max(last, index)
  }
  if (markup) {
    if (first === null || markup.first.y < firstY) {
      first = markup.first.chunkIndex
      at = markup.first.at
    }
    last = Math.max(last, markup.last)
  }
  return first === null ? null : { first, last: Math.max(last, first), at }
}

/** The chunk index of the first passage showing, or null when no text is on the page. */
export function firstVisibleChunkIndex(): number | null {
  return visibleChunks()?.first ?? null
}

/** Where the reader is, in the book's own terms: a passage and the word at the top. */
export type ReadingPoint = { chunkIndex: number; start: number }

/**
 * firstVisibleChunkIndex, plus the offset of the first word under the top
 * line - what a bookmark keeps, so it lands on the same words in Pages and
 * in Scroll rather than on a page that means nothing after a resize.
 *
 * The word is found by asking the browser for the caret on the first line
 * of the passage that shows, the way a click is resolved. When that cannot be pinned to the
 * passage already chosen (a gap between pieces, a caret API that is
 * missing) the passage's start stands: a bookmark a sentence early is still
 * the right page.
 */
export function firstVisiblePoint(): ReadingPoint | null {
  const shown = visibleChunks()
  if (!shown) return null
  const chunkIndex = shown.first
  const fallback = { chunkIndex, start: 0 }
  const caret = caretPoint(shown.at.x, shown.at.y)
  if (!caret) return fallback

  const inMarkup = htmlPointToChunk(caret.node, caret.offset)
  if (inMarkup) return inMarkup.chunk.index === chunkIndex ? { chunkIndex, start: inMarkup.offset } : fallback

  const el = caret.node instanceof Element ? caret.node : caret.node.parentElement
  const piece = el?.closest<HTMLElement>('[data-chunk-index][data-chunk-offset]')
  if (!piece || Number(piece.dataset.chunkIndex) !== chunkIndex) return fallback
  const before = document.createRange()
  before.selectNodeContents(piece)
  before.setEnd(caret.node, caret.offset)
  return { chunkIndex, start: Number(piece.dataset.chunkOffset) + before.toString().length }
}

/**
 * The bookmarks whose word is on the page showing.
 *
 * By the word, not the passage: a passage can run across two spreads, and a
 * bookmark in it belongs to the one its word is on. In a chapter in the
 * book's markup the word's own line is measured; otherwise the piece of the
 * passage that holds the offset.
 */
export function bookmarksOnPage(bookmarks: Bookmark[]): Bookmark[] {
  const { top, height } = readingArea()
  const bottom = top + height
  const { left, right } = readingColumns()
  const inView = (r: DOMRect) => r.width > 0 && r.bottom > top && r.top < bottom && r.right > left && r.left < right
  return bookmarks.filter((b) => {
    const word = htmlChunkRange(b.chunkId, b.start, b.start + 1)
    if (word) return Array.from(word.getClientRects()).some(inView)
    let piece: HTMLElement | null = null
    for (const p of document.querySelectorAll<HTMLElement>(`[data-chunk-id="${CSS.escape(b.chunkId)}"]`)) {
      if (Number(p.dataset.chunkOffset ?? 0) > b.start) break
      piece = p
    }
    return piece !== null && inView(piece.getBoundingClientRect())
  })
}
