import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { eq, inArray } from 'drizzle-orm'

const TEST_DB = process.env.DATABASE_URL_TEST

// Task 16D: one test carries both halves of deleteBookAudio's contract - the
// busy refusal (a live reservation must stop it cold, rows and home
// untouched) and the actual clear (once nothing is live, every rendition
// row is gone, audio_home is null, and the file itself is unlinked). Real
// Postgres and the real file adapter, not mocks: a mock of either check
// would only prove the caller reads the right field, not that a live
// reservation actually protects the rows, or that the file is actually gone
// afterwards.
describe.skipIf(!TEST_DB)('deleteBookAudio', () => {
  let db: typeof import('@/lib/db').db
  let schema: typeof import('@/lib/db/schema')
  let ingest: typeof import('@/lib/pipeline/ingest')
  let quota: typeof import('../quota')
  let home: typeof import('../home')
  let errors: typeof import('../errors')
  let adapters: typeof import('@/lib/adapters')
  let userId: string
  let createdUserIds: string[]

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB
    ;({ db } = await import('@/lib/db'))
    schema = await import('@/lib/db/schema')
    ingest = await import('@/lib/pipeline/ingest')
    quota = await import('../quota')
    home = await import('../home')
    errors = await import('../errors')
    adapters = await import('@/lib/adapters')
  })

  async function createTestUser(): Promise<string> {
    const id = crypto.randomUUID()
    await db.insert(schema.users).values({ id, email: `${id}@test.dev` })
    createdUserIds.push(id)
    return id
  }

  /** A cloud-home book with one rendition, a real stored file behind its key. */
  async function makeCloudBook(): Promise<{ bookId: string; chunkId: string; key: string }> {
    const { id: bookId } = await ingest.createBook(userId, {
      title: 'A Tale',
      author: null,
      sourceFilename: 'tale.epub',
    })
    await ingest.addChapters(userId, bookId, [
      { index: 0, title: 'One', text: 'The first chapter has just one short sentence.' },
    ])
    await ingest.finalizeBook(userId, bookId)
    const content = await ingest.getBookWithContent(userId, bookId)
    const chunkId = content!.chunks[0].id
    await db
      .update(schema.books)
      .set({ audioHome: 'cloud', audioDeviceId: null, audioDeviceLabel: null })
      .where(eq(schema.books.id, bookId))
    const storage = adapters.getFileStorage()
    const key = `renditions/test/${crypto.randomUUID()}.mp3`
    await storage.put(key, new TextEncoder().encode('audio bytes'), 'audio/mpeg')
    await db.insert(schema.audioRenditions).values({
      chunkId,
      providerId: 'mock',
      voiceId: 'test',
      storageKey: key,
      sizeBytes: 1000,
      durationMs: 1000,
    })
    return { bookId, chunkId, key }
  }

  beforeEach(async () => {
    createdUserIds = []
    userId = await createTestUser()
  })

  afterEach(async () => {
    if (createdUserIds.length > 0) {
      await db.delete(schema.users).where(inArray(schema.users.id, createdUserIds))
    }
  })

  it('refuses while a reservation is live, then deletes rows, nulls home, and unlinks the file', async () => {
    const { bookId, chunkId, key } = await makeCloudBook()

    // Part 5 final review, I1: Settings' list is read once, so a book that
    // has since moved to a device can still be asked to delete. Its rows
    // describe audio whose only copy is in a browser - refused, untouched.
    await db.update(schema.books).set({ audioHome: 'device', audioDeviceId: 'phone' })
      .where(eq(schema.books.id, bookId))
    await expect(home.deleteBookAudio(userId, bookId)).rejects.toThrow(home.NotCloudError)
    expect(await db.select().from(schema.audioRenditions).where(eq(schema.audioRenditions.chunkId, chunkId)))
      .toHaveLength(1)
    await db.update(schema.books).set({ audioHome: 'cloud', audioDeviceId: null })
      .where(eq(schema.books.id, bookId))

    await quota.reserve(userId, bookId, { kind: 'generate-to-cloud', bytes: 100, deviceId: 'laptop' })

    // Busy: refused, and nothing about the book or its rendition changes.
    // Verified this half fails (no throw, the row and home already gone)
    // when the reservation check is removed from deleteBookAudio.
    await expect(home.deleteBookAudio(userId, bookId)).rejects.toThrow(errors.ReservationBusyError)
    const [stillBook] = await db.select().from(schema.books).where(eq(schema.books.id, bookId))
    expect(stillBook.audioHome).toBe('cloud')
    const stillRows = await db.select().from(schema.audioRenditions).where(eq(schema.audioRenditions.chunkId, chunkId))
    expect(stillRows).toHaveLength(1)

    // Once the reservation is gone, the same call actually clears the book.
    // Verified this half fails (the row, or the file, survives) when either
    // the delete or the home-null write is removed from deleteBookAudio.
    await quota.cancelReservation(userId, bookId)
    const keys = await home.deleteBookAudio(userId, bookId)
    expect(keys).toEqual([key])
    const [clearedBook] = await db.select().from(schema.books).where(eq(schema.books.id, bookId))
    expect(clearedBook.audioHome).toBeNull()
    expect(clearedBook.audioDeviceId).toBeNull()
    const clearedRows = await db.select().from(schema.audioRenditions).where(eq(schema.audioRenditions.chunkId, chunkId))
    expect(clearedRows).toHaveLength(0)

    await home.deleteUnreferenced(userId, keys)
    const storage = adapters.getFileStorage()
    await expect(storage.exists(key)).resolves.toBe(false)
  })
})
