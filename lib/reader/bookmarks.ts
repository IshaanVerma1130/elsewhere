import { and, asc, eq, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { bookmarks, books, chunks } from '@/lib/db/schema'
import { NotFoundError } from '@/lib/pipeline/ingest'
import { ValidationError } from '@/lib/api/validation'

/** Every bookmark in one book, oldest first; the reader sorts them into reading order. */
export async function listBookmarks(userId: string, bookId: string) {
  return db
    .select()
    .from(bookmarks)
    .where(and(eq(bookmarks.userId, userId), eq(bookmarks.bookId, bookId)))
    .orderBy(asc(bookmarks.createdAt))
}

/**
 * Bookmark a spot: a passage and the offset of its first word.
 *
 * Looked up like a mark's chunk, for the same reason: a chunkId is the one
 * thing the client sends that names somebody else's data, so ownership is
 * checked on the join and another account's chunk is a 404, not a 403.
 */
export async function addBookmark(userId: string, input: { chunkId: string; start: number }) {
  const [owned] = await db
    .select({ bookId: chunks.bookId, length: sql<number>`length(${chunks.rawText})` })
    .from(chunks)
    .innerJoin(books, eq(books.id, chunks.bookId))
    .where(and(eq(chunks.id, input.chunkId), eq(books.userId, userId)))
    .limit(1)
  if (!owned) throw new NotFoundError('Chunk not found')
  if (!Number.isInteger(input.start) || input.start < 0 || input.start > owned.length) {
    throw new ValidationError('A bookmark must sit inside its passage')
  }
  const [row] = await db
    .insert(bookmarks)
    .values({ userId, bookId: owned.bookId, chunkId: input.chunkId, start: input.start })
    .returning()
  return row
}

export async function deleteBookmark(userId: string, bookmarkId: string): Promise<void> {
  const gone = await db
    .delete(bookmarks)
    .where(and(eq(bookmarks.id, bookmarkId), eq(bookmarks.userId, userId)))
    .returning({ id: bookmarks.id })
  if (gone.length === 0) throw new NotFoundError('Bookmark not found')
}
