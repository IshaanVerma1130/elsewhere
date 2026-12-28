import type { TextIndex } from '@/lib/book/text-walk'
import type { ChunkRange } from './selection'

/**
 * The chapters on the page that show the book's own markup, and the way
 * between their text and the DOM.
 *
 * A block-rendered chapter carries its coordinates on its own spans
 * (`data-chunk-id`, `data-chunk-offset`). A chapter in the book's markup
 * cannot: nothing in the book's DOM is wrapped or rewritten. So each one
 * registers its TextIndex here, and the reader's seams - chunkRange,
 * rangesFromSelection, narratedElement, the first visible passage - ask
 * this registry before they look for spans.
 */

export type HtmlChunk = { id: string; index: number; charStart: number; charEnd: number }

type Entry = { chapterId: string; root: Element; index: TextIndex; chunks: HtmlChunk[] }

const entries = new Map<string, Entry>()
const byChunk = new Map<string, Entry>()

export function registerHtmlChapter(entry: Entry): () => void {
  entries.set(entry.chapterId, entry)
  for (const c of entry.chunks) byChunk.set(c.id, entry)
  return () => {
    if (entries.get(entry.chapterId) !== entry) return
    entries.delete(entry.chapterId)
    for (const c of entry.chunks) if (byChunk.get(c.id) === entry) byChunk.delete(c.id)
  }
}

export function htmlChapters(): Iterable<Entry> {
  return entries.values()
}

/** A Range over chunk characters [start, end), when the chunk is in a markup chapter. */
export function htmlChunkRange(chunkId: string, start: number, end: number): Range | null {
  const entry = byChunk.get(chunkId)
  const chunk = entry?.chunks.find((c) => c.id === chunkId)
  if (!entry || !chunk || !(end > start)) return null
  return entry.index.rangeFor(chunk.charStart + start, chunk.charStart + Math.min(end, chunk.charEnd - chunk.charStart))
}

/** htmlChunkRange for a passage known by its index rather than its id. */
export function htmlChunkRangeByIndex(chunkIndex: number, start: number, end: number): Range | null {
  for (const entry of entries.values()) {
    const chunk = entry.chunks.find((c) => c.index === chunkIndex)
    if (chunk) return htmlChunkRange(chunk.id, start, end)
  }
  return null
}

/** A Range over a chapter's own text offsets. */
export function htmlChapterRange(chapterId: string, start: number, end: number): Range | null {
  return entries.get(chapterId)?.index.rangeFor(start, end) ?? null
}

/** The passage a DOM point falls in, and how far into it. */
export function htmlPointToChunk(
  node: Node,
  offset: number,
): { chunk: HtmlChunk; offset: number; chapterId: string; at: number } | null {
  for (const entry of entries.values()) {
    if (!entry.root.contains(node)) continue
    const at = entry.index.offsetAt(node, offset)
    if (at === null) return null
    // The passage holding the point, or the one before a gap between two.
    let found: HtmlChunk | null = null
    for (const c of entry.chunks) if (c.charStart <= at) found = c
    if (!found) return null
    return { chunk: found, offset: Math.max(0, Math.min(at, found.charEnd) - found.charStart), chapterId: entry.chapterId, at }
  }
  return null
}

/** The DOM point under the pointer, from whichever caret API the browser has. */
export function caretPoint(x: number, y: number): { node: Node; offset: number } | null {
  if (typeof document.caretPositionFromPoint === 'function') {
    const p = document.caretPositionFromPoint(x, y)
    return p ? { node: p.offsetNode, offset: p.offset } : null
  }
  if (typeof document.caretRangeFromPoint === 'function') {
    const r = document.caretRangeFromPoint(x, y)
    return r ? { node: r.startContainer, offset: r.startOffset } : null
  }
  return null
}

/** rangesFromSelection, for the part of a selection that lies in markup chapters. */
export function htmlRangesFromSelection(range: Range): ChunkRange[] {
  const out: ChunkRange[] = []
  for (const entry of entries.values()) {
    if (!range.intersectsNode(entry.root)) continue
    const whole = document.createRange()
    whole.selectNodeContents(entry.root)
    const clipped = range.cloneRange()
    if (clipped.compareBoundaryPoints(Range.START_TO_START, whole) < 0) clipped.setStart(whole.startContainer, whole.startOffset)
    if (clipped.compareBoundaryPoints(Range.END_TO_END, whole) > 0) clipped.setEnd(whole.endContainer, whole.endOffset)
    const from = pointOffset(entry, clipped.startContainer, clipped.startOffset, 'start')
    const to = pointOffset(entry, clipped.endContainer, clipped.endOffset, 'end')
    if (from === null || to === null || to <= from) continue
    for (const c of entry.chunks) {
      const s = Math.max(from, c.charStart)
      const e = Math.min(to, c.charEnd)
      if (e > s) out.push({ chunkId: c.id, start: s - c.charStart, end: e - c.charStart })
    }
  }
  return out
}

/**
 * A boundary point as a text offset. A start inside a node maps to the
 * character there; an end maps past the character before it, so a
 * selection that ends after a word includes the word.
 */
function pointOffset(entry: Entry, node: Node, offset: number, edge: 'start' | 'end'): number | null {
  if (edge === 'end' && node.nodeType === Node.TEXT_NODE && offset > 0) {
    const before = entry.index.offsetAt(node, offset - 1)
    return before === null ? null : before + 1
  }
  if (node.nodeType !== Node.TEXT_NODE) {
    // Between elements: the first text after (start) or the last before (end).
    const walker = document.createTreeWalker(entry.root, NodeFilter.SHOW_TEXT)
    const probe = document.createRange()
    probe.setStart(node, offset)
    let last: Text | null = null
    for (let t = walker.nextNode() as Text | null; t; t = walker.nextNode() as Text | null) {
      const cmp = probe.comparePoint(t, 0)
      if (cmp >= 0) {
        if (edge === 'start') return entry.index.offsetAt(t, 0)
        break
      }
      last = t
    }
    if (edge === 'end' && last && last.data.length > 0) {
      const at = entry.index.offsetAt(last, last.data.length - 1)
      return at === null ? null : at + 1
    }
    return edge === 'end' ? 0 : entry.index.text.length
  }
  return entry.index.offsetAt(node, offset)
}

/**
 * The passages of markup chapters showing in a box, in viewport coordinates:
 * the first (with where it sits, to compare with a block chapter's, and a
 * point on the first line of it that shows) and the last. A passage shows where any of its lines does - in Pages one can
 * start in the column before the spread and run on into it - and a line
 * outside the box in x is clipped, however near it is to the window.
 */
export function htmlVisible(
  top: number,
  bottom: number,
  left: number,
  right: number,
): { first: { chunkIndex: number; y: number; at: { x: number; y: number } }; last: number } | null {
  let first: { chunkIndex: number; y: number; at: { x: number; y: number } } | null = null
  let last = -1
  for (const entry of entries.values()) {
    const box = entry.root.getBoundingClientRect()
    if (box.bottom <= top || box.top >= bottom) continue
    let seen = false
    for (const c of entry.chunks) {
      const rects = entry.index.rangeFor(c.charStart, c.charEnd)?.getClientRects()
      let shown: DOMRect | null = null
      if (rects) {
        for (const r of rects) {
          if (r.width > 0 && r.bottom > top && r.top < bottom && r.right > left && r.left < right) {
            shown = r
            break
          }
        }
      }
      if (!shown) {
        // Chunks run in reading order: past the ones showing, none more are.
        if (seen) break
        continue
      }
      seen = true
      if (!first || shown.top < first.y) {
        // On the line itself, inside the box: a passage can start on the
        // spread before, and only a point on what shows says where in it.
        const x = Math.max(shown.left, left) + 2
        const y = Math.max(shown.top, top) + Math.min(shown.height / 2, 10)
        first = { chunkIndex: c.index, y: shown.top, at: { x, y } }
      }
      last = Math.max(last, c.index)
    }
  }
  return first ? { first, last } : null
}

/** The narrated sentence, when it is in markup: what narratedElement measures. */
let narrated: Range | null = null
export function setHtmlNarrated(range: Range | null): void {
  narrated = range
  // The margin cursor measures in a layout effect that runs before a
  // chapter's painting effect, so it is told when the sentence has moved.
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(NARRATED_MOVED))
}

/** Fired on window when the painted narrated sentence changes. */
export const NARRATED_MOVED = 'reader:narrated-moved'
export function htmlNarrated(): Range | null {
  return narrated && narrated.startContainer.isConnected ? narrated : null
}
