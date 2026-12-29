import { and, asc, eq, gt, lt, between } from 'drizzle-orm'
import { db } from '@/lib/db'
import { books, chapters } from '@/lib/db/schema'
import { NotFoundError } from '@/lib/pipeline/ingest'

/** The chosen chapters are not in this book, or run backwards. */
export class NarrationRangeError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'NarrationRangeError'
  }
}

/**
 * Chooses which chapters are narrated: from one chapter to another,
 * inclusive.
 *
 * Detection (lib/epub/parse.ts) guesses where a book begins and ends, and
 * a guess is sometimes wrong in either direction. This is the reader's
 * say over it. Everything before the first chapter becomes front matter
 * (the Opening pages), everything after the last becomes back matter
 * (read, never narrated), and the chapters between are the book.
 *
 * Only `matter` moves. Audio hangs off chunks, not off matter: a rendition
 * made for a chapter that falls outside the range stays where it is, and
 * plays again the moment the range takes the chapter back in. Nothing here
 * deletes or regenerates anything, which is what lets a reader widen the
 * range after the fact without paying for the passages they already have.
 */
export async function setNarrationRange(
  userId: string,
  bookId: string,
  fromChapterId: string,
  toChapterId: string,
): Promise<void> {
  const [owned] = await db
    .select({ id: books.id })
    .from(books)
    .where(and(eq(books.id, bookId), eq(books.userId, userId)))
    .limit(1)
  // 404, never 403: another reader's book must look like one that is absent.
  if (!owned) throw new NotFoundError('Book not found')

  const rows = await db
    .select({ id: chapters.id, index: chapters.index })
    .from(chapters)
    .where(eq(chapters.bookId, bookId))
    .orderBy(asc(chapters.index))
  const from = rows.find((c) => c.id === fromChapterId)
  const to = rows.find((c) => c.id === toChapterId)
  if (!from || !to) throw new NarrationRangeError('Chapter not in this book')
  if (from.index > to.index) throw new NarrationRangeError('The range ends before it starts')

  await db.transaction(async (tx) => {
    const ofBook = eq(chapters.bookId, bookId)
    await tx.update(chapters).set({ matter: 'front' }).where(and(ofBook, lt(chapters.index, from.index)))
    await tx.update(chapters).set({ matter: 'body' }).where(and(ofBook, between(chapters.index, from.index, to.index)))
    await tx.update(chapters).set({ matter: 'back' }).where(and(ofBook, gt(chapters.index, to.index)))
  })
}
