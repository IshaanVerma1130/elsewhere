import { and, desc, eq, isNotNull } from 'drizzle-orm'
import { db } from '@/lib/db'
import { books, wantToRead } from '@/lib/db/schema'
import { lookupStoreBook } from '@/lib/gutenberg/gutendex'
import { NotFoundError } from '@/lib/pipeline/ingest'

/**
 * Saves a Store book for later. The title and author come from Gutendex
 * here, never from the request: a client could otherwise put anything on
 * the reader's list. A book the Store would not list is not found.
 */
export async function saveWantToRead(userId: string, gutenbergId: number): Promise<void> {
  const book = await lookupStoreBook(gutenbergId)
  if (!book) throw new NotFoundError()
  await db
    .insert(wantToRead)
    .values({ userId, gutenbergId, title: book.title, author: book.authors[0] ?? null })
    .onConflictDoNothing()
}

/** Another account's row, or none, is not found: never "not yours". */
export async function removeWantToRead(userId: string, gutenbergId: number): Promise<void> {
  const gone = await db
    .delete(wantToRead)
    .where(and(eq(wantToRead.userId, userId), eq(wantToRead.gutenbergId, gutenbergId)))
    .returning({ id: wantToRead.gutenbergId })
  if (gone.length === 0) throw new NotFoundError()
}

export async function listWantToRead(userId: string) {
  return db
    .select({
      gutenbergId: wantToRead.gutenbergId,
      title: wantToRead.title,
      author: wantToRead.author,
      createdAt: wantToRead.createdAt,
    })
    .from(wantToRead)
    .where(eq(wantToRead.userId, userId))
    .orderBy(desc(wantToRead.createdAt))
}

export async function savedIds(userId: string): Promise<Set<number>> {
  const rows = await db.select({ id: wantToRead.gutenbergId }).from(wantToRead).where(eq(wantToRead.userId, userId))
  return new Set(rows.map((r) => r.id))
}

/** Gutenberg number -> this reader's book id, for "In your Library". */
export async function libraryGutenbergIds(userId: string): Promise<Map<number, string>> {
  const rows = await db
    .select({ gutenbergId: books.gutenbergId, id: books.id })
    .from(books)
    .where(and(eq(books.userId, userId), isNotNull(books.gutenbergId)))
  return new Map(rows.map((r) => [r.gutenbergId as number, r.id]))
}
