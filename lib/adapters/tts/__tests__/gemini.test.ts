import { describe, it, expect, vi, beforeEach } from 'vitest'
import { GeminiTtsProvider, decodePcmBase64 } from '../gemini'
import { QuotaExhaustedError, TtsProviderError } from '../types'
import { resetSharedLimiters } from '../limiter'

beforeEach(() => {
  resetSharedLimiters()
})

function pcmToBase64(samples: number[]): string {
  const pcm = Int16Array.from(samples)
  const bytes = new Uint8Array(pcm.buffer)
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary)
}

function fakeClient(handler: () => Promise<unknown>) {
  return { models: { generateContent: vi.fn(handler) } }
}

function audioResponse(samples: number[]) {
  return {
    candidates: [
      { content: { parts: [{ inlineData: { data: pcmToBase64(samples) } }] } },
    ],
  }
}

describe('decodePcmBase64', () => {
  it('round-trips signed samples little-endian', () => {
    const pcm = decodePcmBase64(pcmToBase64([0, 1000, -1000, 32767, -32768]))
    expect(Array.from(pcm)).toEqual([0, 1000, -1000, 32767, -32768])
  })

  it('returns empty for empty input', () => {
    expect(decodePcmBase64('').length).toBe(0)
  })

  it('drops a trailing incomplete sample from odd-length input', () => {
    // 5 bytes: two full little-endian samples (0x0001, 0x0002) plus one
    // orphan byte that cannot form a third sample and must be dropped.
    const bytes = new Uint8Array([1, 0, 2, 0, 0xff])
    let binary = ''
    for (const b of bytes) binary += String.fromCharCode(b)
    expect(Array.from(decodePcmBase64(btoa(binary)))).toEqual([1, 2])
  })
})

describe('GeminiTtsProvider', () => {
  it('declares its capabilities', () => {
    const p = new GeminiTtsProvider({ apiKey: 'k', client: fakeClient(async () => audioResponse([1])) })
    expect(p.id).toBe('gemini')
    expect(p.canPersist).toBe(true)
    expect(p.runsIn).toBe('server')
    expect(p.limits.maxChars).toBeGreaterThan(0)
  })

  it('exposes the voice catalog', async () => {
    const p = new GeminiTtsProvider({ apiKey: 'k', client: fakeClient(async () => audioResponse([1])) })
    const voices = await p.voices()
    expect(voices.length).toBeGreaterThan(20)
    expect(voices.find((v) => v.id === 'Kore')).toBeDefined()
  })

  it('sends the configured model, text and voice', async () => {
    const client = fakeClient(async () => audioResponse([1, 2, 3]))
    const p = new GeminiTtsProvider({ apiKey: 'k', model: 'test-model', client })
    await p.synthesize('Hello.', 'Puck')

    expect(client.models.generateContent).toHaveBeenCalledWith(
      expect.objectContaining({
        model: 'test-model',
        contents: expect.arrayContaining([
          expect.objectContaining({
            parts: expect.arrayContaining([expect.objectContaining({ text: 'Hello.' })]),
          }),
        ]),
        config: expect.objectContaining({
          responseModalities: ['AUDIO'],
          speechConfig: expect.objectContaining({
            voiceConfig: expect.objectContaining({
              prebuiltVoiceConfig: expect.objectContaining({ voiceName: 'Puck' }),
            }),
          }),
        }),
      }),
    )
  })

  it('decodes returned audio to PCM at 24kHz', async () => {
    const client = fakeClient(async () => audioResponse([5, -5, 100]))
    const p = new GeminiTtsProvider({ apiKey: 'k', client })
    const { pcm, sampleRate } = await p.synthesize('Hi.', 'Kore')
    expect(Array.from(pcm)).toEqual([5, -5, 100])
    expect(sampleRate).toBe(24000)
  })

  it('maps a 429 to QuotaExhaustedError after retries', async () => {
    const client = fakeClient(async () => {
      throw Object.assign(new Error('Too Many Requests'), { status: 429 })
    })
    const p = new GeminiTtsProvider({ apiKey: 'k', client, maxAttempts: 2, initialIntervalMs: 1 })
    await expect(p.synthesize('Hi.', 'Kore')).rejects.toThrow(QuotaExhaustedError)
  })

  it('extracts the RetryInfo delay from a realistic 429 error body', async () => {
    const body = JSON.stringify({
      error: {
        code: 429,
        message: 'Resource has been exhausted.',
        status: 'RESOURCE_EXHAUSTED',
        details: [
          { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '37s' },
        ],
      },
    })
    const client = fakeClient(async () => {
      throw Object.assign(new Error(body), { status: 429 })
    })
    // maxAttempts: 1 means no retry loop runs - the limiter throws
    // QuotaExhaustedError immediately, carrying whatever retryAfterOf
    // extracted from this single error.
    const p = new GeminiTtsProvider({ apiKey: 'k', client, maxAttempts: 1, initialIntervalMs: 1 })
    await expect(p.synthesize('Hi.', 'Kore')).rejects.toMatchObject({ retryAfterMs: 37000 })
  })

  it('extracts the RetryInfo delay from the streaming "got status: ..." prefixed message', async () => {
    const body = JSON.stringify({
      error: {
        code: 429,
        message: 'Resource has been exhausted.',
        status: 'RESOURCE_EXHAUSTED',
        details: [
          { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '1.5s' },
        ],
      },
    })
    const message = `got status: RESOURCE_EXHAUSTED. ${body}`
    const client = fakeClient(async () => {
      throw Object.assign(new Error(message), { status: 429 })
    })
    const p = new GeminiTtsProvider({ apiKey: 'k', client, maxAttempts: 1, initialIntervalMs: 1 })
    await expect(p.synthesize('Hi.', 'Kore')).rejects.toMatchObject({ retryAfterMs: 1500 })
  })

  it('returns a null retry delay when the 429 body has no details array', async () => {
    const body = JSON.stringify({
      error: { code: 429, message: 'Resource has been exhausted.', status: 'RESOURCE_EXHAUSTED' },
    })
    const client = fakeClient(async () => {
      throw Object.assign(new Error(body), { status: 429 })
    })
    const p = new GeminiTtsProvider({ apiKey: 'k', client, maxAttempts: 1, initialIntervalMs: 1 })
    await expect(p.synthesize('Hi.', 'Kore')).rejects.toMatchObject({ retryAfterMs: null })
  })

  it('returns a null retry delay when the error message is not JSON', async () => {
    const client = fakeClient(async () => {
      throw Object.assign(new Error('Too Many Requests'), { status: 429 })
    })
    const p = new GeminiTtsProvider({ apiKey: 'k', client, maxAttempts: 1, initialIntervalMs: 1 })
    await expect(p.synthesize('Hi.', 'Kore')).rejects.toMatchObject({ retryAfterMs: null })
  })

  it('wraps other failures as TtsProviderError naming the provider', async () => {
    const client = fakeClient(async () => {
      throw Object.assign(new Error('bad request'), { status: 400 })
    })
    const p = new GeminiTtsProvider({ apiKey: 'k', client, initialIntervalMs: 1 })
    await expect(p.synthesize('Hi.', 'Kore')).rejects.toThrow(TtsProviderError)
    await expect(p.synthesize('Hi.', 'Kore')).rejects.toThrow(/gemini/)
  })

  it('errors clearly when the response carries no audio', async () => {
    const client = fakeClient(async () => ({ candidates: [{ content: { parts: [] } }] }))
    const p = new GeminiTtsProvider({ apiKey: 'k', client, initialIntervalMs: 1 })
    await expect(p.synthesize('Hi.', 'Kore')).rejects.toThrow(/no audio/i)
  })

  it('rejects text beyond its character limit before calling the API', async () => {
    const client = fakeClient(async () => audioResponse([1]))
    const p = new GeminiTtsProvider({ apiKey: 'k', client })
    await expect(p.synthesize('x'.repeat(p.limits.maxChars + 1), 'Kore')).rejects.toThrow(
      /too long/i,
    )
    expect(client.models.generateContent).not.toHaveBeenCalled()
  })

  it('rejects an empty request without calling the API', async () => {
    const client = fakeClient(async () => audioResponse([1]))
    const p = new GeminiTtsProvider({ apiKey: 'k', client })
    await expect(p.synthesize('  ', 'Kore')).rejects.toThrow(/empty/i)
    expect(client.models.generateContent).not.toHaveBeenCalled()
  })

  it('requires an API key', () => {
    expect(() => new GeminiTtsProvider({ apiKey: '' })).toThrow(/api key/i)
  })
})

describe('Gemini responses that are not one perfect part', () => {
  const okResponse = (parts: unknown[]) => ({
    candidates: [{ content: { parts } }],
  })
  const pcmPart = (samples: number[], mimeType = 'audio/L16;codec=pcm;rate=24000') => {
    const buf = new Int16Array(samples)
    const bytes = new Uint8Array(buf.buffer)
    let binary = ''
    for (const b of bytes) binary += String.fromCharCode(b)
    return { inlineData: { data: btoa(binary), mimeType } }
  }

  function provider(response: unknown) {
    return new GeminiTtsProvider({
      apiKey: 'k',
      client: {
        models: { generateContent: async () => response },
      } as never,
    })
  }

  it('concatenates audio split across several parts', async () => {
    // `parts` is an array by contract. Taking only the first stored the chunk
    // TRUNCATED, with no error and status 'ready' - the same silent
    // truncation that cost this book 2% of its words on the other provider,
    // except here nothing checks for it.
    const out = await provider(
      okResponse([pcmPart([1, 2, 3]), pcmPart([4, 5]), pcmPart([6])]),
    ).synthesize('hello', 'Kore')
    expect(Array.from(out.pcm)).toEqual([1, 2, 3, 4, 5, 6])
  })

  it('still handles the ordinary single-part response', async () => {
    const out = await provider(okResponse([pcmPart([7, 8])])).synthesize('hello', 'Kore')
    expect(Array.from(out.pcm)).toEqual([7, 8])
  })

  it('skips parts that carry no audio', async () => {
    const out = await provider(
      okResponse([{ text: 'preamble' }, pcmPart([9]), { inlineData: {} }]),
    ).synthesize('hello', 'Kore')
    expect(Array.from(out.pcm)).toEqual([9])
  })

  it('reads the sample rate the response declares', async () => {
    const out = await provider(
      okResponse([pcmPart([1], 'audio/L16;codec=pcm;rate=16000')]),
    ).synthesize('hello', 'Kore')
    // Hardcoding 24000 here would play a 16kHz chunk 1.5x fast and store a
    // duration that is wrong by the same factor, silently.
    expect(out.sampleRate).toBe(16000)
  })

  it('falls back to 24000 when the response declares nothing', async () => {
    const out = await provider(
      okResponse([{ inlineData: { data: btoa('\x01\x00') } }]),
    ).synthesize('hello', 'Kore')
    expect(out.sampleRate).toBe(24000)
  })
})

describe('Gemini input rejection stays inside the provider error contract', () => {
  const provider = () =>
    new GeminiTtsProvider({
      apiKey: 'k',
      client: { models: { generateContent: async () => ({}) } } as never,
    })

  it('rejects empty text as a TtsProviderError, not a bare Error', async () => {
    // A caller classifying by `instanceof TtsProviderError` missed these two
    // entirely, and Kokoro throws TtsProviderError for the same condition.
    await expect(provider().synthesize('   ', 'Kore')).rejects.toBeInstanceOf(TtsProviderError)
  })

  it('rejects over-long text as a TtsProviderError', async () => {
    await expect(provider().synthesize('x'.repeat(99_999), 'Kore')).rejects.toBeInstanceOf(
      TtsProviderError,
    )
  })
})
