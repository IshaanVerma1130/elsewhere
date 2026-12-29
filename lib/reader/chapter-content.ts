import { and, asc, eq, inArray } from 'drizzle-orm'
import { db } from '@/lib/db'
import { books, chapters, chunks } from '@/lib/db/schema'
import { imageIdsForBook, NotFoundError } from '@/lib/pipeline/ingest'
import type { ReaderBlock, ReaderChapter, ReaderChunk } from '@/components/reader/ReaderPane'
import { toReaderChapter, toReaderChunk, withImageIds } from '@/lib/reader/client-shape'

/** One chapter as the reader takes it: markup, structure and every passage's text. */
export type ChapterContent = { chapter: ReaderChapter; chunks: ReaderChunk[]; blocks: ReaderBlock[] }

const MOST_AT_ONCE = 12
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The ids a request asked for that can be chapter ids, at most MOST_AT_ONCE. */
export function requestedChapterIds(raw: string | null): string[] {
  return [...new Set((raw ?? '').split(',').map((s) => s.trim()).filter((s) => UUID.test(s)))].slice(0, MOST_AT_ONCE)
}

/**
 * Chapters the book page held back, for the reader that is now near them.
 *
 * Throws NotFoundError for a book that is not this user's: the ownership
 * check comes first because the chapter queries are by book id alone.
 */
export async function chapterContent(userId: string, bookId: string, ids: string[]): Promise<ChapterContent[]> {
  const [book] = await db
    .select({ id: books.id })
    .from(books)
    .where(and(eq(books.id, bookId), eq(books.userId, userId)))
    .limit(1)
  if (!book) throw new NotFoundError('Book not found')
  if (ids.length === 0) return []

  const [rows, chunkRows, imageIds] = await Promise.all([
    db
      .select()
      .from(chapters)
      .where(and(eq(chapters.bookId, bookId), inArray(chapters.id, ids)))
      .orderBy(asc(chapters.index)),
    db
      .select()
      .from(chunks)
      .where(and(eq(chunks.bookId, bookId), inArray(chunks.chapterId, ids)))
      .orderBy(asc(chunks.index)),
    imageIdsForBook(userId, bookId),
  ])
  return rows.map((row) => ({
    chapter: toReaderChapter(row),
    chunks: chunkRows.filter((c) => c.chapterId === row.id).map(toReaderChunk),
    blocks: withImageIds(row.blocks, imageIds),
  }))
}
