import { htmlRangesFromSelection } from './html-chapters'

/** A stretch of one chunk's text, as the database stores it. */
export type ChunkRange = { chunkId: string; start: number; end: number }

/**
 * Where a selection falls, in chunk offsets.
 *
 * The DOM is the wrong coordinate system to keep a highlight in: it is
 * re-split every render by emphasis, by the narration, and by the marks
 * themselves. Chunk offsets are the same on every device, in every
 * voice, after any re-render - the same reason sentence offsets live
 * there.
 *
 * Every piece of a chunk carries `data-chunk-id` and the offset at which
 * that piece begins, so a position is (that offset + characters before
 * the node inside that piece). A chunk broken across three paragraphs is
 * three pieces with three different starting offsets, which is exactly
 * why the attribute has to exist rather than being counted from the
 * first span found.
 *
 * A selection crossing chunks yields one range per chunk, because that
 * is what it is: marking a sentence that straddles a chunk boundary is
 * still marking one sentence, and it must survive being stored as the
 * two halves it actually occupies.
 */
export function rangesFromSelection(root: HTMLElement, range: Range): ChunkRange[] {
  if (range.collapsed) return []
  // The part of it in chapters shown in the book's own markup, which carry
  // no pieces: their text index answers instead.
  const inMarkup = root.querySelector('[data-html-chapter]') ? htmlRangesFromSelection(range) : []

  const out = new Map<string, ChunkRange>()
  const pieces = root.querySelectorAll<HTMLElement>('[data-chunk-id][data-chunk-offset]')

  for (const piece of pieces) {
    if (!range.intersectsNode(piece)) continue

    const chunkId = piece.dataset.chunkId
    const pieceStart = Number(piece.dataset.chunkOffset)
    if (!chunkId || !Number.isFinite(pieceStart)) continue

    // Clamp the selection to this piece, so a range that began three
    // paragraphs up contributes only the part that lands here.
    const clipped = range.cloneRange()
    const whole = document.createRange()
    whole.selectNodeContents(piece)
    if (clipped.compareBoundaryPoints(Range.START_TO_START, whole) < 0) {
      clipped.setStart(whole.startContainer, whole.startOffset)
    }
    if (clipped.compareBoundaryPoints(Range.END_TO_END, whole) > 0) {
      clipped.setEnd(whole.endContainer, whole.endOffset)
    }

    const before = document.createRange()
    before.setStart(whole.startContainer, whole.startOffset)
    before.setEnd(clipped.startContainer, clipped.startOffset)

    const start = pieceStart + before.toString().length
    const end = start + clipped.toString().length
    if (end <= start) continue

    // A chunk can appear as several pieces; the marked stretch is from
    // the first character touched to the last.
    const existing = out.get(chunkId)
    out.set(chunkId, {
      chunkId,
      start: existing ? Math.min(existing.start, start) : start,
      end: existing ? Math.max(existing.end, end) : end,
    })
  }

  return [...out.values(), ...inMarkup]
}
