import { describe, it, expect, afterAll, beforeEach } from 'vitest'
import { eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { books, chapters, chunks, audioRenditions, users } from '@/lib/db/schema'
import { saveBookVoice } from '../voice'
import { bookProgress } from '@/lib/pipeline/synthesize'
import { bookManifest } from '../manifest'
import { NotFoundError } from '@/lib/pipeline/ingest'

const USER = 'voice-test-user'
const OTHER = 'voice-test-other'
const BOOK = 'voice-test-book'

beforeEach(async () => {
  await db.delete(books).where(eq(books.id, BOOK))
  await db.delete(users).where(eq(users.id, USER))
  await db.delete(users).where(eq(users.id, OTHER))
  await db.insert(users).values([
    { id: USER, email: `${USER}@example.com` },
    { id: OTHER, email: `${OTHER}@example.com` },
  ])
  await db.insert(books).values({ id: BOOK, userId: USER, title: 'B', sourceFilename: 'b.epub', status: 'ready' })
  await db.insert(chapters).values({
    id: 'voice-ch', bookId: BOOK, index: 0, title: 'One', charStart: 0, charEnd: 10, matter: 'body',
  })
  await db.insert(chunks).values({
    id: 'voice-k', bookId: BOOK, chapterId: 'voice-ch', index: 0,
    rawText: 'Hello there.', wordCount: 2, charStart: 0, charEnd: 12, status: 'ready', sentenceOffsets: [],
  })
  // Generated in a voice that is NOT the provider default.
  //
  // The storage key has to be real. This fixture carried null for as long
  // as bookProgress counted rendition ROWS, where it made no difference -
  // but a row with no key means the bytes live in some browser's IndexedDB
  // and the server cannot serve them, so it no longer counts as ready. The
  // subject here is which VOICE the page asks for, and that needs a
  // rendition the server would actually hand over.
  await db.insert(audioRenditions).values({
    chunkId: 'voice-k',
    providerId: 'kokoro',
    voiceId: 'bf_emma',
    storageKey: 'voice-k/kokoro/bf_emma.mp3',
    durationMs: 1000,
  })
})

// The suite shares one database and runs files in sequence, so rows left
// behind here turn up in somebody else's counts - which is exactly what
// they did: a stray kokoro rendition made the synthesis tests read 'kokoro'
// where they had written 'mock'.
afterAll(async () => {
  await db.delete(books).where(eq(books.id, BOOK))
  await db.delete(users).where(eq(users.id, USER))
  await db.delete(users).where(eq(users.id, OTHER))
})

describe('the voice a book is read in', () => {
  it('is what progress and the manifest are asked for', async () => {
    // The reported bug: 32 recordings in the database, and the page saying
    // "0 of 1105 segments have audio" on every reload. The choice lived
    // only in the browser, so every server render asked for the provider
    // default and found nothing under that key.
    expect((await bookProgress(USER, BOOK, 'kokoro', 'af_heart')).ready).toBe(0)
    expect((await bookProgress(USER, BOOK, 'kokoro', 'bf_emma')).ready).toBe(1)

    await saveBookVoice(USER, BOOK, 'kokoro', 'bf_emma')
    const [stored] = await db.select().from(books).where(eq(books.id, BOOK))
    expect(stored.voiceId).toBe('bf_emma')
    expect(stored.ttsProviderId).toBe('kokoro')

    // Which is what the page then renders with, and it finds the audio.
    expect((await bookProgress(USER, BOOK, 'kokoro', stored.voiceId!)).ready).toBe(1)
    const manifest = await bookManifest(USER, BOOK, 'kokoro', stored.voiceId!)
    expect(manifest[0].durationMs).toBe(1000)
  })

  it('cannot be set on somebody else\'s book', async () => {
    // 404, never 403: another user's book must be indistinguishable from
    // one that does not exist.
    await expect(saveBookVoice(OTHER, BOOK, 'kokoro', 'bf_emma')).rejects.toBeInstanceOf(
      NotFoundError,
    )
    const [untouched] = await db.select().from(books).where(eq(books.id, BOOK))
    expect(untouched.voiceId).toBeNull()
  })

  it('reports a book that does not exist the same way', async () => {
    await expect(saveBookVoice(USER, 'no-such-book', 'kokoro', 'bf_emma')).rejects.toBeInstanceOf(
      NotFoundError,
    )
  })
})
