import { htmlChunkRange } from './html-chapters'

/**
 * A DOM Range over raw chunk characters [start, end) of one chunk, or null
 * when they are not on the page.
 *
 * The inverse of rangesFromSelection, and it rests on the same fact: every
 * rendered piece of a chunk carries `data-chunk-offset`, and the text inside
 * it is exactly `rawText.slice(offset, offset + length)` - the run spans,
 * figure-reference links and the listen bar add elements around that text
 * and nothing to it, so the characters of a piece can be counted straight
 * through its text nodes. A chunk split over several paragraphs is several
 * pieces, which is why the piece is found by offset rather than counted from
 * the first one.
 *
 * A range is clamped to the piece it starts in. A spoken word is a run of
 * characters inside one paragraph, so it never legitimately crosses a piece;
 * if a bad timing says it does, the part on this piece is what is returned.
 */
export function chunkRange(root: ParentNode, chunkId: string, start: number, end: number): Range | null {
  if (!(end > start)) return null
  // A chapter shown in the book's own markup has no pieces; its index knows.
  const inMarkup = htmlChunkRange(chunkId, start, end)
  if (inMarkup) return inMarkup

  const id = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(chunkId) : chunkId.replace(/["\\]/g, '\\$&')
  for (const piece of root.querySelectorAll<HTMLElement>(`[data-chunk-id="${id}"]`)) {
    const offset = Number(piece.dataset.chunkOffset)
    const length = piece.textContent?.length ?? 0
    if (!Number.isFinite(offset) || start < offset || start >= offset + length) continue

    const from = locate(piece, start - offset, 'start')
    const to = locate(piece, Math.min(end, offset + length) - offset, 'end')
    if (!from || !to) return null

    const range = document.createRange()
    range.setStart(from.node, from.offset)
    range.setEnd(to.node, to.offset)
    return range
  }
  return null
}

/**
 * The text node and offset holding character `at` of `piece`. A start
 * boundary belongs to the node that begins with the character, an end
 * boundary to the node that ends with the one before it, so neither drifts
 * into a neighbouring run on an exact seam.
 */
function locate(piece: HTMLElement, at: number, edge: 'start' | 'end'): { node: Text; offset: number } | null {
  const walker = document.createTreeWalker(piece, NodeFilter.SHOW_TEXT)
  let seen = 0
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    const next = seen + node.data.length
    if (edge === 'start' ? at < next : at <= next && at > seen) return { node, offset: at - seen }
    seen = next
  }
  return null
}

/**
 * How many characters of `piece` come before the DOM point (node, offset):
 * the inverse of chunkRange's locate, counted through the same text nodes.
 * Add the piece's `data-chunk-offset` to get a chunk character - this is how
 * a click on a word becomes the character it was on.
 *
 * Null when the point is not inside the piece, which is what a caret API
 * answers for a click on the margin bar or between paragraphs.
 */
export function chunkOffsetAt(piece: Element, node: Node, offset: number): number | null {
  if (!piece.contains(node)) return null

  if (node.nodeType === Node.TEXT_NODE) {
    const walker = document.createTreeWalker(piece, NodeFilter.SHOW_TEXT)
    let seen = 0
    for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
      if (n === node) return seen + Math.min(offset, n.data.length)
      seen += n.data.length
    }
    return null
  }

  // A point between child elements (some browsers answer this for a click
  // in the gap between runs): everything before it, however it is nested.
  const before = document.createRange()
  before.setStart(piece, 0)
  before.setEnd(node, offset)
  return before.toString().length
}

/**
 * The passage and character a DOM point is on, read off the rendered piece
 * holding it (`data-chunk-id`, `data-chunk-offset`). Null when the point is
 * not inside one.
 */
export function chunkPlaceAt(node: Node, offset: number): { chunkId: string; start: number } | null {
  const from = node instanceof Element ? node : node.parentElement
  const piece = from?.closest<HTMLElement>('[data-chunk-id][data-chunk-offset]')
  const within = piece ? chunkOffsetAt(piece, node, offset) : null
  return piece && within !== null
    ? { chunkId: piece.dataset.chunkId!, start: Number(piece.dataset.chunkOffset) + within }
    : null
}
