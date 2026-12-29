import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest'
import { DEFAULT_PIPER_VOICE } from '@/lib/adapters/tts/piper-voices'

const mocks = vi.hoisted(() => ({
  requireUserId: vi.fn(async () => 'user-1'),
  // Typed with its real four arguments so a test can assert the VALUE the
  // route passed - finding 1 was a wrong voiceId reaching a call that a
  // "was it called" assertion would have happily accepted.
  bookProgress: vi.fn(
    async (
      _userId: string,
      _bookId: string,
      _providerId: string,
      _voiceId: string,
    ) => ({
      total: 448,
      ready: 200,
      failed: 0,
      status: 'quota_exhausted',
    }),
  ),
}))

vi.mock('@/lib/auth', () => ({ requireUserId: mocks.requireUserId }))
vi.mock('@/lib/pipeline/synthesize', () => ({
  bookProgress: mocks.bookProgress,
  synthesizeChunk: vi.fn(),
  cachedRendition: vi.fn(),
}))

const { GET } = await import('@/app/api/books/[id]/progress/route')

const originalTtsProvider = process.env.TTS_PROVIDER

beforeEach(() => {
  vi.clearAllMocks()
  process.env.TTS_PROVIDER = 'kokoro'
  mocks.requireUserId.mockResolvedValue('user-1')
  mocks.bookProgress.mockResolvedValue({
    total: 448,
    ready: 200,
    failed: 0,
    status: 'quota_exhausted',
  })
})

afterAll(() => {
  if (originalTtsProvider === undefined) delete process.env.TTS_PROVIDER
  else process.env.TTS_PROVIDER = originalTtsProvider
})

describe('GET /api/books/[id]/progress', () => {
  it('uses the configured provider id, not a hardcoded one', async () => {
    process.env.TTS_PROVIDER = 'mock'
    const request = new Request('http://localhost/api/books/b1/progress')
    await GET(request, { params: Promise.resolve({ id: 'b1' }) })

    expect(mocks.bookProgress).toHaveBeenCalledWith('user-1', 'b1', 'mock', DEFAULT_PIPER_VOICE)
  })

  // Renditions are keyed (chunkId, providerId, voiceId). The default voice was
  // once one no browser engine speaks, so the join matched nothing and a
  // fully generated book reported "0 of 448" forever.
  it('defaults the voice to the provider\'s own under kokoro', async () => {
    process.env.TTS_PROVIDER = 'kokoro'
    const request = new Request('http://localhost/api/books/b1/progress')
    await GET(request, { params: Promise.resolve({ id: 'b1' }) })

    // The browser deployment's default is a Piper voice now, keyed by the
    // engine that makes it.
    expect(mocks.bookProgress).toHaveBeenCalledWith('user-1', 'b1', 'piper', DEFAULT_PIPER_VOICE)
  })

  // The UI knows which voice the user actually picked, so an explicit
  // ?voice= must win over the provider default in both directions.
  it('honours an explicit ?voice= over the provider default', async () => {
    process.env.TTS_PROVIDER = 'kokoro'
    const request = new Request('http://localhost/api/books/b1/progress?voice=bm_george')
    await GET(request, { params: Promise.resolve({ id: 'b1' }) })

    expect(mocks.bookProgress).toHaveBeenCalledWith('user-1', 'b1', 'kokoro', 'bm_george')
  })

  it('reads a piper voice’s audio under piper and a kokoro voice’s under kokoro', async () => {
    // TTS_PROVIDER=kokoro means "voices that run in the browser": two
    // engines, and the voice says which one made the audio. Keyed by the
    // deployment instead, Piper audio would be counted as Kokoro's, and a
    // reader switching engine would be told the wrong book is ready.
    process.env.TTS_PROVIDER = 'kokoro'
    await GET(new Request('http://localhost/api/books/b1/progress?voice=en_US-ljspeech-medium'), { params: Promise.resolve({ id: 'b1' }) })
    await GET(new Request('http://localhost/api/books/b1/progress?voice=af_heart'), { params: Promise.resolve({ id: 'b1' }) })

    expect(mocks.bookProgress.mock.calls.map(([, , provider, voice]) => [provider, voice])).toEqual([
      ['piper', 'en_US-ljspeech-medium'],
      ['kokoro', 'af_heart'],
    ])
  })
})
