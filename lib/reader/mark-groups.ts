import type { ReaderChunk, ReaderMark } from '@/components/reader/ReaderPane'

/**
 * The reader's selections, rebuilt from the marks they were stored as.
 *
 * A selection is stored as one mark per passage it touched (see
 * useMarks.create), because a chunk offset only means something inside its
 * own chunk. Everything the reader does with a mark - edit it, delete it,
 * list it - is done to the selection, so they are put back together here:
 * a mark that runs to the end of its passage joins the next one if that
 * starts the following passage in the same colour and style.
 *
 * Contiguity is the only link the rows have, and two touching marks of one
 * colour read as one stretch on the page anyway. It also covers every mark
 * saved before this existed, with no migration.
 *
 * In reading order. A mark whose passage is not in `chunks` (front matter
 * the reader has not opened) is left out.
 */
export function markGroups(marks: ReaderMark[], chunks: ReaderChunk[]): ReaderMark[][] {
  const order = new Map(chunks.map((c, i) => [c.id, i]))
  const placed = marks
    .filter((m) => order.has(m.chunkId))
    .map((mark) => ({ mark, order: order.get(mark.chunkId)! }))
    .sort((a, b) => a.order - b.order || a.mark.start - b.mark.start)

  const groups: ReaderMark[][] = []
  let last: (typeof placed)[number] | null = null
  for (const p of placed) {
    if (last && continues(last, p, chunks)) groups[groups.length - 1].push(p.mark)
    else groups.push([p.mark])
    last = p
  }
  return groups
}

/** Whether `b` carries on the selection `a` belongs to, across a passage boundary. */
function continues(
  a: { mark: ReaderMark; order: number },
  b: { mark: ReaderMark; order: number },
  chunks: ReaderChunk[],
): boolean {
  if (b.order !== a.order + 1) return false
  if (a.mark.colour !== b.mark.colour || a.mark.style !== b.mark.style) return false
  // Whitespace either side of the boundary is not text the selection
  // skipped: a passage's pieces need not carry its trailing space.
  return (
    chunks[a.order].rawText.slice(a.mark.end).trim() === '' &&
    chunks[b.order].rawText.slice(0, b.mark.start).trim() === ''
  )
}

/** The selection a mark belongs to: every mark stored for it, in reading order. */
export function groupOf(mark: ReaderMark, marks: ReaderMark[], chunks: ReaderChunk[]): ReaderMark[] {
  return markGroups(marks, chunks).find((g) => g.some((m) => m.id === mark.id)) ?? [mark]
}
