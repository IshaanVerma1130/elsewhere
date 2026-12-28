import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import { eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { books, chapters, chunks, audioRenditions, users } from '@/lib/db/schema'

// lib/auth pulls in next-auth, whose ESM shape a bare Vitest loader cannot
// resolve; see rendition-route.test.ts.
vi.mock('next-auth', () => ({
  default: () => ({
    handlers: {},
    auth: async () => null,
    signIn: async () => {},
    signOut: async () => {},
  }),
}))

const mocks = vi.hoisted(() => ({ requireUserId: vi.fn(async () => 'timings-owner') }))
vi.mock('@/lib/auth', () => ({ requireUserId: mocks.requireUserId }))
vi.mock('@/lib/adapters', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/adapters')>()
  return { ...actual, ttsProviderId: () => 'kokoro' }
})

const { GET } = await import('@/app/api/chunks/[id]/timings/route')

const OWNER = 'timings-owner'
const STRANGER = 'timings-stranger'
const BOOK = 'timings-book'
const TIMINGS = [
  [0, 5, 0],
  [6, 10, 400],
]

beforeAll(async () => {
  await db.insert(users).values([
    { id: OWNER, email: 'timings-owner@test.local' },
    { id: STRANGER, email: 'timings-stranger@test.local' },
  ])
  await db.insert(books).values({
    id: BOOK, userId: OWNER, title: 'T', sourceFilename: 't.epub', status: 'ready', audioHome: 'cloud',
  })
  await db.insert(chapters).values({
    id: 'timings-chap', bookId: BOOK, index: 0, title: 'One', charStart: 0, charEnd: 10,
  })
  await db.insert(chunks).values({
    id: 'timings-ck', bookId: BOOK, chapterId: 'timings-chap', index: 0, rawText: 'Alpha beta.',
    wordCount: 2, charStart: 0, charEnd: 10, sentenceOffsets: [{ start: 0, end: 10 }], status: 'ready',
  })
  await db.insert(audioRenditions).values({
    id: 'timings-r', chunkId: 'timings-ck', providerId: 'kokoro', voiceId: 'af_heart',
    storageKey: 'renditions/kokoro/af_heart-x/timings-r.mp3', durationMs: 900, wordTimings: TIMINGS as never,
  })
})

afterAll(async () => {
  await db.delete(books).where(eq(books.id, BOOK))
  await db.delete(users).where(eq(users.id, OWNER))
  await db.delete(users).where(eq(users.id, STRANGER))
})

const call = (id: string, voice = 'af_heart') =>
  GET(new Request(`http://x/api/chunks/${id}/timings?voice=${voice}`), {
    params: Promise.resolve({ id }),
  })

describe('GET /api/chunks/[id]/timings', () => {
  it("returns the owner's timings, and answers 404 (not 403) for another user's chunk", async () => {
    mocks.requireUserId.mockResolvedValue(OWNER)
    const res = await call('timings-ck')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ timings: TIMINGS })

    // A 403 would confirm the chunk exists; it must look like a missing one.
    mocks.requireUserId.mockResolvedValue(STRANGER)
    expect((await call('timings-ck')).status).toBe(404)
    expect((await call('no-such-chunk')).status).toBe(404)
  })
})
