import { and, eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { books, chunks, audioRenditions } from '@/lib/db/schema'
import { NotFoundError } from '@/lib/pipeline/ingest'
import type { WordTiming } from './word-timing'

/**
 * One chunk's stored word timings for a voice, or null when its rendition
 * has none (or there is no rendition yet).
 *
 * Scoped by the book's owner: a chunk in someone else's book, and one that
 * does not exist, both throw NotFoundError, so the route answers 404 either
 * way and never confirms the row exists.
 */
export async function chunkTimings(
  userId: string,
  chunkId: string,
  providerId: string,
  voiceId: string,
): Promise<WordTiming[] | null> {
  const [row] = await db
    .select({ wordTimings: audioRenditions.wordTimings })
    .from(chunks)
    .innerJoin(books, eq(chunks.bookId, books.id))
    .leftJoin(
      audioRenditions,
      and(
        eq(audioRenditions.chunkId, chunks.id),
        eq(audioRenditions.providerId, providerId),
        eq(audioRenditions.voiceId, voiceId),
      ),
    )
    .where(and(eq(chunks.id, chunkId), eq(books.userId, userId)))
    .limit(1)
  if (!row) throw new NotFoundError('Chunk not found')
  return row.wordTimings ?? null
}
