import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest'
import { NotFoundError } from '@/lib/pipeline/ingest'

// The route imports lib/auth, which imports next-auth — published as native
// ESM whose internal `import { NextRequest } from "next/server"` cannot be
// resolved by a bare Node/Vitest loader (see the note in
// lib/adapters/storage/__tests__/audio-route-key.test.ts). Mocking lib/auth
// keeps the real module — and so the broken import — out of the graph; the
// next-auth stub covers any other path that reaches it.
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
  synthesizeChunk: vi.fn(),
  cachedRendition: vi.fn(
    async (): Promise<{ renditionId: string; durationMs: number; cached: true } | null> =>
      null,
  ),
}))

vi.mock('@/lib/auth', () => ({ requireUserId: mocks.requireUserId }))
vi.mock('@/lib/keys', () => ({ resolveGeminiKey: mocks.resolveGeminiKey }))
// The pipeline is exercised for real by lib/pipeline/__tests__/synthesize.test.ts
// against Postgres; this file is about what the ROUTE hands back to the browser.
vi.mock('@/lib/pipeline/synthesize', () => ({
  synthesizeChunk: mocks.synthesizeChunk,
  cachedRendition: mocks.cachedRendition,
  renditionKey: () => 'renditions/gemini/Kore-1a2b3c4d/c1.mp3',
  bookProgress: vi.fn(),
}))

const { POST } = await import('@/app/api/chunks/[id]/synthesize/route')

const originalTtsProvider = process.env.TTS_PROVIDER

function post(body: unknown = { voiceId: 'Kore' }) {
  const request = new Request('http://localhost/api/chunks/c1/synthesize', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  return POST(request, { params: Promise.resolve({ id: 'c1' }) })
}

beforeEach(() => {
  vi.clearAllMocks()
  process.env.TTS_PROVIDER = 'gemini'
  mocks.requireUserId.mockResolvedValue('user-1')
  mocks.resolveGeminiKey.mockResolvedValue(null)
  mocks.cachedRendition.mockResolvedValue(null)
})

afterAll(() => {
  if (originalTtsProvider === undefined) delete process.env.TTS_PROVIDER
  else process.env.TTS_PROVIDER = originalTtsProvider
})

describe('POST /api/chunks/[id]/synthesize', () => {
  // Pins finding 5 of the whole-phase review: the 500 branch returned
  // err.message verbatim, so a driver or filesystem failure leaked a
  // connection string or a server path into the browser. Verified this test
  // fails (the response carries the raw postgres:// URL) when the 500 branch
  // is reverted to `err instanceof Error ? err.message : ...`. Routed through
  // cachedRendition rejecting, not synthesizeChunk: the route no longer calls
  // synthesizeChunk at all (see the server-synthesis-unavailable tests below).
  it('does not leak internal error text on the 500 branch', async () => {
    mocks.resolveGeminiKey.mockResolvedValue('test-key')
    mocks.cachedRendition.mockRejectedValue(
      new Error('connect ECONNREFUSED postgres://postgres:hunter2@10.0.0.4:5432/audiobook'),
    )

    const response = await post()
    const body = await response.json()

    expect(response.status).toBe(500)
    expect(body.error).toBe('Synthesis failed. Please try again.')
    expect(JSON.stringify(body)).not.toContain('postgres://')
    expect(JSON.stringify(body)).not.toContain('hunter2')
  })

  // The deliberately actionable branches must survive finding 5's fix.
  it('still returns the actionable missing-key message as a 400', async () => {
    const response = await post()
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(body.error).toBe(
      'No Gemini API key configured. Add your own key in settings to continue.',
    )
    // Nothing was attempted: no key, nothing cached, so no outbound call.
    expect(mocks.synthesizeChunk).not.toHaveBeenCalled()
  })

  // Server-side synthesis writes bytes with no lockUserStorage, no home
  // check and no reservation (IMPORTANT 1 of the Part 3 review) - the route
  // no longer calls synthesizeChunk at all, so there is no longer a quota
  // response to return from here. The TTS quota itself is exercised where
  // it's actually enforced (the browser upload path, once server synthesis
  // is wired through a reservation).
  it('refuses new server-side synthesis for a chunk with no rendition, and never writes a file', async () => {
    mocks.resolveGeminiKey.mockResolvedValue('test-key')
    mocks.cachedRendition.mockResolvedValue(null)

    const response = await post()
    const body = await response.json()

    expect(response.status).toBe(409)
    expect(body.error).toBe('server-synthesis-unavailable')
    // synthesizeChunk is the only thing in this mocked pipeline that would
    // ever call storage.put - never invoked means no file was written.
    expect(mocks.synthesizeChunk).not.toHaveBeenCalled()
  })

  it('still returns 404 for a chunk the user does not own', async () => {
    mocks.resolveGeminiKey.mockResolvedValue('test-key')
    mocks.cachedRendition.mockRejectedValue(new NotFoundError('Chunk not found'))

    const response = await post()
    expect(response.status).toBe(404)
    expect((await response.json()).error).toBe('Chunk not found')
  })

  it('still rejects an invalid body as a 400', async () => {
    mocks.resolveGeminiKey.mockResolvedValue('test-key')
    const response = await post({})
    expect(response.status).toBe(400)
  })

  // Pins finding 6 of the whole-phase review: serving audio that already
  // exists costs nothing and calls nobody, but the route built a TTS
  // provider (which needs a key) before it ever looked in the cache, so a
  // user who cleared their key could not replay finished audio. Verified
  // this test fails (400, cachedRendition never consulted) when the
  // MissingApiKeyError fallback in the route is removed.
  it('serves an already-cached rendition with no API key', async () => {
    mocks.cachedRendition.mockResolvedValue({
      renditionId: 'r1',
      durationMs: 4200,
      cached: true,
    })

    const response = await post()
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toMatchObject({ renditionId: 'r1', durationMs: 4200, cached: true })
    expect(body.url).toContain('renditions')
    expect(mocks.synthesizeChunk).not.toHaveBeenCalled()
  })

  // Pins finding 3 of the final whole-phase review. createTtsProvider threw a
  // PLAIN Error for kokoro, which this route could not classify, so it fell
  // into the generic 500 branch — an opaque "Synthesis failed. Please try
  // again." for what is really a configuration fact the caller can act on.
  // Verified this test fails (500, generic message) when the throw in
  // lib/adapters/index.ts is reverted to `new Error(...)`.
  it('answers 400, not 500, for an uncached chunk under kokoro', async () => {
    process.env.TTS_PROVIDER = 'kokoro'
    mocks.cachedRendition.mockResolvedValue(null)

    const response = await post({ voiceId: 'af_heart' })
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(response.status).not.toBe(500)
    expect(body.error).toMatch(/browser/i)
    expect(body.error).not.toBe('Synthesis failed. Please try again.')
    expect(mocks.synthesizeChunk).not.toHaveBeenCalled()
  })

  // This route is the only thing that resolves a rendition URL through
  // cachedRendition, so a 500 here also made already-generated Kokoro audio
  // unreachable for playback. The cache path must be reached exactly as it
  // is for a missing Gemini key.
  it('still serves a cached rendition under kokoro', async () => {
    process.env.TTS_PROVIDER = 'kokoro'
    mocks.cachedRendition.mockResolvedValue({
      renditionId: 'r-kokoro',
      durationMs: 3300,
      cached: true,
    })

    const response = await post({ voiceId: 'af_heart' })
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toMatchObject({ renditionId: 'r-kokoro', durationMs: 3300, cached: true })
    expect(body.url).toContain('renditions')
    expect(mocks.cachedRendition).toHaveBeenCalledWith('user-1', 'c1', 'kokoro', 'af_heart')
    expect(mocks.synthesizeChunk).not.toHaveBeenCalled()
  })
})
