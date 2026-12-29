import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { eq, inArray } from 'drizzle-orm'

const TEST_DB = process.env.DATABASE_URL_TEST

// setDeviceHome's `reset` branch is the one place this function deletes
// rows - a mock of it would only prove the caller passes reset through, not
// that a live reservation is actually protected from it, or that a reset
// only ever touches the book it was asked to reset.
describe.skipIf(!TEST_DB)('setDeviceHome', () => {
  let db: typeof import('@/lib/db').db
  let schema: typeof import('@/lib/db/schema')
  let ingest: typeof import('@/lib/pipeline/ingest')
  let quota: typeof import('../quota')
  let home: typeof import('../home')
  let errors: typeof import('../errors')
  let userId: string
  // Rows this file creates, tracked so cleanup only ever touches its own
  // fixtures - this test file shares one physical Postgres database with
  // other integration-test files (see vitest.config.ts).
  let createdUserIds: string[]

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB
    ;({ db } = await import('@/lib/db'))
    schema = await import('@/lib/db/schema')
    ingest = await import('@/lib/pipeline/ingest')
    quota = await import('../quota')
    home = await import('../home')
    errors = await import('../errors')
  })

  async function createTestUser(): Promise<string> {
    const id = crypto.randomUUID()
    await db.insert(schema.users).values({ id, email: `${id}@test.dev` })
    createdUserIds.push(id)
    return id
  }

  /** A device-home book with one chunk and one rendition row already on it. */
  async function seedDeviceBook(deviceId: string): Promise<{ bookId: string; chunkId: string }> {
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
      .set({ audioHome: 'device', audioDeviceId: deviceId, audioDeviceLabel: 'Old device' })
      .where(eq(schema.books.id, bookId))
    await db.insert(schema.audioRenditions).values({
      chunkId,
      providerId: 'kokoro',
      voiceId: 'af_heart',
      storageKey: null,
      durationMs: 1000,
    })
    return { bookId, chunkId }
  }

  async function renditionCount(chunkId: string): Promise<number> {
    const rows = await db
      .select()
      .from(schema.audioRenditions)
      .where(eq(schema.audioRenditions.chunkId, chunkId))
    return rows.length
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

  // The one place setDeviceHome deletes rows: a reset while a move (or a
  // generate run) is staging bytes for this exact book must not blow those
  // rows away out from under the reservation tracking them.
  it('refuses a reset while a reservation is live, and deletes nothing', async () => {
    const { bookId, chunkId } = await seedDeviceBook('laptop')
    await quota.reserve(userId, bookId, { kind: 'move-to-cloud', bytes: 1000, deviceId: 'laptop' })

    await expect(
      home.setDeviceHome(userId, bookId, { id: 'phone', label: 'Phone' }, { reset: true }),
    ).rejects.toThrow(errors.ReservationBusyError)

    expect(await renditionCount(chunkId)).toBe(1)
    const [book] = await db.select().from(schema.books).where(eq(schema.books.id, bookId))
    // Refused before the claim too - a rejected reset must not hand the
    // book to the device that asked for it.
    expect(book.audioDeviceId).toBe('laptop')
  })

  // Part 4 I2, item 3: a live reservation belonging to a DIFFERENT device
  // refuses the ordinary (non-reset) claim too, not just a reset - defence
  // in depth alongside reserve()'s own claim of audioDeviceId (I2, item 2).
  // The reservation is inserted directly here, bypassing reserve(), so this
  // proves setDeviceHome's OWN check rather than depending on the claim
  // that normally keeps audioDeviceId in sync with it. Verified this test
  // fails (no throw, the book claimed by 'phone') when the reservation
  // check is removed from setDeviceHome's non-reset branch.
  it('refuses a non-reset claim while a reservation from another device is live', async () => {
    const { id: bookId } = await ingest.createBook(userId, {
      title: 'A Tale',
      author: null,
      sourceFilename: 'tale.epub',
    })
    await ingest.addChapters(userId, bookId, [
      { index: 0, title: 'One', text: 'The first chapter has just one short sentence.' },
    ])
    await ingest.finalizeBook(userId, bookId)
    await db.update(schema.books).set({ audioHome: 'device' }).where(eq(schema.books.id, bookId))
    await db.insert(schema.storageReservations).values({
      userId,
      bookId,
      kind: 'move-to-cloud',
      bytes: 100,
      deviceId: 'laptop',
      expiresAt: new Date(Date.now() + 60_000),
    })

    await expect(
      home.setDeviceHome(userId, bookId, { id: 'phone', label: 'Phone' }, { reset: false }),
    ).rejects.toThrow(errors.ReservationBusyError)

    const [book] = await db.select().from(schema.books).where(eq(schema.books.id, bookId))
    // Refused before the claim: the book must not end up half-claimed by
    // the device the reservation belongs to, nor by the one that asked.
    expect(book.audioDeviceId).toBeNull()
  })

  // P5-1 (Part 5 controller ruling): the check just above only catches a
  // reservation held by a DIFFERENT device - this device's OWN live
  // move-to-cloud reservation matches the claim's deviceId and would
  // otherwise sail through unchanged, letting a generate run start writing
  // new local passages while that same move's own verified-list check
  // (moveToDevice's I1) is reading exactly what this device holds. Reserved
  // through quota.reserve(), not inserted directly, so this proves the real
  // path a run would hit. Verified this test fails (no throw, the book
  // still reads audioDeviceId 'laptop' with no error) when the
  // `live.kind === 'move-to-cloud'` check is removed from setDeviceHome.
  it('refuses this device\'s own ordinary claim while its own move-to-cloud reservation is live', async () => {
    const { bookId } = await seedDeviceBook('laptop')
    await quota.reserve(userId, bookId, { kind: 'move-to-cloud', bytes: 1000, deviceId: 'laptop' })

    await expect(
      home.setDeviceHome(userId, bookId, { id: 'laptop', label: 'Laptop' }, { reset: false }),
    ).rejects.toThrow(errors.MovingError)

    const [book] = await db.select().from(schema.books).where(eq(schema.books.id, bookId))
    expect(book.audioDeviceId).toBe('laptop')
  })

  // Part 5 final review, C1: restoring a backup onto a browser whose site
  // data was cleared (so it reads as 'elsewhere') used to claim the home
  // with reset: true - which deleted every rendition row the restore had
  // just matched its slices against. The restored passages lost their
  // server durationMs (timeline drift, invariant 6) and the backup could
  // never match again. A takeover must claim the home and keep every row.
  // Verified this test fails (0 rows left) when the takeover branch is
  // made to delete rows the way reset does.
  it('a takeover claims a book homed on another device and keeps every rendition row', async () => {
    const { bookId, chunkId } = await seedDeviceBook('laptop')

    await home.setDeviceHome(userId, bookId, { id: 'phone', label: 'Phone' }, { reset: false, takeover: true })

    const rows = await db
      .select()
      .from(schema.audioRenditions)
      .where(eq(schema.audioRenditions.chunkId, chunkId))
    expect(rows.map((r) => r.durationMs)).toEqual([1000])
    const [book] = await db.select().from(schema.books).where(eq(schema.books.id, bookId))
    expect(book.audioDeviceId).toBe('phone')
  })

  it("a successful reset removes only this book's rendition rows", async () => {
    const { bookId: bookA, chunkId: chunkA } = await seedDeviceBook('laptop')
    const { chunkId: chunkB } = await seedDeviceBook('laptop')

    await home.setDeviceHome(userId, bookA, { id: 'phone', label: 'Phone' }, { reset: true })

    expect(await renditionCount(chunkA)).toBe(0)
    // A second, unrelated device book's rows are untouched by resetting the
    // first - the delete is scoped by bookId, not by device or by user.
    expect(await renditionCount(chunkB)).toBe(1)
    const [book] = await db.select().from(schema.books).where(eq(schema.books.id, bookA))
    expect(book.audioDeviceId).toBe('phone')
  })
})

// moveHomeToDevice is the flip off the cloud, and deleteUnreferenced is the
// file cleanup that follows it - both real writes against Postgres and the
// local file adapter, not mocks, because what's under test is exactly the
// thing a mock would assume away: that the flip actually clears every key,
// and that cleanup actually checks the database before touching a file.
describe.skipIf(!TEST_DB)('moveHomeToDevice and deleteUnreferenced', () => {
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

  /**
   * A cloud-home book with `n` renditions, each with a storage key and a
   * real file written under it - moveHomeToDevice's caller (the home route)
   * deletes through deleteUnreferenced afterwards, and a test that never
   * puts a real file there would not notice deleteUnreferenced deleting (or
   * failing to delete) the wrong thing.
   */
  async function makeCloudBook(n: number): Promise<{ bookId: string; chunkIds: string[]; keys: string[] }> {
    const { id: bookId } = await ingest.createBook(userId, {
      title: 'A Tale',
      author: null,
      sourceFilename: 'tale.epub',
    })
    await ingest.addChapters(
      userId,
      bookId,
      Array.from({ length: n }, (_, i) => ({
        index: i,
        title: `Chapter ${i}`,
        text: `Chapter ${i} has just one short sentence of its own.`,
      })),
    )
    await ingest.finalizeBook(userId, bookId)
    const content = await ingest.getBookWithContent(userId, bookId)
    const chunkIds = [...content!.chunks].sort((a, b) => a.index - b.index).map((c) => c.id)
    await db.update(schema.books).set({ audioHome: 'cloud' }).where(eq(schema.books.id, bookId))
    const storage = adapters.getFileStorage()
    const keys: string[] = []
    for (const chunkId of chunkIds) {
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
      keys.push(key)
    }
    return { bookId, chunkIds, keys }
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

  // The brief's own test (task-11-brief.md step 1): after the move the
  // server must hold nothing for this book - no file the quota still
  // counts, no key a second device would try to play.
  it('moves a cloud book to one device and releases every file', async () => {
    const { bookId, chunkIds } = await makeCloudBook(3)
    const verified = chunkIds.map((chunkId) => ({ chunkId, providerId: 'mock', voiceId: 'test' }))
    const keys = await home.moveHomeToDevice(userId, bookId, { id: 'laptop', label: 'Chrome on macOS' }, verified)
    expect(keys).toHaveLength(3)
    const rows = await home.listRenditions(userId, bookId)
    expect(rows.every((r) => r.storageKey === null && r.sizeBytes === null)).toBe(true)
    expect(await quota.cloudUsage(userId)).toMatchObject({ storedBytes: 0 })
  })

  // R11a: a live reservation - here a generate run someone started on this
  // same cloud book - is still staging bytes against its renditions. Moving
  // the book to a device out from under it would clear rows the reservation
  // is tracking. Verified this test fails (no throw, home flips to
  // 'device') when the reservation check in moveHomeToDevice is removed.
  it('refuses to move while a reservation exists for the book, and changes nothing', async () => {
    const { bookId } = await makeCloudBook(2)
    await quota.reserve(userId, bookId, { kind: 'generate-to-cloud', bytes: 100, deviceId: 'laptop' })

    await expect(
      home.moveHomeToDevice(userId, bookId, { id: 'laptop', label: 'Chrome on macOS' }, []),
    ).rejects.toThrow(errors.ReservationBusyError)

    const [book] = await db.select().from(schema.books).where(eq(schema.books.id, bookId))
    expect(book.audioHome).toBe('cloud')
    const rows = await home.listRenditions(userId, bookId)
    expect(rows.every((r) => r.storageKey !== null)).toBe(true)
  })

  // Part 4 I1: the client verifies what it holds right before this call, but
  // the server re-checks it rather than trusting the client's word for
  // completeness - a `verified` list missing even one row (here the second
  // of two) must refuse the whole flip and leave every file and key
  // exactly where they were. Verified this test fails (moveHomeToDevice
  // does not throw, and the book's rows are cleared) when the verified-set
  // check is removed from moveHomeToDevice.
  it('refuses to move when the verified list is missing a rendition, and clears nothing', async () => {
    const { bookId, chunkIds, keys } = await makeCloudBook(2)
    const incompleteVerified = [{ chunkId: chunkIds[0], providerId: 'mock', voiceId: 'test' }]

    await expect(
      home.moveHomeToDevice(userId, bookId, { id: 'laptop', label: 'Chrome on macOS' }, incompleteVerified),
    ).rejects.toThrow(home.MoveIncompleteError)

    const rows = await home.listRenditions(userId, bookId)
    expect(rows.every((r) => r.storageKey !== null)).toBe(true)
    const [book] = await db.select().from(schema.books).where(eq(schema.books.id, bookId))
    expect(book.audioHome).toBe('cloud')
    const storage = adapters.getFileStorage()
    for (const key of keys) {
      await expect(storage.exists(key)).resolves.toBe(true)
    }
  })

  // R11b: deleteUnreferenced re-checks before it deletes - a key one row
  // still points at must survive even when it is passed in the list of keys
  // to clean up, and a key nothing points at must actually be removed (not
  // just "not kept" - the fix-round-1 gap this closes: the old version of
  // this test only asserted the referenced key survived, so a
  // deleteUnreferenced that deleted nothing at all would still have passed
  // it). Verified this test fails two ways: (1) the file for the referenced
  // key is gone when the re-check query in deleteUnreferenced is removed,
  // and (2) the file for the unreferenced key survives when the delete call
  // itself is removed (confirming the earlier mutation-check result still
  // holds now that the test covers deletion, not just survival).
  it('deleteUnreferenced keeps a referenced file and removes an unreferenced one', async () => {
    const { keys } = await makeCloudBook(1)
    const [referencedKey] = keys
    const storage = adapters.getFileStorage()
    const orphanKey = `renditions/test/${crypto.randomUUID()}.mp3`
    await storage.put(orphanKey, new TextEncoder().encode('orphan bytes'), 'audio/mpeg')

    await home.deleteUnreferenced(userId, [referencedKey, orphanKey])

    await expect(storage.exists(referencedKey)).resolves.toBe(true)
    await expect(storage.exists(orphanKey)).resolves.toBe(false)
  })
})
