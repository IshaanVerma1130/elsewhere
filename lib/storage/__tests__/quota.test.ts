import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { inArray, eq } from 'drizzle-orm'

const TEST_DB = process.env.DATABASE_URL_TEST

describe.skipIf(!TEST_DB)('quota', () => {
  let db: typeof import('@/lib/db').db
  let schema: typeof import('@/lib/db/schema')
  let ingest: typeof import('@/lib/pipeline/ingest')
  let quota: typeof import('../quota')
  let userId: string
  let bookA: string
  let bookB: string
  // Rows this file creates, tracked so cleanup only ever touches its own
  // fixtures - this test file shares one physical Postgres database with
  // other integration-test files (see vitest.config.ts). Books, chapters,
  // chunks, audio renditions and reservations all cascade from `users` via
  // ON DELETE CASCADE (lib/db/schema.ts), so deleting the tracked user ids
  // is enough.
  let createdUserIds: string[]
  // Which chunk index each book's next putStagedRendition/putDeviceRendition
  // call should target, so the two helpers never collide on the same chunk
  // within one test.
  let nextChunkIndex: Map<string, number>
  let prevCloudLimit: string | undefined
  let prevDiskFloor: string | undefined

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB
    ;({ db } = await import('@/lib/db'))
    schema = await import('@/lib/db/schema')
    ingest = await import('@/lib/pipeline/ingest')
    quota = await import('../quota')
  })

  async function createTestUser(): Promise<string> {
    const id = crypto.randomUUID()
    await db.insert(schema.users).values({ id, email: `${id}@test.dev` })
    createdUserIds.push(id)
    return id
  }

  /**
   * A book with two chunks, one per chapter (chunkText flushes whatever is
   * left at the end of each chapter's text regardless of word count, so two
   * short chapters reliably produce two chunks rather than one). Two chunks
   * is what the flip test needs: one that has a file on the server and one
   * that does not.
   */
  async function seedBook(): Promise<string> {
    const { id: id } = await ingest.createBook(userId, {
      title: 'A Tale',
      author: null,
      sourceFilename: 'tale.epub',
    })
    await ingest.addChapters(userId, id, [
      { index: 0, title: 'One', text: 'The first chapter has just this one short sentence.' },
      { index: 1, title: 'Two', text: 'The second chapter also has just one short sentence.' },
    ])
    await ingest.finalizeBook(userId, id)
    return id
  }

  async function setDeviceHome(bookId: string) {
    await db.update(schema.books).set({ audioHome: 'device' }).where(eq(schema.books.id, bookId))
  }

  async function bookChunks(bookId: string) {
    const content = await ingest.getBookWithContent(userId, bookId)
    return [...content!.chunks].sort((a, b) => a.index - b.index)
  }

  /** Inserts a chunk-backed audio_renditions row already on the server, staged under the book's live reservation. */
  async function putStagedRendition(bookId: string, opts: { sizeBytes: number }) {
    const chunks = await bookChunks(bookId)
    const idx = nextChunkIndex.get(bookId) ?? 0
    nextChunkIndex.set(bookId, idx + 1)
    const [res] = await db
      .select()
      .from(schema.storageReservations)
      .where(eq(schema.storageReservations.bookId, bookId))
      .limit(1)
    await db.insert(schema.audioRenditions).values({
      chunkId: chunks[idx].id,
      providerId: 'mock',
      voiceId: 'test',
      storageKey: `renditions/test/${crypto.randomUUID()}.mp3`,
      sizeBytes: opts.sizeBytes,
      reservationId: res?.id ?? null,
      durationMs: 1000,
    })
  }

  /** Inserts a chunk-backed audio_renditions row with no file: storage_key null, the device-only case. */
  async function putDeviceRendition(bookId: string) {
    const chunks = await bookChunks(bookId)
    const idx = nextChunkIndex.get(bookId) ?? 0
    nextChunkIndex.set(bookId, idx + 1)
    await db.insert(schema.audioRenditions).values({
      chunkId: chunks[idx].id,
      providerId: 'mock',
      voiceId: 'test',
      storageKey: null,
      sizeBytes: null,
      reservationId: null,
      durationMs: 1000,
    })
  }

  beforeEach(async () => {
    createdUserIds = []
    nextChunkIndex = new Map()
    userId = await createTestUser()
    bookA = await seedBook()
    bookB = await seedBook()

    // Small numbers so the quota math in these tests stays legible.
    // vitest.setup.ts already gives this whole run a fresh temp
    // LOCAL_STORAGE_DIR, so the disk-floor statfs has a real directory.
    prevCloudLimit = process.env.LIMIT_CLOUD_AUDIO_BYTES
    prevDiskFloor = process.env.LIMIT_DISK_FLOOR_BYTES
    process.env.LIMIT_CLOUD_AUDIO_BYTES = '1000'
    process.env.LIMIT_DISK_FLOOR_BYTES = '1'
  })

  afterEach(async () => {
    if (prevCloudLimit === undefined) delete process.env.LIMIT_CLOUD_AUDIO_BYTES
    else process.env.LIMIT_CLOUD_AUDIO_BYTES = prevCloudLimit
    if (prevDiskFloor === undefined) delete process.env.LIMIT_DISK_FLOOR_BYTES
    else process.env.LIMIT_DISK_FLOOR_BYTES = prevDiskFloor

    if (createdUserIds.length > 0) {
      await db.delete(schema.users).where(inArray(schema.users.id, createdUserIds))
    }
  })

  // The rule the owner set: a book that does not fit is refused before one
  // byte moves, never uploaded in part and split across two places.
  it('refuses a reservation that does not fit, and records nothing', async () => {
    await setDeviceHome(bookA)
    await expect(
      quota.reserve(userId, bookA, { kind: 'move-to-cloud', bytes: 1200, deviceId: 'd1' }),
    ).rejects.toMatchObject({ name: 'QuotaError', needed: 1200, free: 1000 })
    expect(await quota.cloudUsage(userId)).toMatchObject({ reservedBytes: 0, freeBytes: 1000 })
  })

  // A book's home is chosen once; generating to the cloud must not put
  // audio on the server for a book committed to a device, where it would
  // sit outside the quota and outside what that device actually plays.
  it('refuses generate-to-cloud on a device-home book, and records nothing', async () => {
    await setDeviceHome(bookA)
    await expect(
      quota.reserve(userId, bookA, { kind: 'generate-to-cloud', bytes: 100, deviceId: 'd1' }),
    ).rejects.toMatchObject({ name: 'WrongHomeError' })
    const rows = await db
      .select()
      .from(schema.storageReservations)
      .where(eq(schema.storageReservations.bookId, bookA))
    expect(rows).toHaveLength(0)
  })

  // I4 (Part 2 ruling, carried into the final review): a move must come from
  // the book's OWN device, or any browser could stage - and, on settle,
  // delete - a device book's bytes it never actually held. Verified this
  // test fails (no throw) when the device check in reserve() is removed.
  it('refuses move-to-cloud from a device other than the book\'s own', async () => {
    await db.update(schema.books)
      .set({ audioHome: 'device', audioDeviceId: 'laptop' })
      .where(eq(schema.books.id, bookA))
    await expect(
      quota.reserve(userId, bookA, { kind: 'move-to-cloud', bytes: 100, deviceId: 'phone' }),
    ).rejects.toMatchObject({ name: 'WrongDeviceError' })
    const rows = await db
      .select()
      .from(schema.storageReservations)
      .where(eq(schema.storageReservations.bookId, bookA))
    expect(rows).toHaveLength(0)
  })

  // Without the per-user lock both requests read 1000 free and both succeed.
  // testHooks.afterUsageCheck rendezvouses the two reservations right after
  // each reads free space, so the race the lock prevents happens on every
  // run rather than depending on how the two queries happen to interleave.
  it('cannot oversubscribe with two reservations at once', async () => {
    await setDeviceHome(bookA)
    await setDeviceHome(bookB)
    let arrived = 0
    let releaseAll: () => void
    const both = new Promise<void>((resolve) => {
      releaseAll = resolve
    })
    quota.testHooks.afterUsageCheck = async () => {
      arrived += 1
      if (arrived >= 2) releaseAll()
      // If only one call ever reaches this point (the lock serialised them,
      // so the second didn't arrive until the first had already committed
      // and moved on), don't hang forever - proceed after a short wait.
      await Promise.race([both, new Promise((resolve) => setTimeout(resolve, 500))])
    }

    try {
      const results = await Promise.allSettled([
        quota.reserve(userId, bookA, { kind: 'move-to-cloud', bytes: 700, deviceId: 'd1' }),
        quota.reserve(userId, bookB, { kind: 'move-to-cloud', bytes: 700, deviceId: 'd1' }),
      ])
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    } finally {
      quota.testHooks.afterUsageCheck = async () => {}
    }
  })

  // Reserved bytes become stored bytes, and an over-estimate is released.
  it('settles a generate reservation into stored bytes', async () => {
    await quota.reserve(userId, bookA, { kind: 'generate-to-cloud', bytes: 600, deviceId: 'd1' })
    await putStagedRendition(bookA, { sizeBytes: 450 })
    await quota.settleReservation(userId, bookA, 'd1')
    expect(await quota.cloudUsage(userId)).toMatchObject({
      storedBytes: 450,
      reservedBytes: 0,
      freeBytes: 550,
    })
  })

  // A (residual review): a runEnded signal (or any other settle call) from
  // a DIFFERENT device must never be able to flip another device's live
  // reservation - it must be refused, and the reservation (and whatever it
  // was staging) must survive untouched. Verified this test fails (the
  // book flips to cloud-home) when the deviceId check in
  // settleReservationTx is removed.
  it('refuses to settle a reservation held by a different device, and leaves it in place', async () => {
    await setDeviceHome(bookA)
    await quota.reserve(userId, bookA, { kind: 'move-to-cloud', bytes: 600, deviceId: 'd1' })
    await putStagedRendition(bookA, { sizeBytes: 300 })
    await expect(quota.settleReservation(userId, bookA, 'd2')).rejects.toMatchObject({
      name: 'WrongDeviceError',
    })
    const [book] = await db.select().from(schema.books).where(eq(schema.books.id, bookA))
    expect(book.audioHome).toBe('device')
    expect(await quota.cloudUsage(userId)).toMatchObject({ reservedBytes: 600 })
  })

  // A reader can press Cancel on the very last chunk's upload just as the
  // queue's own settle call is in flight; the cancel commits first (the
  // book stays device-home, the reservation is gone), and the settle that
  // lands after must not read that as a success it can retry into a
  // 204 - a browser that treats a 204 as "the move landed" would delete
  // its only copy of audio that was never actually moved anywhere.
  it('rejects settling a reservation that was already cancelled', async () => {
    await setDeviceHome(bookA)
    await quota.reserve(userId, bookA, { kind: 'move-to-cloud', bytes: 600, deviceId: 'd1' })
    await quota.cancelReservation(userId, bookA)
    await expect(quota.settleReservation(userId, bookA, 'd1')).rejects.toMatchObject({
      name: 'NoReservationError',
    })
    const [book] = await db.select().from(schema.books).where(eq(schema.books.id, bookA))
    expect(book.audioHome).toBe('device')
  })

  // The flip is the only way a book changes home, and it must not happen
  // while any chunk is still only on the device.
  it('refuses to flip a move while a rendition has no file', async () => {
    await setDeviceHome(bookA)
    await quota.reserve(userId, bookA, { kind: 'move-to-cloud', bytes: 600, deviceId: 'd1' })
    await putStagedRendition(bookA, { sizeBytes: 300 })
    await putDeviceRendition(bookA)
    await expect(quota.settleReservation(userId, bookA, 'd1')).rejects.toMatchObject({
      name: 'IncompleteError',
    })
    const [book] = await db.select().from(schema.books).where(eq(schema.books.id, bookA))
    expect(book.audioHome).toBe('device')
  })
})
