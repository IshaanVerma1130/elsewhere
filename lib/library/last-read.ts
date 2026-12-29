import type { ShelfPosition } from '@/lib/player/position'

/**
 * The book the reader is in the middle of: the one whose place was saved
 * most recently. Not the first on the shelf (the shelf is in the order books
 * were added), and never a finished one - "continue" a book you have ended
 * is not an invitation anyone wants.
 */
export function lastRead<B extends { id: string; finishedAt: Date | null }>(
  books: B[],
  positions: Map<string, ShelfPosition>,
): { book: B; position: ShelfPosition } | null {
  let best: { book: B; position: ShelfPosition } | null = null
  for (const book of books) {
    const position = positions.get(book.id)
    if (!position || book.finishedAt) continue
    if (!best || position.updatedAt > best.position.updatedAt) best = { book, position }
  }
  return best
}
