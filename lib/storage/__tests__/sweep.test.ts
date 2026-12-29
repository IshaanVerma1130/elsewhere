import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { eq, inArray, sql } from 'drizzle-orm'
import { utimes } from 'node:fs/promises'
import path from 'node:path'
import { encodeMp3 } from '@/lib/audio/mp3'
import { lockUserStorage } from '../lock'

const TEST_DB = process.env.DATABASE_URL_TEST

// sweep() walks the whole shared LOCAL_STORAGE_DIR and every audio_renditions
// / book_images row in the database (it has no per-user scope - that is the
// point of a nightly sweep), which this file shares with every other
// integration-test file in the same run (vitest.config.ts: fileParallelism
// is off). So every assertion below checks a specific key or row this file
// created, never the returned summary counts - another file's leftover
// fixtures sharing the same run would make an exact count flaky without
// making the behaviour under test wrong.
describe.skipIf(!TEST_DB)('sweep', () => {
  let db: typeof import('@/lib/db').db
  let schema: typeof import('@/lib/db/schema')
  let ingest: typeof import('@/lib/pipeline/ingest')
  let quota: typeof import('../quota')
  let adapters: typeof import('@/lib/adapters')
  let sweepMod: typeof import('../sweep')
  let userId: string
  // Rows this file creates, tracked so cleanup only ever touches its own
  // fixtures - see the same pattern in quota.test.ts and home.test.ts.
  let createdUserIds: string[]

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB
    ;({ db } = await import('@/lib/db'))
    schema = await import('@/lib/db/schema')
    ingest = await import('@/lib/pipeline/ingest')
    quota = await import('../quota')
    adapters = await import('@/lib/adapters')
    sweepMod = await import('../sweep')
  })

  async function createTestUser(): Promise<string> {
    const id = crypto.randomUUID()
    await db.insert(schema.users).values({ id, email: `${id}@test.dev` })
    createdUserIds.push(id)
    return id
  }

  /** A device-home book with one chunk, claimed by 'laptop'. */
  async function seedDeviceBook(): Promise<{ bookId: string; chunkId: string }> {
    const { id: bookId } = await ingest.createBook(userId, {
      title: 'A Tale',
      author: null,
      sourceFilename: 'tale.epub',
    })
    await ingest.addChapters(userId, bookId, [
      { index: 0, title: 'One', text: 'The first chapter has just one short sentence.' },
    ])
    await ingest.finalizeBook(userId, bookId)
    await db
      .update(schema.books)
      .set({ audioHome: 'device', audioDeviceId: 'laptop' })
      .where(eq(schema.books.id, bookId))
    const content = await ingest.getBookWithContent(userId, bookId)
    return { bookId, chunkId: content!.chunks[0].id }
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

  // The brief's own test (task-13-brief.md step 1): an abandoned move must
  // give its space back and leave the book exactly as it was - a device
  // book, with nothing of it left on the server.
  it('releases an expired move and deletes what it staged', async () => {
    const { bookId, chunkId } = await seedDeviceBook()
    await quota.reserve(userId, bookId, { kind: 'move-to-cloud', bytes: 600, deviceId: 'laptop' })
    const [res] = await db
      .select()
      .from(schema.storageReservations)
      .where(eq(schema.storageReservations.bookId, bookId))
      .limit(1)

    const storage = adapters.getFileStorage()
    const key = `renditions/test/${crypto.randomUUID()}.mp3`
    await storage.put(key, new TextEncoder().encode('staged bytes'), 'audio/mpeg')
    await db.insert(schema.audioRenditions).values({
      chunkId,
      providerId: 'mock',
      voiceId: 'test',
      storageKey: key,
      sizeBytes: 300,
      reservationId: res.id,
      durationMs: 1000,
    })
    // Abandoned: nobody ever settled it, and its TTL has passed.
    await db
      .update(schema.storageReservations)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(schema.storageReservations.id, res.id))

    await sweepMod.sweep()

    expect(await quota.cloudUsage(userId)).toMatchObject({ reservedBytes: 0, storedBytes: 0 })
    await expect(storage.exists(key)).resolves.toBe(false)
    const [book] = await db.select().from(schema.books).where(eq(schema.books.id, bookId))
    expect(book.audioHome).toBe('device')
  })

  // R13a: an upload can extend a reservation's expiry (storeRendition bumps
  // it on every write) between the sweep's own SELECT and the moment
  // cancelReservation actually re-checks it under the lock. A reservation
  // that is no longer expired by then must survive untouched - sweeping it
  // out from under an in-flight upload would delete files a device is
  // still writing. Verified this test fails (reservedBytes drops to 0) when
  // cancelReservation's expiredBefore re-check is removed.
  it('leaves a reservation alone if it was extended before the sweep reaches it', async () => {
    const { bookId } = await seedDeviceBook()
    await quota.reserve(userId, bookId, { kind: 'move-to-cloud', bytes: 600, deviceId: 'laptop' })
    const [res] = await db
      .select()
      .from(schema.storageReservations)
      .where(eq(schema.storageReservations.bookId, bookId))
      .limit(1)
    // Looks expired as of a moment in the past...
    const staleAsOf = new Date(Date.now() - 1000)
    // ...but an upload has since extended it (RESERVATION_TTL_MS puts this
    // comfortably in the future), the same write storeRendition makes.
    await db
      .update(schema.storageReservations)
      .set({ expiresAt: new Date(Date.now() + 60 * 60 * 1000) })
      .where(eq(schema.storageReservations.id, res.id))

    const kept = await quota.cancelReservation(userId, bookId, { expiredBefore: staleAsOf })

    expect(kept).toBeNull()
    expect(await quota.cloudUsage(userId)).toMatchObject({ reservedBytes: 600 })
  })

  // R13b: a file is written before its row (LocalAudioStorage.put,
  // storeRendition) - an unreferenced file can be mid-write for a moment,
  // and the sweep must not treat that as an orphan. Only a file old enough
  // to be a genuine orphan goes. Verified this test fails two ways: (1) the
  // fresh file is deleted too when the age guard is removed, and (2) the
  // old file survives when the deletion itself is removed.
  it('keeps an orphan file younger than 10 minutes, and removes an older one', async () => {
    const storage = adapters.getFileStorage()
    const freshKey = `renditions/test/${crypto.randomUUID()}.mp3`
    const oldKey = `renditions/test/${crypto.randomUUID()}.mp3`
    await storage.put(freshKey, new TextEncoder().encode('fresh'), 'audio/mpeg')
    await storage.put(oldKey, new TextEncoder().encode('old'), 'audio/mpeg')
    const oldPath = path.join(path.resolve(process.env.LOCAL_STORAGE_DIR!), oldKey)
    const old = new Date(Date.now() - 20 * 60 * 1000)
    await utimes(oldPath, old, old)

    await sweepMod.sweep()

    await expect(storage.exists(freshKey)).resolves.toBe(true)
    await expect(storage.exists(oldKey)).resolves.toBe(false)
  })

  // R13c: a rendition whose file's real size does not match what the row
  // claims can never be trusted for playback (a truncated write, a disk
  // that silently corrupted it) - clear the row back to "not on the
  // server" so the upload queue repopulates it, the same as a missing
  // file. Verified this test fails (the row keeps its key) when the size
  // comparison in sweep's rendition pass is removed.
  it("clears a rendition row's key when its file's size does not match", async () => {
    const { chunkId } = await seedDeviceBook()
    const storage = adapters.getFileStorage()
    const key = `renditions/test/${crypto.randomUUID()}.mp3`
    await storage.put(key, new TextEncoder().encode('twelve bytes'), 'audio/mpeg')
    await db.insert(schema.audioRenditions).values({
      chunkId,
      providerId: 'mock',
      voiceId: 'test',
      storageKey: key,
      sizeBytes: 999, // does not match the 12 real bytes on disk
      reservationId: null,
      durationMs: 1000,
    })

    await sweepMod.sweep()

    const [row] = await db
      .select()
      .from(schema.audioRenditions)
      .where(eq(schema.audioRenditions.chunkId, chunkId))
    expect(row.storageKey).toBeNull()
    expect(row.sizeBytes).toBeNull()
  })
})

// R13e (deferred from Part 2): every writer of a user's storage state must
// take lockUserStorage before touching the database, so no two can ever
// read a usage, a reservation or a book's home that is about to change
// under them. Driven against real Postgres and the real lock, not a mock
// of it - a mock would only prove each writer CALLS lockUserStorage, not
// that Postgres actually serialises them behind the one it takes.
//
// Run one writer at a time rather than all seven blocked at once: the
// local Postgres pool here is `max: 5` (lib/db/index.ts) - a lock holder,
// a poller query and one blocked writer fit inside that with room to
// spare, but seven blocked writers plus a holder plus a poller (nine
// connections) would make some of them queue at the postgres.js client
// itself, never reaching Postgres to register as a waiting lock, and the
// pg_locks assertion below would see fewer waiters than writers for a
// reason that has nothing to do with the thing under test.
describe.skipIf(!TEST_DB)('sweep - lock coverage (R13e)', () => {
  let db: typeof import('@/lib/db').db
  let schema: typeof import('@/lib/db/schema')
  let ingest: typeof import('@/lib/pipeline/ingest')
  let quota: typeof import('../quota')
  let home: typeof import('../home')
  let synth: typeof import('@/lib/pipeline/synthesize')
  let createdUserIds: string[]

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB
    ;({ db } = await import('@/lib/db'))
    schema = await import('@/lib/db/schema')
    ingest = await import('@/lib/pipeline/ingest')
    quota = await import('../quota')
    home = await import('../home')
    synth = await import('@/lib/pipeline/synthesize')
  })

  async function createTestUser(): Promise<string> {
    const id = crypto.randomUUID()
    await db.insert(schema.users).values({ id, email: `${id}@test.dev` })
    createdUserIds.push(id)
    return id
  }

  async function freshBook(forUserId: string): Promise<{ bookId: string; chunkId: string }> {
    const { id: bookId } = await ingest.createBook(forUserId, {
      title: 'A Tale',
      author: null,
      sourceFilename: 'tale.epub',
    })
    await ingest.addChapters(forUserId, bookId, [
      { index: 0, title: 'One', text: 'The first chapter has just one short sentence.' },
    ])
    await ingest.finalizeBook(forUserId, bookId)
    const content = await ingest.getBookWithContent(forUserId, bookId)
    return { bookId, chunkId: content!.chunks[0].id }
  }

  /**
   * Opens its own transaction, takes lockUserStorage, and holds it open
   * until `release()` is called. Resolves only once lockUserStorage's own
   * query has actually returned - so a caller that awaits this back is
   * guaranteed the lock is held in Postgres before it starts a writer that
   * should queue behind it, closing the race where the writer's own lock
   * request could otherwise arrive first and win.
   */
  async function holdLock(forUserId: string): Promise<{ release: () => void; done: Promise<void> }> {
    let markReady: () => void
    const ready = new Promise<void>((resolve) => {
      markReady = resolve
    })
    let release: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const done = db.transaction(async (tx) => {
      await lockUserStorage(tx, forUserId)
      markReady()
      await gate
    })
    await ready
    return { release: () => release(), done }
  }

  /** Polls pg_locks rather than sleeping a fixed amount, so this is fast when the writer blocks quickly and only as slow as it has to be otherwise. */
  async function waitForBlockedAdvisoryLock(timeoutMs = 2000): Promise<void> {
    const deadline = Date.now() + timeoutMs
    for (;;) {
      const rows = await db.execute(
        sql`select 1 from pg_locks where locktype = 'advisory' and not granted`,
      )
      if (rows.length > 0) return
      if (Date.now() > deadline) {
        throw new Error('Timed out waiting for a blocked advisory lock in pg_locks')
      }
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
  }

  beforeEach(async () => {
    createdUserIds = []
  })

  afterEach(async () => {
    if (createdUserIds.length > 0) {
      await db.delete(schema.users).where(inArray(schema.users.id, createdUserIds))
    }
  })

  it('reserve, settleReservation, cancelReservation, storeRendition, setDeviceHome, moveHomeToDevice and deleteBook all queue behind an existing lock', async () => {
    const deviceId = 'laptop'

    // Each case gets its OWN account (LIMIT_BOOKS caps one account at 5
    // books - seven cases sharing one account would hit that cap before
    // the last two ever got to run) and sets up whatever state its writer
    // needs to succeed once it actually gets the lock, then hands back the
    // call under test.
    const cases: { name: string; setup: () => Promise<{ userId: string; run: () => Promise<unknown> }> }[] = [
      {
        name: 'reserve',
        setup: async () => {
          const uid = await createTestUser()
          const { bookId } = await freshBook(uid)
          return { userId: uid, run: () => quota.reserve(uid, bookId, { kind: 'generate-to-cloud', bytes: 100, deviceId }) }
        },
      },
      {
        name: 'settleReservation',
        setup: async () => {
          const uid = await createTestUser()
          const { bookId } = await freshBook(uid)
          await quota.reserve(uid, bookId, { kind: 'generate-to-cloud', bytes: 100, deviceId })
          return { userId: uid, run: () => quota.settleReservation(uid, bookId, deviceId) }
        },
      },
      {
        name: 'cancelReservation',
        setup: async () => {
          const uid = await createTestUser()
          const { bookId } = await freshBook(uid)
          await quota.reserve(uid, bookId, { kind: 'generate-to-cloud', bytes: 100, deviceId })
          return { userId: uid, run: () => quota.cancelReservation(uid, bookId) }
        },
      },
      {
        name: 'storeRendition (upload)',
        setup: async () => {
          const uid = await createTestUser()
          const { bookId, chunkId } = await freshBook(uid)
          await quota.reserve(uid, bookId, { kind: 'generate-to-cloud', bytes: 1_000_000, deviceId })
          const mp3 = encodeMp3(new Int16Array(2400), 24000)
          return { userId: uid, run: () => synth.storeRendition(uid, chunkId, 'mock', 'test', mp3, 100, { deviceId }) }
        },
      },
      {
        name: 'setDeviceHome',
        setup: async () => {
          const uid = await createTestUser()
          const { bookId } = await freshBook(uid)
          return {
            userId: uid,
            run: () => home.setDeviceHome(uid, bookId, { id: deviceId, label: 'Test' }, { reset: false }),
          }
        },
      },
      {
        name: 'moveHomeToDevice',
        setup: async () => {
          const uid = await createTestUser()
          const { bookId } = await freshBook(uid)
          await db.update(schema.books).set({ audioHome: 'cloud' }).where(eq(schema.books.id, bookId))
          return { userId: uid, run: () => home.moveHomeToDevice(uid, bookId, { id: deviceId, label: 'Test' }, []) }
        },
      },
      {
        name: 'deleteBook',
        setup: async () => {
          const uid = await createTestUser()
          const { bookId } = await freshBook(uid)
          return { userId: uid, run: () => ingest.deleteBook(uid, bookId) }
        },
      },
    ]

    for (const { name, setup } of cases) {
      const { userId: caseUserId, run } = await setup()
      const holder = await holdLock(caseUserId)
      const writerPromise = run()
      try {
        await waitForBlockedAdvisoryLock()
      } catch (err) {
        throw new Error(`${name} did not queue behind an existing lock: ${(err as Error).message}`)
      }
      holder.release()
      await holder.done
      try {
        await writerPromise
      } catch (err) {
        throw new Error(`${name} did not complete once the lock was released: ${(err as Error).message}`)
      }
    }
  })
})
