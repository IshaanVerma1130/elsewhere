import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest'
import { eq, inArray } from 'drizzle-orm'

const TEST_DB = process.env.DATABASE_URL_TEST

// Same reasoning as reservation-route.test.ts: lib/auth pulls in next-auth,
// whose ESM shape a bare Node/Vitest loader can't resolve.
vi.mock('next-auth', () => ({
  default: () => ({ handlers: {}, auth: async () => null, signIn: async () => {}, signOut: async () => {} }),
}))
const mocks = vi.hoisted(() => ({ requireUserId: vi.fn(async () => 'user-1') }))
vi.mock('@/lib/auth', () => ({ requireUserId: mocks.requireUserId }))

// The Studio's "Manage audio" drives this route for real against the test
// database and the real file adapter: what matters is that the rows, the
// files and the quota they held are actually gone, and that nobody else's
// book can be reached through it.
describe.skipIf(!TEST_DB)('DELETE /api/books/[id]/audio', () => {
  let db: typeof import('@/lib/db').db
  let schema: typeof import('@/lib/db/schema')
  let ingest: typeof import('@/lib/pipeline/ingest')
  let quota: typeof import('@/lib/storage/quota')
  let adapters: typeof import('@/lib/adapters')
  let DELETE: typeof import('@/app/api/books/[id]/audio/route').DELETE
  let createdUserIds: string[]

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB
    ;({ db } = await import('@/lib/db'))
    schema = await import('@/lib/db/schema')
    ingest = await import('@/lib/pipeline/ingest')
    quota = await import('@/lib/storage/quota')
    adapters = await import('@/lib/adapters')
    ;({ DELETE } = await import('@/app/api/books/[id]/audio/route'))
  })

  async function createTestUser(): Promise<string> {
    const id = crypto.randomUUID()
    await db.insert(schema.users).values({ id, email: `${id}@test.dev` })
    createdUserIds.push(id)
    return id
  }

  /** A cloud book with two voices' audio on one passage, each a real stored file. */
  async function cloudBook(userId: string) {
    const { id: bookId } = await ingest.createBook(userId, { title: 'A Tale', author: null, sourceFilename: 'tale.epub' })
    await ingest.addChapters(userId, bookId, [{ index: 0, title: 'One', text: 'The first chapter has one sentence.' }])
    await ingest.finalizeBook(userId, bookId)
    const chunkId = (await ingest.getBookWithContent(userId, bookId))!.chunks[0].id
    await db.update(schema.books).set({ audioHome: 'cloud' }).where(eq(schema.books.id, bookId))
    const keys: string[] = []
    for (const voiceId of ['af_heart', 'bf_emma']) {
      const key = `renditions/test/${crypto.randomUUID()}.mp3`
      await adapters.getFileStorage().put(key, new TextEncoder().encode('audio bytes'), 'audio/mpeg')
      await db.insert(schema.audioRenditions).values({
        chunkId,
        providerId: adapters.ttsProviderId(),
        voiceId,
        storageKey: key,
        sizeBytes: 1000,
        durationMs: 1000,
      })
      keys.push(key)
    }
    return { bookId, chunkId, keys }
  }

  const del = (bookId: string, query = '') =>
    DELETE(new Request(`http://x/api/books/${bookId}/audio${query}`, { method: 'DELETE' }), {
      params: Promise.resolve({ id: bookId }),
    })

  beforeEach(() => {
    createdUserIds = []
  })

  afterEach(async () => {
    if (createdUserIds.length > 0) await db.delete(schema.users).where(inArray(schema.users.id, createdUserIds))
  })

  it("answers 404 for another user's book, and frees the owner's audio and quota one voice, then all", async () => {
    const owner = await createTestUser()
    const stranger = await createTestUser()
    const { bookId, chunkId, keys } = await cloudBook(owner)
    const storage = adapters.getFileStorage()
    const rows = () => db.select().from(schema.audioRenditions).where(eq(schema.audioRenditions.chunkId, chunkId))
    expect((await quota.cloudUsage(owner)).storedBytes).toBe(2000)

    // Not 403: a 403 would confirm the book exists.
    mocks.requireUserId.mockResolvedValue(stranger)
    expect((await del(bookId)).status).toBe(404)
    expect(await rows()).toHaveLength(2)

    mocks.requireUserId.mockResolvedValue(owner)
    // One voice: only its row and file go, and the book keeps its home.
    expect((await del(bookId, '?voice=af_heart')).status).toBe(204)
    expect((await rows()).map((r) => r.voiceId)).toEqual(['bf_emma'])
    await expect(storage.exists(keys[0])).resolves.toBe(false)
    await expect(storage.exists(keys[1])).resolves.toBe(true)
    expect((await quota.cloudUsage(owner)).storedBytes).toBe(1000)

    // Everything: no rows, no files, nothing counted against the quota, and
    // the book back to "no home", which is what offers "Store in" again.
    expect((await del(bookId)).status).toBe(204)
    expect(await rows()).toHaveLength(0)
    await expect(storage.exists(keys[1])).resolves.toBe(false)
    expect((await quota.cloudUsage(owner)).storedBytes).toBe(0)
    const [book] = await db.select().from(schema.books).where(eq(schema.books.id, bookId))
    expect(book.audioHome).toBeNull()
  })
})
