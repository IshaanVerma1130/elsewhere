import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest'
import { DEFAULT_GEMINI_VOICE } from '@/lib/adapters/tts/voices'
import { DEFAULT_PIPER_VOICE } from '@/lib/adapters/tts/piper-voices'

// See the note in synthesize-route.test.ts: lib/auth is mocked so next-auth's
// native-ESM internals never enter the module graph.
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
  resolveGeminiKey: vi.fn(async (): Promise<string | null> => null),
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
// Kept as a mock so this test proves the route does not need a key, rather
// than accidentally passing because a key happened to be configured.
vi.mock('@/lib/keys', () => ({ resolveGeminiKey: mocks.resolveGeminiKey }))
vi.mock('@/lib/pipeline/synthesize', () => ({
  bookProgress: mocks.bookProgress,
  synthesizeChunk: vi.fn(),
  cachedRendition: vi.fn(),
  renditionKey: () => 'renditions/gemini/Kore-1a2b3c4d/c1.mp3',
}))

const { GET } = await import('@/app/api/books/[id]/progress/route')

const originalTtsProvider = process.env.TTS_PROVIDER

beforeEach(() => {
  vi.clearAllMocks()
  process.env.TTS_PROVIDER = 'gemini'
  mocks.requireUserId.mockResolvedValue('user-1')
  mocks.resolveGeminiKey.mockResolvedValue(null)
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
  // Pins the read-only half of finding 6: progress makes no API call, but the
  // route built a TTS provider just to read its id, so a user who cleared
  // their key got a 400 and could not see how far their book had got.
  // Verified this test fails (400, "No Gemini API key configured") when the
  // route is reverted to createTtsProvider(await resolveGeminiKey(userId)).id.
  it('reports progress with no API key configured', async () => {
    const request = new Request('http://localhost/api/books/b1/progress?voice=Kore')
    const response = await GET(request, { params: Promise.resolve({ id: 'b1' }) })
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toMatchObject({ total: 448, ready: 200, status: 'quota_exhausted' })
    expect(mocks.bookProgress).toHaveBeenCalledWith('user-1', 'b1', 'gemini', 'Kore')
  })

  it('uses the configured provider id, not a hardcoded one', async () => {
    process.env.TTS_PROVIDER = 'mock'
    const request = new Request('http://localhost/api/books/b1/progress')
    await GET(request, { params: Promise.resolve({ id: 'b1' }) })

    expect(mocks.bookProgress).toHaveBeenCalledWith('user-1', 'b1', 'mock', 'Kore')
  })

  // Pins finding 1 of the final whole-phase review. The default voice was
  // pinned to Gemini's 'Kore' while the provider id had become 'kokoro', and
  // renditions are keyed (chunkId, providerId, voiceId) — so the join matched
  // nothing and a fully generated book reported "0 of 448" forever. Verified
  // this test fails (voiceId comes back as 'Kore') when the fallback is
  // reverted to DEFAULT_GEMINI_VOICE.
  it('defaults the voice to the provider\'s own under kokoro', async () => {
    process.env.TTS_PROVIDER = 'kokoro'
    const request = new Request('http://localhost/api/books/b1/progress')
    await GET(request, { params: Promise.resolve({ id: 'b1' }) })

    // The browser deployment's default is a Piper voice now, keyed by the
    // engine that makes it.
    expect(mocks.bookProgress).toHaveBeenCalledWith('user-1', 'b1', 'piper', DEFAULT_PIPER_VOICE)
    const [, , , voiceId] = mocks.bookProgress.mock.calls[0]
    expect(voiceId).not.toBe(DEFAULT_GEMINI_VOICE)
  })

  it('defaults the voice to Kore under gemini', async () => {
    process.env.TTS_PROVIDER = 'gemini'
    const request = new Request('http://localhost/api/books/b1/progress')
    await GET(request, { params: Promise.resolve({ id: 'b1' }) })

    expect(mocks.bookProgress).toHaveBeenCalledWith('user-1', 'b1', 'gemini', DEFAULT_GEMINI_VOICE)
    expect(DEFAULT_GEMINI_VOICE).toBe('Kore')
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
