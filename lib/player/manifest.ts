import { and, asc, eq, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { books, chapters, chunks, audioRenditions, type SentenceOffset } from '@/lib/db/schema'
import { NotFoundError } from '@/lib/pipeline/ingest'

export type ManifestEntry = {
  chunkId: string
  chunkIndex: number
  chapterId: string
  /** null means this chunk has no audio for this (provider, voice) yet. */
  storageKey: string | null
  /**
   * The rendition row's id, which is a fresh UUID every time the chunk is
   * regenerated - unlike storageKey, which is derived from (chunk, provider,
   * voice) and is therefore IDENTICAL across regenerations.
   *
   * It exists to version the audio URL. Without it the browser holds a
   * year-long immutable cache entry against a URL whose bytes we overwrite,
   * and keeps playing the old audio forever - which is exactly what made a
   * regenerated book still stop where the truncated one used to.
   */
  renditionId: string | null
  durationMs: number | null
  textLength: number
  /**
   * The passage's first six words plus an ellipsis (Task 16B) - the transfer
   * roll's middle line names what is uploading right now ("It was the best
   * of…"), and a reader watching a move should see prose, not a chunk id.
   * Always the raw text, never normalizedText: the roll is read by a human,
   * and normalization exists for the TTS provider, not for display.
   *
   * Optional, not required: dozens of existing fixtures across this
   * codebase build a `ManifestEntry` by hand without it, and none of them
   * are testing the transfer roll - only `bookManifest`'s own real callers
   * need to supply it. Every consumer treats a missing one as `''`.
   */
  opening?: string
  sentenceOffsets: SentenceOffset[]
  /**
   * Whether the rendition has stored word timings. A flag, not the timings:
   * they are ~3 KB a chunk and would ride in the book page's payload and
   * every manifest refetch. The client fetches them per passage from
   * /api/chunks/[id]/timings (lib/player/timings-client.ts). Optional so
   * hand-built fixtures keep compiling; bookManifest always sets it.
   */
  hasTimings?: boolean
  /**
   * The chunk's own generation status. Carried so the scrubber can tell a
   * chunk that FAILED from one simply not attempted yet - without it the two
   * render identically, and the only report of a failure is a sentence a
   * thousand pixels away from the marks it describes.
   */
  status: string
}

/**
 * Everything the player needs about one book, in playback order.
 *
 * Ungenerated chunks are included with null audio rather than filtered out:
 * the scrubber has to render them as a distinct "not yet generated" region,
 * and dropping them would silently shorten the timeline and misplace every
 * position after the first gap.
 *
 * The ownership check is a separate query on purpose. Folding it into the
 * join would make "book you don't own" and "book with no chunks" both return
 * an empty array, and the caller could not answer 404 for the first without
 * also 404-ing a legitimately empty book.
 */
export async function bookManifest(
  userId: string,
  bookId: string,
  providerId: string,
  voiceId: string,
): Promise<ManifestEntry[]> {
  const [book] = await db
    .select({ id: books.id, audioHome: books.audioHome })
    .from(books)
    .where(and(eq(books.id, bookId), eq(books.userId, userId)))
    .limit(1)
  if (!book) throw new NotFoundError('Book not found')

  const rows = await db
    .select({
      chunkId: chunks.id,
      chunkIndex: chunks.index,
      chapterId: chunks.chapterId,
      rawText: chunks.rawText,
      normalizedText: chunks.normalizedText,
      sentenceOffsets: chunks.sentenceOffsets,
      status: chunks.status,
      renditionId: audioRenditions.id,
      storageKey: audioRenditions.storageKey,
      durationMs: audioRenditions.durationMs,
      // Computed in SQL so the jsonb itself is never read for the manifest.
      hasTimings: sql<boolean>`${audioRenditions.wordTimings} is not null`,
    })
    .from(chunks)
    // Left join, not inner: a chunk without audio still occupies its place
    // in the timeline.
    .leftJoin(
      audioRenditions,
      and(
        eq(audioRenditions.chunkId, chunks.id),
        eq(audioRenditions.providerId, providerId),
        eq(audioRenditions.voiceId, voiceId),
      ),
    )
    // Inner join, unlike the rendition join above: a chunk belonging to
    // the cover, the copyright page or the index is not something to be
    // spoken, so it must not occupy a slot on the timeline. Filtered here
    // rather than at each caller because every surface that reasons about
    // audio is built from this manifest. A figure caption is the same
    // case at the scale of one passage.
    .innerJoin(chapters, eq(chunks.chapterId, chapters.id))
    .where(and(eq(chunks.bookId, bookId), eq(chapters.matter, 'body'), eq(chunks.narrated, true)))
    .orderBy(asc(chunks.index))

  return rows.map((r) => ({
    chunkId: r.chunkId,
    chunkIndex: r.chunkIndex,
    chapterId: r.chapterId,
    // A device book being moved to the cloud has files on the server that
    // are not its home yet (they are staged under the move's reservation,
    // §4 of the design doc) - other devices must not be told they can play
    // a book that is still only playable in the browser doing the move.
    storageKey: book.audioHome === 'cloud' ? (r.storageKey ?? null) : null,
    renditionId: r.renditionId ?? null,
    durationMs: r.durationMs ?? null,
    status: r.status,
    // The spoken text is the normalized text when it exists - that is what
    // actually gets sent to the TTS provider, so its length is the right
    // basis for estimating how long an ungenerated chunk's audio will run
    // (see MS_PER_CHAR in lib/player/timeline.ts). This is NOT what elapsed
    // time gets apportioned across during playback - activeSentenceIndex
    // apportions against sentenceOffsets, which are computed against
    // rawText, never against textLength.
    textLength: (r.normalizedText ?? r.rawText).length,
    opening: firstWords(r.rawText, 6),
    sentenceOffsets: r.sentenceOffsets,
    hasTimings: r.hasTimings === true,
  }))
}

/** The first `count` whitespace-separated words of `text`, plus an ellipsis. */
function firstWords(text: string, count: number): string {
  return `${text.trim().split(/\s+/).slice(0, count).join(' ')}…`
}
