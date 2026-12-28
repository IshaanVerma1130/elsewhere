/** One bar's vertical span, in page coordinates. */
export type BarSpan = { chunkId: string; top: number; bottom: number }

/**
 * How far each bar must be stretched to reach the next part of its own
 * passage.
 *
 * A chunk is a unit of narration, not a paragraph: one runs to ~900
 * characters and regularly covers three paragraphs. Drawn as a bar per
 * paragraph, one passage looked like three, and clicking the third
 * "started from the wrong place" - it did not, it started from the top of
 * the passage all three belong to.
 *
 * So a passage that continues gets one unbroken bar: every part but the
 * last is stretched across the gap to the next part.
 *
 * Indexed by position in the input, which is DOM order.
 */
export function bridgeExtensions(spans: BarSpan[]): Map<number, number> {
  const out = new Map<number, number>()
  const lastSeen = new Map<string, number>()

  for (let i = 0; i < spans.length; i += 1) {
    const span = spans[i]
    const previous = lastSeen.get(span.chunkId)
    if (previous !== undefined) {
      const gap = span.top - spans[previous].bottom
      // Only ever downwards. A later part sitting ABOVE an earlier one is
      // not a gap to bridge - it is a multi-column or reordered layout,
      // and stretching by a negative amount would shorten the bar.
      if (gap > 0) out.set(previous, gap)
    }
    lastSeen.set(span.chunkId, i)
  }
  return out
}
