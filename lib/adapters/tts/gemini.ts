import { createHash } from 'node:crypto'
import { GoogleGenAI } from '@google/genai'
import type { TtsProvider, Voice } from './types'
import { QuotaExhaustedError, TtsProviderError } from './types'
import { GEMINI_VOICES, DEFAULT_GEMINI_VOICE } from './voices'
import { AdaptiveLimiter, sharedLimiter } from './limiter'

export const DEFAULT_TTS_MODEL = 'gemini-2.5-flash-preview-tts'
const SAMPLE_RATE = 24000
/** A TTS session is capped at 32k tokens; this stays well inside it. */
const MAX_CHARS = 4500

type GeminiLike = {
  models: { generateContent: (req: unknown) => Promise<unknown> }
}

export function decodePcmBase64(b64: string): Int16Array {
  if (!b64) return new Int16Array(0)
  const binary = atob(b64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  // Copy rather than view: the byte offset is not guaranteed 2-aligned.
  // Also round the length down to a multiple of 2: PCM16 samples are 2
  // bytes each, so a trailing odd byte is an incomplete final sample -
  // drop it rather than let it corrupt (or throw on) the last sample.
  return new Int16Array(bytes.buffer.slice(0, bytes.length - (bytes.length % 2)))
}

function statusOf(err: unknown): number | null {
  if (err && typeof err === 'object' && 'status' in err) {
    const status = (err as { status?: unknown }).status
    if (typeof status === 'number') return status
  }
  return null
}

type RetryInfoDetail = { '@type'?: unknown; retryDelay?: unknown }

/**
 * `@google/genai`'s ApiError carries no `retry-after` header - only a
 * `status` and a `message` that IS the raw JSON error body (or, on the
 * streaming path, embeds it after a `got status: ...` prefix). The wait
 * Google actually wants is buried in `error.details[].retryDelay`, a
 * RetryInfo value like "37s" or "1.5s". This never throws: any unexpected
 * shape (message isn't JSON, no details array, an unparsable retryDelay)
 * yields null and the limiter falls back to blind exponential backoff.
 */
function geminiRetryDelayMs(err: unknown): number | null {
  const message = err instanceof Error ? err.message : null
  if (!message) return null

  const start = message.indexOf('{')
  if (start === -1) return null

  let parsed: unknown
  try {
    parsed = JSON.parse(message.slice(start))
  } catch {
    return null
  }

  const details = (parsed as { error?: { details?: unknown } })?.error?.details
  if (!Array.isArray(details)) return null

  for (const detail of details as RetryInfoDetail[]) {
    const type = detail?.['@type']
    if (typeof type !== 'string' || !type.endsWith('RetryInfo')) continue
    const retryDelay = detail.retryDelay
    if (typeof retryDelay !== 'string') continue
    const match = /^(\d+(?:\.\d+)?)s$/.exec(retryDelay)
    if (match) return Math.round(parseFloat(match[1]) * 1000)
  }
  return null
}

/**
 * The sample rate the response says it is, not the one we hope for.
 *
 * Gemini returns a mimeType like `audio/L16;codec=pcm;rate=24000`. Ignoring
 * it and hardcoding 24000 means a model variant that ever emits 16kHz would
 * be encoded and played 1.5x fast, with every stored duration wrong, and
 * nothing anywhere would report an error.
 */
export function rateFromMimeType(mimeType: unknown, fallback: number): number {
  if (typeof mimeType !== 'string') return fallback
  const match = /(?:^|;)\s*rate=(\d+)/i.exec(mimeType)
  if (!match) return fallback
  const rate = Number(match[1])
  return Number.isFinite(rate) && rate > 0 ? rate : fallback
}

type AudioPart = { inlineData?: { data?: string; mimeType?: string } }

/**
 * EVERY inlineData part, concatenated - not just the first.
 *
 * `parts` is an array by contract, and the sibling function in
 * lib/adapters/normalizer/gemini.ts already joins across all of them. Taking
 * one element from a list the API defines as a list means that if a response
 * ever splits audio across two parts, the chunk is stored TRUNCATED with no
 * error, no log, and status 'ready' - which is exactly the silent truncation
 * that cost this book 2% of its words on the Kokoro path, except here there
 * is no cap check to catch it.
 */
function extractAudio(response: unknown): { data: string[]; mimeType: unknown } | null {
  const parts = (
    response as { candidates?: { content?: { parts?: AudioPart[] } }[] }
  )?.candidates?.[0]?.content?.parts
  if (!parts) return null
  const data: string[] = []
  let mimeType: unknown = null
  for (const part of parts) {
    const chunk = part?.inlineData?.data
    if (typeof chunk === 'string' && chunk.length > 0) {
      data.push(chunk)
      if (mimeType === null) mimeType = part?.inlineData?.mimeType
    }
  }
  return data.length > 0 ? { data, mimeType } : null
}

/** Joins decoded PCM16 runs. Decoded then joined, never concatenated as
 *  base64: each part is independently padded, so gluing the strings first
 *  would decode to garbage at every seam. */
export function joinPcm(runs: Int16Array[]): Int16Array {
  if (runs.length === 1) return runs[0]
  const total = runs.reduce((sum, r) => sum + r.length, 0)
  const out = new Int16Array(total)
  let offset = 0
  for (const run of runs) {
    out.set(run, offset)
    offset += run.length
  }
  return out
}

export class GeminiTtsProvider implements TtsProvider {
  readonly id = 'gemini'
  readonly runsIn = 'server' as const
  readonly canPersist = true
  readonly limits = { maxChars: MAX_CHARS, rpm: null }

  private readonly client: GeminiLike
  private readonly model: string
  private readonly limiter: AdaptiveLimiter

  constructor(opts: {
    apiKey: string
    model?: string
    client?: GeminiLike
    maxAttempts?: number
    initialIntervalMs?: number
  }) {
    if (!opts.client && !opts.apiKey) {
      throw new Error('A Gemini API key is required for text-to-speech')
    }
    this.client =
      opts.client ?? (new GoogleGenAI({ apiKey: opts.apiKey }) as unknown as GeminiLike)
    this.model = opts.model ?? process.env.GEMINI_TTS_MODEL ?? DEFAULT_TTS_MODEL

    // Providers are constructed per HTTP request and each request
    // synthesizes exactly one chunk, so a per-instance limiter would
    // relearn the sustainable rate from scratch on every one of a book's
    // ~448 requests. Share one limiter per (model, API key) across
    // instances instead - hashed so no key material ends up as a map key,
    // and keyed per-key because quota is scoped per API key.
    const fingerprint = createHash('sha256').update(opts.apiKey ?? '').digest('hex').slice(0, 12)
    this.limiter = sharedLimiter(`${this.model}:${fingerprint}`, {
      initialIntervalMs: opts.initialIntervalMs ?? 1000,
      minIntervalMs: 250,
      maxIntervalMs: 60000,
      maxAttempts: opts.maxAttempts ?? 4,
      isRateLimit: (err) => statusOf(err) === 429,
      retryAfterOf: (err) => geminiRetryDelayMs(err),
    })
  }

  async voices(): Promise<Voice[]> {
    return GEMINI_VOICES
  }

  async synthesize(
    text: string,
    voiceId: string,
    // Accepted for interface conformance; the Gemini path is one HTTP
    // request per chunk, with no segment loop to interrupt.
    _signal?: AbortSignal,
  ): Promise<{ pcm: Int16Array; sampleRate: number }> {
    // TtsProviderError, not a bare Error. These two sat outside the try
    // below, whose comment promises that every failure out of synthesize is
    // one of the two declared types - so a caller classifying by
    // `instanceof TtsProviderError` missed exactly these, and the Kokoro
    // provider throws TtsProviderError for the identical condition. The two
    // adapters were violating the shared interface in opposite directions.
    if (!text.trim()) {
      throw new TtsProviderError(this.id, 'Cannot synthesize empty text')
    }
    if (text.length > MAX_CHARS) {
      throw new TtsProviderError(
        this.id,
        `Text too long for one request: ${text.length} characters exceeds ${MAX_CHARS}`,
      )
    }

    const voiceName = voiceId || DEFAULT_GEMINI_VOICE

    try {
      const response = await this.limiter.run(() =>
        this.client.models.generateContent({
          model: this.model,
          contents: [{ parts: [{ text }] }],
          config: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: { prebuiltVoiceConfig: { voiceName } },
            },
          },
        }),
      )

      const audio = extractAudio(response)
      if (!audio) {
        throw new TtsProviderError(this.id, 'gemini returned no audio for this chunk')
      }

      // Decoding can throw too (a malformed base64 payload throws a raw
      // DOMException out of atob) - keep it inside this try so every
      // failure out of synthesize surfaces as one of our two declared
      // error types, never a bare platform error.
      return {
        pcm: joinPcm(audio.data.map(decodePcmBase64)),
        sampleRate: rateFromMimeType(audio.mimeType, SAMPLE_RATE),
      }
    } catch (err) {
      if (err instanceof QuotaExhaustedError || err instanceof TtsProviderError) throw err
      throw new TtsProviderError(
        this.id,
        `gemini synthesis failed: ${err instanceof Error ? err.message : String(err)}`,
      )
    }
  }
}
