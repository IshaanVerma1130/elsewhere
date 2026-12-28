import { and, asc, eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { bookImages, books, chapters, chunks, type ChapterBlock } from '@/lib/db/schema'
import { prepareChapter } from '@/lib/text/prepare'
import { chunkText } from '@/lib/text/chunk'
import { NotFoundError } from '@/lib/pipeline/ingest'

/**
 * Upgrade formatting: a book uploaded before the reader kept each book's
 * own markup gets it from the original file, re-supplied by the reader.
 *
 * The file has already been opened in the browser through the same path
 * as an upload (foliate → clean → walk). Here its chapters go through the
 * same prepareChapter → chunkText as ingest, and the markup is attached
 * only when that yields exactly the chunks the book already has, chapter
 * by chapter. Chunk ids are never touched, so every rendition, mark, note
 * and position keyed to them survives. Anything short of an exact match
 * changes nothing: a book's audio is worth more than its formatting.
 */

export type UpgradeChapter = { text: string; blocks: unknown[]; html: string | null }

export type UpgradeOutcome =
  /** `images`: the pictures already stored, so the browser sends only the ones the markup adds. */
  | { ok: true; chapters: number; images: string[] }
  /** `format`: a PDF or comic, which have no markup to attach. */
  | { ok: false; reason: 'format' | 'chapters' | 'text' }

export async function upgradeFormatting(
  userId: string,
  bookId: string,
  input: { css: string | null; chapters: UpgradeChapter[] },
): Promise<UpgradeOutcome> {
  const [book] = await db
    .select({ id: books.id, format: books.format })
    .from(books)
    .where(and(eq(books.id, bookId), eq(books.userId, userId)))
    .limit(1)
  if (!book) throw new NotFoundError()
  if (book.format) return { ok: false, reason: 'format' }

  const [stored, storedChunks] = await Promise.all([
    db.select({ id: chapters.id }).from(chapters).where(eq(chapters.bookId, bookId)).orderBy(asc(chapters.index)),
    db
      .select({ chapterId: chunks.chapterId, rawText: chunks.rawText })
      .from(chunks)
      .where(eq(chunks.bookId, bookId))
      .orderBy(asc(chunks.index)),
  ])
  if (stored.length !== input.chapters.length) return { ok: false, reason: 'chapters' }

  // Per chapter, not over the book as one list: the markup is attached to a
  // chapter, so the chapter it is attached to must be the one whose text it
  // walks to.
  const byChapter = new Map<string, string[]>()
  for (const c of storedChunks) byChapter.set(c.chapterId, [...(byChapter.get(c.chapterId) ?? []), c.rawText])
  for (const [i, chapter] of input.chapters.entries()) {
    const { text, hardBreaks } = prepareChapter(chapter.text, chapter.blocks as ChapterBlock[])
    const fresh = chunkText(text, { hardBreaks }).map((piece) => piece.text)
    const old = byChapter.get(stored[i].id) ?? []
    if (fresh.length !== old.length || fresh.some((t, k) => t !== old[k])) return { ok: false, reason: 'text' }
  }

  await db.transaction(async (tx) => {
    for (const [i, chapter] of input.chapters.entries()) {
      await tx.update(chapters).set({ html: chapter.html }).where(eq(chapters.id, stored[i].id))
    }
    await tx.update(books).set({ css: input.css, updatedAt: new Date() }).where(eq(books.id, bookId))
  })
  const images = await db.select({ href: bookImages.href }).from(bookImages).where(eq(bookImages.bookId, bookId))
  return { ok: true, chapters: stored.length, images: images.map((i) => i.href) }
}
