import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll, vi } from 'vitest'
import { inArray } from 'drizzle-orm'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

// The route module imports lib/auth, which imports next-auth. next-auth is
// published as native ESM ("type": "module") and its internal lib/env.js
// does `import { NextRequest } from "next/server"` with no extension; Next's
// own package.json has no "exports" map, so under Next.js's bundler that
// subpath resolves fine, but under a bare Node/Vitest ESM loader it throws
// ERR_MODULE_NOT_FOUND ("Did you mean to import next/server.js?"). Because
// next-auth is externalized (loaded via Node's native loader, not Vite's
// transform pipeline), only mocking the 'next-auth' specifier itself — not
// 'next/server' — intercepts it before that broken internal import runs.
// This test never exercises NextAuth's real session logic (it only calls
// canUserAccessKey), so a stub is sufficient.
vi.mock('next-auth', () => ({
  default: () => ({
    handlers: {},
    auth: async () => null,
    signIn: async () => {},
    signOut: async () => {},
  }),
}))

// The GET describe below needs to control requireUserId's outcome per test
// (unauthorized vs. a generic failure vs. success), so lib/auth itself is
// mocked here, file-wide. This also sidesteps the next-auth ESM issue above
// for the route's auth path specifically, since the real lib/auth.ts (and
// therefore the real next-auth import) is never loaded through this mock.
vi.mock('@/lib/auth', () => ({
  requireUserId: vi.fn(),
}))

const TEST_DB = process.env.DATABASE_URL_TEST

describe.skipIf(!TEST_DB)('canUserAccessKey', () => {
  let db: typeof import('@/lib/db').db
  let schema: typeof import('@/lib/db/schema')
  let ingest: typeof import('@/lib/pipeline/ingest')
  let access: typeof import('@/lib/audio/access')
  let userId: string
  let otherId: string
  let storageKey: string
  // Rows this file creates, tracked so cleanup only ever touches its own
  // fixtures — this test file shares one physical Postgres database with
  // other integration-test files (see vitest.config.ts). Books, chapters,
  // chunks and audio renditions all cascade from `users` via ON DELETE
  // CASCADE (lib/db/schema.ts), so deleting the tracked user ids is enough.
  let createdUserIds: string[]

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB
    ;({ db } = await import('@/lib/db'))
    schema = await import('@/lib/db/schema')
    ingest = await import('@/lib/pipeline/ingest')
    access = await import('@/lib/audio/access')
  })

  beforeEach(async () => {
    userId = crypto.randomUUID()
    otherId = crypto.randomUUID()
    createdUserIds = [userId, otherId]
    await db.insert(schema.users).values([
      { id: userId, email: `${userId}@test.dev` },
      { id: otherId, email: `${otherId}@test.dev` },
    ])
    const { id: bookId } = await ingest.createBook(userId, {
      title: 'A Tale',
      author: null,
      sourceFilename: 'tale.epub',
    })
    await ingest.addChapters(userId, bookId, [
      { index: 0, title: 'One', text: 'First sentence here. Second one too.' },
    ])
    const content = await ingest.getBookWithContent(userId, bookId)
    storageKey = 'renditions/mock/test/example.mp3'
    await db.insert(schema.audioRenditions).values({
      chunkId: content!.chunks[0].id,
      providerId: 'mock',
      voiceId: 'test',
      storageKey,
      durationMs: 1000,
    })
  })

  afterEach(async () => {
    if (createdUserIds.length > 0) {
      await db.delete(schema.users).where(inArray(schema.users.id, createdUserIds))
    }
  })

  it('allows the owner', async () => {
    expect(await access.canUserAccessKey(userId, storageKey)).toBe(true)
  })

  it('denies another user', async () => {
    expect(await access.canUserAccessKey(otherId, storageKey)).toBe(false)
  })

  it('denies an unknown key', async () => {
    expect(await access.canUserAccessKey(userId, 'renditions/mock/test/nope.mp3')).toBe(
      false,
    )
  })
})

describe.skipIf(!TEST_DB)('GET /api/audio/[key]', () => {
  let db: typeof import('@/lib/db').db
  let schema: typeof import('@/lib/db/schema')
  let ingest: typeof import('@/lib/pipeline/ingest')
  let route: typeof import('@/app/api/audio/[key]/route')
  let LocalAudioStorage: typeof import('@/lib/adapters/storage/local').LocalAudioStorage
  let requireUserId: ReturnType<typeof vi.fn>
  let root: string
  let userId: string
  let otherId: string
  let storageKey: string
  let storedBytes: Uint8Array
  let createdUserIds: string[]

  function callGet(key: string) {
    return route.GET(new Request('http://localhost/api/audio/x'), {
      params: Promise.resolve({ key }),
    })
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB
    // getAdapters() memoizes its storage instance for the lifetime of this
    // file's module graph (lib/adapters/index.ts's module-level `cached`),
    // so LOCAL_STORAGE_DIR must be pointed at an isolated tmp dir before the
    // first call — not per test — or the route would fall back to the
    // project's real ./storage default from .env.
    root = await mkdtemp(path.join(tmpdir(), 'audio-route-'))
    process.env.LOCAL_STORAGE_DIR = root
    ;({ db } = await import('@/lib/db'))
    schema = await import('@/lib/db/schema')
    ingest = await import('@/lib/pipeline/ingest')
    route = await import('@/app/api/audio/[key]/route')
    ;({ LocalAudioStorage } = await import('@/lib/adapters/storage/local'))
    ;({ requireUserId } = (await import('@/lib/auth')) as unknown as {
      requireUserId: ReturnType<typeof vi.fn>
    })
  })

  beforeEach(async () => {
    requireUserId.mockReset()
    userId = crypto.randomUUID()
    otherId = crypto.randomUUID()
    createdUserIds = [userId, otherId]
    await db.insert(schema.users).values([
      { id: userId, email: `${userId}@test.dev` },
      { id: otherId, email: `${otherId}@test.dev` },
    ])
    const { id: bookId } = await ingest.createBook(userId, {
      title: 'A Tale',
      author: null,
      sourceFilename: 'tale.epub',
    })
    await ingest.addChapters(userId, bookId, [
      { index: 0, title: 'One', text: 'First sentence here. Second one too.' },
    ])
    const content = await ingest.getBookWithContent(userId, bookId)
    storageKey = 'renditions/mock/test/route-example.mp3'
    storedBytes = new Uint8Array([0xff, 0xfb, 0x90, 0x00, 1, 2, 3])
    await new LocalAudioStorage(root).put(storageKey, storedBytes, 'audio/mpeg')
    await db.insert(schema.audioRenditions).values({
      chunkId: content!.chunks[0].id,
      providerId: 'mock',
      voiceId: 'test',
      storageKey,
      durationMs: 1000,
    })
  })

  afterEach(async () => {
    if (createdUserIds.length > 0) {
      await db.delete(schema.users).where(inArray(schema.users.id, createdUserIds))
    }
  })

  afterAll(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('returns the stored bytes for the owning user', async () => {
    requireUserId.mockResolvedValue(userId)
    const res = await callGet(storageKey)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('audio/mpeg')
    const body = new Uint8Array(await res.arrayBuffer())
    expect(Array.from(body)).toEqual(Array.from(storedBytes))
  })

  it('returns 404 for another user requesting the owner key, byte-identical to an unknown key', async () => {
    requireUserId.mockResolvedValue(otherId)
    const forOtherUser = await callGet(storageKey)
    expect(forOtherUser.status).toBe(404)

    requireUserId.mockResolvedValue(userId)
    const forUnknownKey = await callGet('renditions/mock/test/does-not-exist.mp3')
    expect(forUnknownKey.status).toBe(404)

    // The whole point of the ownership check is that "not yours" and
    // "doesn't exist" are indistinguishable from the outside.
    expect(await forOtherUser.text()).toBe(await forUnknownKey.text())
  })

  it('returns 404 for an unknown key', async () => {
    requireUserId.mockResolvedValue(userId)
    const res = await callGet('renditions/mock/test/does-not-exist.mp3')
    expect(res.status).toBe(404)
  })

  it('returns 404, not a thrown error, for a lone percent sign in the key', async () => {
    // Simulates what Next's App Router hands the handler for a request to
    // /api/audio/%25 — Next decodes the segment itself before this handler
    // runs, so a raw '%' (not '%25') is what params.key actually contains.
    requireUserId.mockResolvedValue(userId)
    await expect(callGet('%')).resolves.toMatchObject({ status: 404 })
  })

  it('returns 401 when requireUserId reports no session', async () => {
    requireUserId.mockRejectedValue(new Error('UNAUTHORIZED'))
    const res = await callGet(storageKey)
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'Unauthorized' })
  })

  it('returns 500, not 401, when requireUserId fails for a non-auth reason', async () => {
    requireUserId.mockRejectedValue(new Error('db down'))
    const res = await callGet(storageKey)
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'Authentication check failed' })
  })
})
