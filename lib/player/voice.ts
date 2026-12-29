import { and, eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { books } from '@/lib/db/schema'
import { NotFoundError } from '@/lib/pipeline/ingest'

/**
 * The voice this book is being read in.
 *
 * Stored on the book because the SERVER renders with it. Progress and the
 * manifest are both keyed by (provider, voice), and while the choice lived
 * only in the browser every server render asked for the provider's default
 * - so a book generated in one voice came back reporting "0 of 1105
 * segments have audio" on every reload, with the recordings sitting right
 * there under a different key.
 *
 * Per book rather than per user: two books can honestly be in two voices,
 * and re-reading one of them should not silently re-key the other's audio.
 */
export async function saveBookVoice(
  userId: string,
  bookId: string,
  providerId: string,
  voiceId: string,
): Promise<void> {
  const updated = await db
    .update(books)
    .set({ ttsProviderId: providerId, voiceId, updatedAt: new Date() })
    .where(and(eq(books.id, bookId), eq(books.userId, userId)))
    .returning({ id: books.id })

  // Scoped by userId in the WHERE, so another user's book is indistinguishable
  // from one that does not exist.
  if (updated.length === 0) throw new NotFoundError('Book not found')
}
