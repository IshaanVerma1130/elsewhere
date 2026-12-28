import { describe, it, expect, vi, beforeEach } from 'vitest'

const mocks = vi.hoisted(() => ({
  requireUserId: vi.fn(),
  bookManifest: vi.fn(),
}))

vi.mock('@/lib/auth', () => ({ requireUserId: mocks.requireUserId }))
vi.mock('@/lib/player/manifest', () => ({ bookManifest: mocks.bookManifest }))

import { GET } from '@/app/api/books/[id]/manifest/route'
import { NotFoundError } from '@/lib/pipeline/ingest'
import { ttsProviderId } from '@/lib/adapters'
import { defaultVoiceForProvider } from '@/lib/adapters/tts/voices'

const params = Promise.resolve({ id: 'book-1' })
const req = (url = 'http://localhost/api/books/book-1/manifest') => new Request(url)

beforeEach(() => {
  mocks.requireUserId.mockReset()
  mocks.bookManifest.mockReset()
})

describe('GET /api/books/[id]/manifest', () => {
  it('answers 401 when signed out', async () => {
    const err = new Error('UNAUTHORIZED')
    err.name = 'UnauthorizedError'
    mocks.requireUserId.mockRejectedValue(err)
    const res = await GET(req(), { params })
    expect(res.status).toBe(401)
  })

  it('returns the manifest entries for the owner', async () => {
    mocks.requireUserId.mockResolvedValue('u1')
    mocks.bookManifest.mockResolvedValue([
      { chunkId: 'c0', chunkIndex: 0, chapterId: 'ch', storageKey: 'k', durationMs: 100, textLength: 5, sentenceOffsets: [] },
    ])
    const res = await GET(req(), { params })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      entries: [
        { chunkId: 'c0', chunkIndex: 0, chapterId: 'ch', storageKey: 'k', durationMs: 100, textLength: 5, sentenceOffsets: [] },
      ],
    })
  })

  it("answers 404 for a book the user does not own", async () => {
    mocks.requireUserId.mockResolvedValue('u2')
    mocks.bookManifest.mockRejectedValue(new NotFoundError('Book not found'))
    const res = await GET(req(), { params })
    expect(res.status).toBe(404)
  })

  it('passes the requested voice through to the manifest query', async () => {
    mocks.requireUserId.mockResolvedValue('u1')
    mocks.bookManifest.mockResolvedValue([])
    await GET(req('http://localhost/api/books/book-1/manifest?voice=bm_george'), { params })
    expect(mocks.bookManifest).toHaveBeenCalledWith('u1', 'book-1', expect.any(String), 'bm_george')
  })

  it('answers 500, not 404, when bookManifest fails for a reason other than NotFoundError', async () => {
    mocks.requireUserId.mockResolvedValue('u1')
    mocks.bookManifest.mockRejectedValue(new Error('db exploded'))
    const res = await GET(req(), { params })
    expect(res.status).toBe(500)
  })

  it('falls back to the default voice when ?voice= is present but empty', async () => {
    mocks.requireUserId.mockResolvedValue('u1')
    mocks.bookManifest.mockResolvedValue([])
    const defaultVoice = defaultVoiceForProvider(ttsProviderId())
    const providerId = ttsProviderId(process.env, defaultVoice)
    await GET(req('http://localhost/api/books/book-1/manifest?voice='), { params })
    expect(mocks.bookManifest).toHaveBeenCalledWith('u1', 'book-1', providerId, defaultVoice)
  })

  it('falls back to the default voice when ?voice= is whitespace only', async () => {
    mocks.requireUserId.mockResolvedValue('u1')
    mocks.bookManifest.mockResolvedValue([])
    const defaultVoice = defaultVoiceForProvider(ttsProviderId())
    const providerId = ttsProviderId(process.env, defaultVoice)
    await GET(req('http://localhost/api/books/book-1/manifest?voice=%20%20'), { params })
    expect(mocks.bookManifest).toHaveBeenCalledWith('u1', 'book-1', providerId, defaultVoice)
  })
})
