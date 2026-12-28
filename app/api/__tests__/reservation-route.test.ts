import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest'
import { eq, inArray } from 'drizzle-orm'

const TEST_DB = process.env.DATABASE_URL_TEST

// Same reasoning as rendition-route.test.ts: lib/auth pulls in next-auth,
// whose ESM shape a bare Node/Vitest loader can't resolve. Mocking lib/auth
// keeps the real module out of the graph.
vi.mock('next-auth', () => ({
  default: () => ({
    handlers: {},
    auth: async () => null,
    signIn: async () => {},
    signOut: async () => {},
  }),
}))

const mocks = vi.hoisted(() => ({
  requireUserId: vi.fn(async () => 'user-1'),
}))

vi.mock('@/lib/auth', () => ({ requireUserId: mocks.requireUserId }))

function mockUser(userId: string) {
  mocks.requireUserId.mockResolvedValue(userId)
}

// This route drives lib/storage/quota.ts for real, against the test
// database - a mock of reserve() would only prove the route calls a mock
// correctly, not that a real too-small quota actually produces the 409
// body the Studio's fit preview reads (needed, free).
describe.skipIf(!TEST_DB)('POST /api/books/[id]/reservation', () => {
  let db: typeof import('@/lib/db').db
  let schema: typeof import('@/lib/db/schema')
  let ingest: typeof import('@/lib/pipeline/ingest')
  let POST: typeof import('@/app/api/books/[id]/reservation/route').POST
  let DELETE: typeof import('@/app/api/books/[id]/reservation/route').DELETE
  let userId: string
  let bookId: string
  // Rows this file creates, tracked so cleanup only ever touches its own
  // fixtures - this test file shares one physical Postgres database with
  // other integration-test files (see vitest.config.ts).
  let createdUserIds: string[]
  let prevCloudLimit: string | undefined

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB
    ;({ db } = await import('@/lib/db'))
    schema = await import('@/lib/db/schema')
    ingest = await import('@/lib/pipeline/ingest')
    ;({ POST, DELETE } = await import('@/app/api/books/[id]/reservation/route'))
  })

  async function createTestUser(): Promise<string> {
    const id = crypto.randomUUID()
    await db.insert(schema.users).values({ id, email: `${id}@test.dev` })
    createdUserIds.push(id)
    return id
  }

  async function seedBook(): Promise<string> {
    const { id: id } = await ingest.createBook(userId, {
      title: 'A Tale',
      author: null,
      sourceFilename: 'tale.epub',
    })
    await ingest.addChapters(userId, id, [
      { index: 0, title: 'One', text: 'The first chapter has just this one short sentence.' },
    ])
    await ingest.finalizeBook(userId, id)
    return id
  }

  async function setDeviceHome(id: string) {
    await db.update(schema.books).set({ audioHome: 'device' }).where(eq(schema.books.id, id))
  }

  beforeEach(async () => {
    createdUserIds = []
    userId = await createTestUser()
    mockUser(userId)
    bookId = await seedBook()
    // move-to-cloud only makes sense off a device-home book (lib/storage/quota.ts
    // WrongHomeError); this reservation must clear the quota check, not the
    // home check, to actually exercise the 409 this test is about.
    await setDeviceHome(bookId)

    // Small number so the quota math here stays legible, same as
    // lib/storage/__tests__/quota.test.ts.
    prevCloudLimit = process.env.LIMIT_CLOUD_AUDIO_BYTES
    process.env.LIMIT_CLOUD_AUDIO_BYTES = '1000'
  })

  afterEach(async () => {
    if (prevCloudLimit === undefined) delete process.env.LIMIT_CLOUD_AUDIO_BYTES
    else process.env.LIMIT_CLOUD_AUDIO_BYTES = prevCloudLimit

    if (createdUserIds.length > 0) {
      await db.delete(schema.users).where(inArray(schema.users.id, createdUserIds))
    }
  })

  // The Studio draws the fit preview from these two numbers; without them
  // the reader is told "no" without being told by how much.
  it('answers a reservation that does not fit with needed and free', async () => {
    const res = await POST(
      new Request(`http://x/api/books/${bookId}/reservation`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-device-id': 'd1' },
        body: JSON.stringify({ kind: 'move-to-cloud', bytes: 1200 }),
      }),
      { params: Promise.resolve({ id: bookId }) },
    )
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'quota', needed: 1200, free: 1000 })
  })

  // P5-4 (Part 5 controller ruling): a generate-to-cloud reservation is
  // scoped to the device that opened it when the DELETE carries an
  // x-device-id - moveToDevice's own settle-then-move call for its own run,
  // never the owner cancelling a MOVE from any device (unaffected: that
  // kind is checked separately and stays unscoped). Verified this test
  // fails (204, reservation gone) when cancelReservation's deviceId check
  // is removed.
  it('refuses to cancel a generate-to-cloud reservation from a device that did not open it', async () => {
    // The beforeEach's 1000-byte quota exists to exercise the OTHER test's
    // 409; a real (if short) chapter's estimated bytes comfortably exceed
    // it, which would turn this reservation's own POST into a quota 409
    // before there is anything to cancel.
    process.env.LIMIT_CLOUD_AUDIO_BYTES = '10000000'
    // A fresh, home-less book - move-to-cloud's WrongHomeError would refuse
    // this same reservation on the device-home `bookId` beforeEach set up.
    const otherBookId = await seedBook()
    await POST(
      new Request(`http://x/api/books/${otherBookId}/reservation`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-device-id': 'd1' },
        body: JSON.stringify({ kind: 'generate-to-cloud', voiceId: 'af_heart' }),
      }),
      { params: Promise.resolve({ id: otherBookId }) },
    )

    const res = await DELETE(
      new Request(`http://x/api/books/${otherBookId}/reservation`, {
        method: 'DELETE',
        headers: { 'x-device-id': 'd2' },
      }),
      { params: Promise.resolve({ id: otherBookId }) },
    )

    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'wrong-device' })
    const rows = await db
      .select()
      .from(schema.storageReservations)
      .where(eq(schema.storageReservations.bookId, otherBookId))
    expect(rows).toHaveLength(1)
  })
})
