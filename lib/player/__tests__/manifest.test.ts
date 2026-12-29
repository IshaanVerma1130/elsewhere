import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { db } from '@/lib/db'
import { books, chapters, chunks, audioRenditions, users } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'
import { bookManifest } from '../manifest'
import { NotFoundError } from '@/lib/pipeline/ingest'

const USER = 'manifest-user'
const OTHER = 'manifest-other'
const BOOK = 'manifest-book'
const CHAP = 'manifest-chap'

beforeAll(async () => {
  await db.insert(users).values([
    { id: USER, email: 'manifest-user@test.local' },
    { id: OTHER, email: 'manifest-other@test.local' },
  ])
  await db.insert(books).values({
    id: BOOK,
    userId: USER,
    title: 'M',
    sourceFilename: 'manifest.epub',
    status: 'ready',
    // A device book's rendition rows never carry a server storage key
    // regardless of home (see storeRendition), so this fixture must be a
    // cloud book for the "carries the storage key" tests below to mean
    // anything - a device book being moved to the cloud has files staged
    // under its reservation that are deliberately hidden from the manifest
    // until the flip (lib/player/manifest.ts).
    audioHome: 'cloud',
  })
  await db.insert(chapters).values({
    id: CHAP,
    bookId: BOOK,
    index: 0,
    title: 'One',
    charStart: 0,
    charEnd: 31,
  })
  await db.insert(chunks).values([
    { id: 'ck0', bookId: BOOK, chapterId: CHAP, index: 0, rawText: 'Alpha beta.',
      normalizedText: 'Alpha beta beta beta.',
      wordCount: 2, charStart: 0, charEnd: 11,
      sentenceOffsets: [{ start: 0, end: 11 }], status: 'ready' },
    { id: 'ck1', bookId: BOOK, chapterId: CHAP, index: 1, rawText: 'Gamma delta epsilon.',
      wordCount: 3, charStart: 11, charEnd: 31,
      sentenceOffsets: [{ start: 0, end: 20 }], status: 'pending' },
  ])
  await db.insert(audioRenditions).values({
    id: 'r0', chunkId: 'ck0', providerId: 'kokoro', voiceId: 'af_heart',
    storageKey: 'renditions/kokoro/af_heart-abc/r0.mp3', durationMs: 26184,
  })
})

afterAll(async () => {
  await db.delete(books).where(eq(books.id, BOOK))
  await db.delete(users).where(eq(users.id, USER))
  await db.delete(users).where(eq(users.id, OTHER))
})

describe('bookManifest', () => {
  it('returns one entry per chunk in index order', async () => {
    const m = await bookManifest(USER, BOOK, 'kokoro', 'af_heart')
    expect(m.map((e) => e.chunkIndex)).toEqual([0, 1])
  })

  it('carries the storage key and duration for a generated chunk', async () => {
    const [first] = await bookManifest(USER, BOOK, 'kokoro', 'af_heart')
    expect(first.storageKey).toBe('renditions/kokoro/af_heart-abc/r0.mp3')
    expect(first.durationMs).toBe(26184)
  })

  it('reports a chunk with no rendition as not generated rather than omitting it', async () => {
    // The scrubber must still show ungenerated regions, so they cannot be
    // filtered out - only marked.
    const m = await bookManifest(USER, BOOK, 'kokoro', 'af_heart')
    expect(m[1].storageKey).toBeNull()
    expect(m[1].durationMs).toBeNull()
  })

  it('carries sentence offsets and text length for highlighting', async () => {
    const [first] = await bookManifest(USER, BOOK, 'kokoro', 'af_heart')
    expect(first.sentenceOffsets).toEqual([{ start: 0, end: 11 }])
    // ck0 has normalizedText set, and it is a different length than
    // rawText - this pins textLength to the NORMALIZED length, not the
    // raw length.
    expect('Alpha beta beta beta.'.length).not.toBe('Alpha beta.'.length)
    expect(first.textLength).toBe('Alpha beta beta beta.'.length)
  })

  it('falls back to raw text length when no normalized text exists', async () => {
    const m = await bookManifest(USER, BOOK, 'kokoro', 'af_heart')
    // ck1 has no normalizedText, so textLength must fall back to rawText.
    expect(m[1].textLength).toBe('Gamma delta epsilon.'.length)
  })

  it('carries the opening words from raw text, never normalized text, for the transfer roll', async () => {
    const m = await bookManifest(USER, BOOK, 'kokoro', 'af_heart')
    // ck0's rawText is 'Alpha beta.' (two words) - normalizedText ('Alpha
    // beta beta beta.') must never leak into what the reader sees rolling
    // past in the transfer panel.
    expect(m[0].opening).toBe('Alpha beta.…')
    // ck1 has three words - under the six-word cap, still ellipsised.
    expect(m[1].opening).toBe('Gamma delta epsilon.…')
  })

  it('does not match a rendition belonging to a different voice', async () => {
    const m = await bookManifest(USER, BOOK, 'kokoro', 'bm_george')
    expect(m.every((e) => e.storageKey === null)).toBe(true)
  })

  it("treats another user's book as nonexistent", async () => {
    await expect(bookManifest(OTHER, BOOK, 'kokoro', 'af_heart')).rejects.toThrow(
      NotFoundError,
    )
  })

  // A book moving to the cloud stages files on the server under its
  // reservation before the flip - the rendition row already has a storage
  // key while the book itself is still device-home. Serving that key to
  // every device (not just the one doing the move) would tell a book that
  // cannot play anywhere else yet that it is playable everywhere.
  it('hides a staged storage key until the book\'s home actually becomes the cloud', async () => {
    await db.insert(books).values({
      id: 'manifest-moving-book',
      userId: USER,
      title: 'Moving',
      sourceFilename: 'moving.epub',
      status: 'ready',
      audioHome: 'device',
      audioDeviceId: 'laptop',
    })
    await db.insert(chapters).values({
      id: 'manifest-moving-chap',
      bookId: 'manifest-moving-book',
      index: 0,
      title: 'One',
      charStart: 0,
      charEnd: 11,
    })
    await db.insert(chunks).values({
      id: 'manifest-moving-chunk',
      bookId: 'manifest-moving-book',
      chapterId: 'manifest-moving-chap',
      index: 0,
      rawText: 'Alpha beta.',
      wordCount: 2,
      charStart: 0,
      charEnd: 11,
      sentenceOffsets: [{ start: 0, end: 11 }],
      status: 'ready',
    })
    await db.insert(audioRenditions).values({
      id: 'manifest-moving-rendition',
      chunkId: 'manifest-moving-chunk',
      providerId: 'kokoro',
      voiceId: 'af_heart',
      storageKey: 'renditions/kokoro/af_heart-abc/staged.mp3',
      durationMs: 1000,
    })

    const m = await bookManifest(USER, 'manifest-moving-book', 'kokoro', 'af_heart')
    expect(m[0].storageKey).toBeNull()

    await db.delete(books).where(eq(books.id, 'manifest-moving-book'))
  })
})
