import { eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { books, users } from '@/lib/db/schema'
import { deleteBook, listBooks, getBookWithContent } from './ingest'
import { getPosition } from '@/lib/player/position'
import { marksForBooks } from '@/lib/reader/highlights'
import { getLogger } from '@/lib/log'

/**
 * Everything this service holds about one account, as one JSON document.
 *
 * Includes the book text. It is the reader's own text, we are holding a
 * copy of it, and an export that omits the thing it mostly stores is not
 * an export. Bounded by the ingest caps, so a complete account is a few
 * megabytes rather than an unbounded response.
 *
 * The audio is deliberately absent: it is either in the reader's own
 * browser or, for a book they moved to the cloud, in our storage - and
 * either way "Export as M4B" or "Save a backup" in the book's Audio
 * Studio is the way out for it, not this JSON document.
 */
export async function exportAccount(userId: string) {
  const [account] = await db.select().from(users).where(eq(users.id, userId)).limit(1)
  const shelf = await listBooks(userId)

  // The marks a reader made are the part of this they would most miss.
  const allMarks = await marksForBooks(userId, shelf.map((b) => b.id))

  const exported = []
  for (const b of shelf) {
    const content = await getBookWithContent(userId, b.id)
    if (!content) continue
    const position = await getPosition(userId, b.id).catch(() => null)
    exported.push({
      title: content.book.title,
      author: content.book.author,
      sourceFilename: content.book.sourceFilename,
      addedAt: content.book.createdAt,
      position,
      marks: allMarks
        .filter((m) => m.bookId === b.id)
        .map((m) => ({
          colour: m.colour,
          style: m.style,
          note: m.note,
          madeAt: m.createdAt,
          // The words themselves, so the export means something without
          // this service to resolve offsets against.
          text:
            content.chunks.find((c) => c.id === m.chunkId)?.rawText.slice(m.start, m.end) ?? null,
        })),
      chapters: [...content.frontMatter.chapters, ...content.chapters].map((c) => ({
        index: c.index,
        title: c.title,
        matter: c.matter,
      })),
      text: [...content.frontMatter.chunks, ...content.chunks]
        .sort((a, z) => a.index - z.index)
        .map((c) => c.rawText)
        .join('\n\n'),
    })
  }

  return {
    exportedAt: new Date().toISOString(),
    account: { email: account?.email ?? null, name: account?.name ?? null },
    books: exported,
  }
}

/**
 * Remove the account and everything under it.
 *
 * Books go one at a time through deleteBook rather than letting the
 * cascade take them, because the cascade only knows about rows - the
 * stored audio is named by rows that would no longer exist, and on a
 * filesystem deployment that is ~80MB a book left behind with nothing
 * left to find it by.
 *
 * Irreversible, and the caller is responsible for having asked.
 */
export async function deleteAccount(userId: string): Promise<void> {
  const shelf = await db.select({ id: books.id }).from(books).where(eq(books.userId, userId))
  for (const { id } of shelf) await deleteBook(userId, id)

  // The cascade takes sessions and anything else keyed to the
  // user, which is what signs them out everywhere as a side effect.
  await db.delete(users).where(eq(users.id, userId))
  getLogger().log({ level: 'info', event: 'account.deleted', userId, books: shelf.length })
}
