import { and, eq, inArray } from 'drizzle-orm'
import { db } from '@/lib/db'
import { books, playbackPositions } from '@/lib/db/schema'
import { NotFoundError } from '@/lib/pipeline/ingest'
import { ValidationError } from '@/lib/api/validation'

async function assertOwnedBook(userId: string, bookId: string): Promise<void> {
  const [book] = await db
    .select({ id: books.id })
    .from(books)
    .where(and(eq(books.id, bookId), eq(books.userId, userId)))
    .limit(1)
  // NotFound rather than Forbidden: another user's book must be
  // indistinguishable from one that does not exist.
  if (!book) throw new NotFoundError('Book not found')
}

export async function getPosition(
  userId: string,
  bookId: string,
): Promise<{ chunkIndex: number; offsetMs: number; charOffset: number | null }> {
  await assertOwnedBook(userId, bookId)
  const [row] = await db
    .select({
      chunkIndex: playbackPositions.chunkIndex,
      offsetMs: playbackPositions.offsetMs,
      charOffset: playbackPositions.charOffset,
    })
    .from(playbackPositions)
    .where(
      and(eq(playbackPositions.userId, userId), eq(playbackPositions.bookId, bookId)),
    )
    .limit(1)
  // Never listened to is a real, ordinary state - the start of the book.
  return row ?? { chunkIndex: 0, offsetMs: 0, charOffset: null }
}

export async function savePosition(
  userId: string,
  bookId: string,
  chunkIndex: number,
  offsetMs: number,
  /** What the shelf will show. Optional: an older client sends neither. */
  hint: { chapterTitle?: string | null; remainingMs?: number | null; charOffset?: number | null } = {},
): Promise<void> {
  if (!Number.isInteger(chunkIndex) || chunkIndex < 0) {
    throw new ValidationError('chunkIndex must be a non-negative integer')
  }
  if (!Number.isFinite(offsetMs) || offsetMs < 0) {
    throw new ValidationError('offsetMs must be a non-negative number')
  }
  // Dropped rather than rejected, like the shelf hint: an unusable word
  // offset still leaves the chunk, which is a place.
  const charOffset =
    typeof hint.charOffset === 'number' && Number.isInteger(hint.charOffset) && hint.charOffset >= 0
      ? hint.charOffset
      : null
  await assertOwnedBook(userId, bookId)
  await db
    .insert(playbackPositions)
    .values({
      userId,
      bookId,
      chunkIndex,
      offsetMs: Math.round(offsetMs),
      charOffset,
      chapterTitle: hint.chapterTitle ?? null,
      remainingMs:
        typeof hint.remainingMs === 'number' && hint.remainingMs >= 0
          ? Math.round(hint.remainingMs)
          : null,
    })
    // The primary key is (userId, bookId), so every later save for the same
    // book is an update, not a new row.
    .onConflictDoUpdate({
      target: [playbackPositions.userId, playbackPositions.bookId],
      set: {
        chunkIndex,
        offsetMs: Math.round(offsetMs),
        // Always written, null included: a save from the audio must clear
        // the word a reading save left, or the next open lands on stale text.
        charOffset,
        chapterTitle: hint.chapterTitle ?? null,
        remainingMs:
          typeof hint.remainingMs === 'number' && hint.remainingMs >= 0
            ? Math.round(hint.remainingMs)
            : null,
        updatedAt: new Date(),
      },
    })
}

/**
 * Where the reader left off in each of these books, for the shelf.
 *
 * One query for the whole shelf rather than one per cover, and it reads
 * the hints the reading page wrote rather than rebuilding any timeline -
 * see the columns' own note for why that trade is the right way round
 * here.
 */
/** Where the reader was in one book, as the shelf shows it. */
export type ShelfPosition = {
  chapterTitle: string | null
  remainingMs: number | null
  chunkIndex: number
  /** When it was last saved: the most recent is the book being read now. */
  updatedAt: Date
}

export async function positionsForShelf(
  userId: string,
  bookIds: string[],
): Promise<Map<string, ShelfPosition>> {
  if (bookIds.length === 0) return new Map()
  const rows = await db
    .select({
      bookId: playbackPositions.bookId,
      chapterTitle: playbackPositions.chapterTitle,
      remainingMs: playbackPositions.remainingMs,
      chunkIndex: playbackPositions.chunkIndex,
      offsetMs: playbackPositions.offsetMs,
      updatedAt: playbackPositions.updatedAt,
    })
    .from(playbackPositions)
    .where(and(eq(playbackPositions.userId, userId), inArray(playbackPositions.bookId, bookIds)))

  const out = new Map<string, ShelfPosition>()
  for (const r of rows) {
    // A row at the very start is not somewhere to resume. Opening a book
    // and closing it again writes {0, 0}, and "Continue — 0 seconds in"
    // is noise on a shelf.
    if (r.chunkIndex === 0 && r.offsetMs === 0) continue
    out.set(r.bookId, {
      chapterTitle: r.chapterTitle,
      remainingMs: r.remainingMs,
      chunkIndex: r.chunkIndex,
      updatedAt: r.updatedAt,
    })
  }
  return out
}
