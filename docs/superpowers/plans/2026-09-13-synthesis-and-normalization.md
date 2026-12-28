# Synthesis & Normalization Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn stored chunks into playable audio — normalize each chunk's text for speech, synthesize it through a pluggable TTS provider, encode it to MP3, store it as a rendition, and drive the whole book from the browser.

**Architecture:** Two new adapter interfaces (`TtsProvider`, `TextNormalizer`) join the existing storage adapter behind `getAdapters()`. Providers return raw PCM and never encode — MP3 transcoding, storage, and rendition caching live once in shared pipeline code, so adding a provider later touches nothing downstream. Because free-tier quota is the binding constraint, the rate limiter *adapts* to 429 responses rather than pacing against a fixed RPM, and quota exhaustion is a resumable book state rather than an error.

**Tech Stack:** `@google/genai` 2.22, `@breezystack/lamejs` 1.2.7 (MP3), Drizzle/Postgres, Next.js App Router, Vitest.

**Spec:** `docs/superpowers/specs/2026-09-12-epub-to-audiobook-design.md` (sections 7 and 8; phasing from section 15)

**Prior decisions:** `docs/superpowers/decisions-foundation-and-ingestion.md` records 43 rulings from phase 1. The ones that bind this plan are restated inline where they apply.

## Global Constraints

- **EPUB only.** PDF support is an explicit non-goal.
- **Providers return raw PCM plus a sample rate, never an encoded file.** Encoding, storage and caching are shared pipeline code (spec §8.1).
- **MP3 at 64 kbps mono is mandatory, not an optimization.** Raw PCM is ~2.9 MB/minute; a 10-hour book would be ~1.7 GB against Supabase's 1 GB free tier. At 64 kbps the same book is ~28 MB (spec §8.3).
- **Normalization length guardrail: 70%.** A response shorter than 70% of its input is rejected and retried once, then falls back to raw text (spec §7).
- **Quota exhaustion is an expected state, not an error.** The book parks in `quota_exhausted` and resumes with no repeated work (spec §8.4).
- **Renditions are keyed `(chunkId, providerId, voiceId)`** so switching voice never re-runs the LLM pass and switching back is free (spec §3).
- Database is plain Postgres. No Supabase-specific SQL, extensions, or RLS.
- All book, chapter, chunk, and rendition queries are scoped by `userId`.
- Adapters are selected by environment variables only. No manual mode flag.
- Misconfigured adapters fail fast at boot with a specific message.

## Inherited facts that will bite you if forgotten

- **vitest does NOT load `.env`.** `vitest.config.ts` loads it explicitly via `loadEnv(mode, process.cwd(), '')` imported from **`vite`** (not `vitest/config`, which does not re-export it). Break that and the database integration tests skip while still reporting green.
- **There is no middleware.** Per-handler `requireUserId()` (API, throws) and `requireUserIdOrRedirect()` (pages, redirects) are the only protection, and `app/__tests__/auth-coverage.test.ts` FAILS if a new route or page ships without one. Every route in this plan must satisfy it.
- **`isUnauthorized(err)`** in `lib/api/validation.ts` distinguishes a real auth failure from an incidental error; auth catches return 401 only for it, 500 otherwise.
- **`NotFoundError`** is exported from `lib/pipeline/ingest.ts` and matched with `instanceof` for 404s. Do not go back to message-sniffing.
- `chunks.sentenceOffsets` are relative to that chunk's own text; `charStart`/`charEnd` index into *cleaned* chapter text that is never persisted.

## One deliberate omission from the spec

Spec §8.3 describes wrapping the returned PCM in a 44-byte WAV header before transcoding. **This plan skips that step**, because `lamejs` consumes an `Int16Array` of PCM directly — a WAV container would be built and immediately thrown away. MP3 is itself a playable container, so the spec's underlying requirement (raw PCM is not playable as-is) is still satisfied. If a later plan needs a WAV export, add it then with a real consumer.

## Real-book baseline (measured, not estimated)

One 79,990-word book produced **448 chunks / 451k characters**, averaging 179 words. That is **448 TTS requests for a single book**, and free-tier limits are per-request, so per-request overhead dominates. 17 chunks are under 50 words — chapter title pages legitimately become tiny chunks, which is correct (it announces the chapter). Design for many small requests, not a few large ones.

---

### Task 1: MP3 encoding

**Files:**
- Modify: `package.json` (add `@breezystack/lamejs`)
- Create: `lib/audio/mp3.ts`
- Test: `lib/audio/__tests__/mp3.test.ts`

**Interfaces:**
- Consumes: nothing
- Produces: `encodeMp3(pcm: Int16Array, sampleRate: number, kbps?: number): Uint8Array` (default 64), `durationMs(sampleCount: number, sampleRate: number): number`

Use **`@breezystack/lamejs`**, not the bare `lamejs` package. The original was last published in 2022, ships no TypeScript types, and has no ESM build; the fork is maintained, typed, and bundler-friendly. Pure JavaScript either way, so it runs identically on Vercel and on the Pi with no native ffmpeg.

- [ ] **Step 1: Install the encoder**

```bash
npm install @breezystack/lamejs@^1.2.7
```

- [ ] **Step 2: Write the failing test**

`lib/audio/__tests__/mp3.test.ts`:
```ts
import { describe, it, expect } from 'vitest'
import { encodeMp3, durationMs } from '../mp3'

// One second of a 440 Hz tone at 24 kHz — real signal, not silence, so the
// encoder cannot trivially collapse it.
function tone(seconds: number, sampleRate = 24000): Int16Array {
  const pcm = new Int16Array(Math.floor(seconds * sampleRate))
  for (let i = 0; i < pcm.length; i += 1) {
    pcm[i] = Math.round(Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 12000)
  }
  return pcm
}

describe('durationMs', () => {
  it('converts sample count to milliseconds', () => {
    expect(durationMs(24000, 24000)).toBe(1000)
    expect(durationMs(12000, 24000)).toBe(500)
    expect(durationMs(0, 24000)).toBe(0)
  })
})

describe('encodeMp3', () => {
  it('produces a non-empty buffer with an MPEG frame sync', () => {
    const mp3 = encodeMp3(tone(1), 24000)
    expect(mp3.length).toBeGreaterThan(0)
    // Every MPEG audio frame starts with 11 set sync bits.
    expect(mp3[0]).toBe(0xff)
    expect(mp3[1] & 0xe0).toBe(0xe0)
  })

  it('compresses substantially versus raw PCM', () => {
    const pcm = tone(1)
    const mp3 = encodeMp3(pcm, 24000)
    expect(mp3.length).toBeLessThan(pcm.length * 2 * 0.25)
  })

  it('scales roughly linearly with duration', () => {
    const one = encodeMp3(tone(1), 24000).length
    const two = encodeMp3(tone(2), 24000).length
    expect(two).toBeGreaterThan(one * 1.5)
    expect(two).toBeLessThan(one * 2.5)
  })

  it('honours the bitrate argument', () => {
    const low = encodeMp3(tone(2), 24000, 32).length
    const high = encodeMp3(tone(2), 24000, 128).length
    expect(high).toBeGreaterThan(low)
  })

  it('handles empty input without throwing', () => {
    expect(() => encodeMp3(new Int16Array(0), 24000)).not.toThrow()
  })

  it('handles a buffer shorter than one encoder block', () => {
    const mp3 = encodeMp3(tone(0.01), 24000)
    expect(mp3.length).toBeGreaterThanOrEqual(0)
  })
})
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npx vitest run lib/audio/__tests__/mp3.test.ts`
Expected: FAIL — cannot resolve `../mp3`.

- [ ] **Step 4: Write the implementation**

`lib/audio/mp3.ts`:
```ts
import { Mp3Encoder } from '@breezystack/lamejs'

const SAMPLES_PER_BLOCK = 1152 // one MPEG frame
const DEFAULT_KBPS = 64

export function durationMs(sampleCount: number, sampleRate: number): number {
  return Math.round((sampleCount / sampleRate) * 1000)
}

export function encodeMp3(
  pcm: Int16Array,
  sampleRate: number,
  kbps: number = DEFAULT_KBPS,
): Uint8Array {
  const encoder = new Mp3Encoder(1, sampleRate, kbps)
  const blocks: Uint8Array[] = []

  for (let offset = 0; offset < pcm.length; offset += SAMPLES_PER_BLOCK) {
    const block = pcm.subarray(offset, offset + SAMPLES_PER_BLOCK)
    const encoded = encoder.encodeBuffer(block)
    if (encoded.length > 0) blocks.push(new Uint8Array(encoded))
  }

  const tail = encoder.flush()
  if (tail.length > 0) blocks.push(new Uint8Array(tail))

  const total = blocks.reduce((sum, b) => sum + b.length, 0)
  const out = new Uint8Array(total)
  let cursor = 0
  for (const block of blocks) {
    out.set(block, cursor)
    cursor += block.length
  }
  return out
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npx vitest run lib/audio/__tests__/mp3.test.ts`
Expected: PASS, 9 tests.

If the import fails because the package exports differently than expected, inspect `node_modules/@breezystack/lamejs/type.d.ts` and adjust the import form only — do not switch to the unmaintained `lamejs`.

- [ ] **Step 6: Commit**

```bash
git add package.json package-lock.json lib/audio/mp3.ts lib/audio/__tests__/mp3.test.ts
git commit -m "feat: encode PCM to MP3 at 64kbps mono"
```

---

### Task 2: TTS provider interface, voice catalog, and mock

**Files:**
- Create: `lib/adapters/tts/types.ts`, `lib/adapters/tts/voices.ts`, `lib/adapters/tts/mock.ts`
- Test: `lib/adapters/tts/__tests__/mock.test.ts`

**Interfaces:**
- Consumes: nothing
- Produces:
```ts
type Voice = { id: string; name: string; description: string }
interface TtsProvider {
  id: string
  voices(): Promise<Voice[]>
  synthesize(text: string, voiceId: string): Promise<{ pcm: Int16Array; sampleRate: number }>
  runsIn: 'server' | 'browser' | 'both'
  canPersist: boolean
  limits: { maxChars: number; rpm: number | null }
}
class MockTtsProvider implements TtsProvider
class QuotaExhaustedError extends Error
class TtsProviderError extends Error
```

The mock is what makes the whole pipeline testable with no API key and no network — every later task's tests depend on it, so it must produce *deterministic* audio whose length is a function of the input text.

- [ ] **Step 1: Write the failing test**

`lib/adapters/tts/__tests__/mock.test.ts`:
```ts
import { describe, it, expect } from 'vitest'
import { MockTtsProvider } from '../mock'

describe('MockTtsProvider', () => {
  const provider = new MockTtsProvider()

  it('identifies itself and its capabilities', () => {
    expect(provider.id).toBe('mock')
    expect(provider.canPersist).toBe(true)
    expect(provider.runsIn).toBe('both')
    expect(provider.limits.maxChars).toBeGreaterThan(0)
  })

  it('offers at least one voice', async () => {
    const voices = await provider.voices()
    expect(voices.length).toBeGreaterThan(0)
    expect(voices[0]).toHaveProperty('id')
    expect(voices[0]).toHaveProperty('description')
  })

  it('returns PCM at a declared sample rate', async () => {
    const { pcm, sampleRate } = await provider.synthesize('Hello there.', 'test')
    expect(pcm).toBeInstanceOf(Int16Array)
    expect(pcm.length).toBeGreaterThan(0)
    expect(sampleRate).toBe(24000)
  })

  it('is deterministic for the same input', async () => {
    const a = await provider.synthesize('Same text.', 'test')
    const b = await provider.synthesize('Same text.', 'test')
    expect(Array.from(a.pcm)).toEqual(Array.from(b.pcm))
  })

  it('varies with the text', async () => {
    const a = await provider.synthesize('One.', 'test')
    const b = await provider.synthesize('Two.', 'test')
    expect(Array.from(a.pcm)).not.toEqual(Array.from(b.pcm))
  })

  it('produces longer audio for longer text', async () => {
    const short = await provider.synthesize('Hi.', 'test')
    const long = await provider.synthesize('Hi. '.repeat(50), 'test')
    expect(long.pcm.length).toBeGreaterThan(short.pcm.length)
  })

  it('rejects text beyond its declared limit', async () => {
    const tooLong = 'x'.repeat(provider.limits.maxChars + 1)
    await expect(provider.synthesize(tooLong, 'test')).rejects.toThrow(/too long/i)
  })

  it('rejects empty text', async () => {
    await expect(provider.synthesize('   ', 'test')).rejects.toThrow(/empty/i)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/adapters/tts/__tests__/mock.test.ts`
Expected: FAIL — cannot resolve `../mock`.

- [ ] **Step 3: Write the interface and error types**

`lib/adapters/tts/types.ts`:
```ts
export type Voice = {
  id: string
  name: string
  description: string
}

export interface TtsProvider {
  id: string
  voices(): Promise<Voice[]>
  /** Returns RAW PCM. Encoding, storage and caching are the pipeline's job. */
  synthesize(
    text: string,
    voiceId: string,
  ): Promise<{ pcm: Int16Array; sampleRate: number }>
  runsIn: 'server' | 'browser' | 'both'
  canPersist: boolean
  limits: { maxChars: number; rpm: number | null }
}

/** Daily or per-minute quota is gone. The book parks and resumes later. */
export class QuotaExhaustedError extends Error {
  constructor(
    message = 'TTS quota exhausted',
    readonly retryAfterMs: number | null = null,
  ) {
    super(message)
    this.name = 'QuotaExhaustedError'
  }
}

/** Any other provider failure, with the provider named for diagnosis. */
export class TtsProviderError extends Error {
  constructor(
    readonly providerId: string,
    message: string,
  ) {
    super(message)
    this.name = 'TtsProviderError'
  }
}
```

- [ ] **Step 4: Write the voice catalog**

`lib/adapters/tts/voices.ts`:
```ts
import type { Voice } from './types'

/**
 * Gemini's prebuilt voices. Descriptions are what the UI shows in the
 * selector, so they describe tone rather than restating the name.
 */
export const GEMINI_VOICES: Voice[] = [
  { id: 'Zephyr', name: 'Zephyr', description: 'Bright' },
  { id: 'Puck', name: 'Puck', description: 'Upbeat' },
  { id: 'Charon', name: 'Charon', description: 'Informative' },
  { id: 'Kore', name: 'Kore', description: 'Firm' },
  { id: 'Fenrir', name: 'Fenrir', description: 'Excitable' },
  { id: 'Leda', name: 'Leda', description: 'Youthful' },
  { id: 'Orus', name: 'Orus', description: 'Firm' },
  { id: 'Aoede', name: 'Aoede', description: 'Breezy' },
  { id: 'Callirrhoe', name: 'Callirrhoe', description: 'Easy-going' },
  { id: 'Autonoe', name: 'Autonoe', description: 'Bright' },
  { id: 'Enceladus', name: 'Enceladus', description: 'Breathy' },
  { id: 'Iapetus', name: 'Iapetus', description: 'Clear' },
  { id: 'Umbriel', name: 'Umbriel', description: 'Easy-going' },
  { id: 'Algieba', name: 'Algieba', description: 'Smooth' },
  { id: 'Despina', name: 'Despina', description: 'Smooth' },
  { id: 'Erinome', name: 'Erinome', description: 'Clear' },
  { id: 'Algenib', name: 'Algenib', description: 'Gravelly' },
  { id: 'Rasalgethi', name: 'Rasalgethi', description: 'Informative' },
  { id: 'Laomedeia', name: 'Laomedeia', description: 'Upbeat' },
  { id: 'Achernar', name: 'Achernar', description: 'Soft' },
  { id: 'Alnilam', name: 'Alnilam', description: 'Firm' },
  { id: 'Schedar', name: 'Schedar', description: 'Even' },
  { id: 'Gacrux', name: 'Gacrux', description: 'Mature' },
  { id: 'Pulcherrima', name: 'Pulcherrima', description: 'Forward' },
  { id: 'Achird', name: 'Achird', description: 'Friendly' },
  { id: 'Zubenelgenubi', name: 'Zubenelgenubi', description: 'Casual' },
  { id: 'Vindemiatrix', name: 'Vindemiatrix', description: 'Gentle' },
  { id: 'Sadachbia', name: 'Sadachbia', description: 'Lively' },
  { id: 'Sadaltager', name: 'Sadaltager', description: 'Knowledgeable' },
  { id: 'Sulafat', name: 'Sulafat', description: 'Warm' },
]

export const DEFAULT_GEMINI_VOICE = 'Kore'
```

- [ ] **Step 5: Write the mock provider**

`lib/adapters/tts/mock.ts`:
```ts
import type { TtsProvider, Voice } from './types'

const SAMPLE_RATE = 24000
const MAX_CHARS = 5000
/** Rough narration pace, so mock durations resemble real ones. */
const SAMPLES_PER_CHAR = 900

/** Deterministic 32-bit hash, so identical text yields identical audio. */
function hash(text: string): number {
  let h = 2166136261
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

export class MockTtsProvider implements TtsProvider {
  readonly id = 'mock'
  readonly runsIn = 'both' as const
  readonly canPersist = true
  readonly limits = { maxChars: MAX_CHARS, rpm: null }

  async voices(): Promise<Voice[]> {
    return [
      { id: 'test', name: 'Test Voice', description: 'Deterministic test tone' },
      { id: 'test-alt', name: 'Alternate Test Voice', description: 'A second tone' },
    ]
  }

  async synthesize(
    text: string,
    voiceId: string,
  ): Promise<{ pcm: Int16Array; sampleRate: number }> {
    if (!text.trim()) throw new Error('Cannot synthesize empty text')
    if (text.length > MAX_CHARS) {
      throw new Error(
        `Text too long for the mock provider: ${text.length} exceeds ${MAX_CHARS}`,
      )
    }

    const seed = hash(`${voiceId}:${text}`)
    const frequency = 200 + (seed % 300)
    const length = text.length * SAMPLES_PER_CHAR
    const pcm = new Int16Array(length)
    for (let i = 0; i < length; i += 1) {
      pcm[i] = Math.round(
        Math.sin((2 * Math.PI * frequency * i) / SAMPLE_RATE) * 8000,
      )
    }
    return { pcm, sampleRate: SAMPLE_RATE }
  }
}
```

- [ ] **Step 6: Run test to verify it passes**

Run: `npx vitest run lib/adapters/tts/__tests__/mock.test.ts`
Expected: PASS, 8 tests.

- [ ] **Step 7: Commit**

```bash
git add lib/adapters/tts package.json
git commit -m "feat: add TTS provider interface with voice catalog and mock"
```

---

### Task 3: Adaptive rate limiter

**Files:**
- Create: `lib/adapters/tts/limiter.ts`
- Test: `lib/adapters/tts/__tests__/limiter.test.ts`

**Interfaces:**
- Consumes: `QuotaExhaustedError` from Task 2
- Produces: `class AdaptiveLimiter` with `run<T>(fn: () => Promise<T>): Promise<T>`, `intervalMs: number`, and `reset(): void`; plus `parseRetryAfterMs(header: string | null, now?: number): number | null`

**Google no longer publishes static free-tier rate-limit tables** — they direct you to AI Studio. So this limiter must *discover* the sustainable rate from 429 responses rather than pace against a hardcoded RPM. It slows down multiplicatively on a 429 and speeds up gradually on sustained success.

Tests use fake timers; the implementation must therefore await real promises rather than busy-wait.

- [ ] **Step 1: Write the failing test**

`lib/adapters/tts/__tests__/limiter.test.ts`:
```ts
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { AdaptiveLimiter, parseRetryAfterMs } from '../limiter'
import { QuotaExhaustedError } from '../types'

class Rejection extends Error {
  constructor(readonly status: number, readonly retryAfter: string | null = null) {
    super(`HTTP ${status}`)
  }
}

const isRateLimit = (err: unknown) => err instanceof Rejection && err.status === 429
const retryAfterOf = (err: unknown) =>
  err instanceof Rejection ? parseRetryAfterMs(err.retryAfter) : null

function makeLimiter(overrides = {}) {
  return new AdaptiveLimiter({
    initialIntervalMs: 100,
    minIntervalMs: 50,
    maxIntervalMs: 2000,
    maxAttempts: 3,
    isRateLimit,
    retryAfterOf,
    ...overrides,
  })
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('parseRetryAfterMs', () => {
  it('reads delay-seconds', () => {
    expect(parseRetryAfterMs('30')).toBe(30000)
  })

  it('reads an HTTP date', () => {
    const now = Date.parse('2026-01-01T00:00:00Z')
    const later = new Date(now + 45000).toUTCString()
    expect(parseRetryAfterMs(later, now)).toBe(45000)
  })

  it('returns null for missing or unparseable values', () => {
    expect(parseRetryAfterMs(null)).toBeNull()
    expect(parseRetryAfterMs('soon')).toBeNull()
  })

  it('never returns a negative delay', () => {
    const now = Date.parse('2026-01-01T00:00:00Z')
    const past = new Date(now - 60000).toUTCString()
    expect(parseRetryAfterMs(past, now)).toBe(0)
  })
})

describe('AdaptiveLimiter', () => {
  it('passes a successful result straight through', async () => {
    const limiter = makeLimiter()
    const promise = limiter.run(async () => 'ok')
    await vi.runAllTimersAsync()
    await expect(promise).resolves.toBe('ok')
  })

  it('retries a rate-limited call and succeeds', async () => {
    const limiter = makeLimiter()
    let calls = 0
    const promise = limiter.run(async () => {
      calls += 1
      if (calls === 1) throw new Rejection(429)
      return 'ok'
    })
    await vi.runAllTimersAsync()
    await expect(promise).resolves.toBe('ok')
    expect(calls).toBe(2)
  })

  it('slows down after a rate limit', async () => {
    const limiter = makeLimiter()
    const before = limiter.intervalMs
    const promise = limiter.run(async () => {
      throw new Rejection(429)
    })
    await vi.runAllTimersAsync()
    await expect(promise).rejects.toThrow(QuotaExhaustedError)
    expect(limiter.intervalMs).toBeGreaterThan(before)
  })

  it('gives up as QuotaExhaustedError after maxAttempts', async () => {
    const limiter = makeLimiter({ maxAttempts: 2 })
    let calls = 0
    const promise = limiter.run(async () => {
      calls += 1
      throw new Rejection(429)
    })
    await vi.runAllTimersAsync()
    await expect(promise).rejects.toThrow(QuotaExhaustedError)
    expect(calls).toBe(2)
  })

  it('does not retry a non-rate-limit error', async () => {
    const limiter = makeLimiter()
    let calls = 0
    const promise = limiter.run(async () => {
      calls += 1
      throw new Rejection(400)
    })
    await vi.runAllTimersAsync()
    await expect(promise).rejects.toThrow(/HTTP 400/)
    expect(calls).toBe(1)
  })

  it('speeds up again after sustained success', async () => {
    const limiter = makeLimiter()
    const slowed = limiter.run(async () => {
      throw new Rejection(429)
    })
    await vi.runAllTimersAsync()
    await expect(slowed).rejects.toThrow(QuotaExhaustedError)
    const penalised = limiter.intervalMs

    for (let i = 0; i < 10; i += 1) {
      const ok = limiter.run(async () => 'ok')
      await vi.runAllTimersAsync()
      await ok
    }
    expect(limiter.intervalMs).toBeLessThan(penalised)
  })

  it('never drops below the floor or rises above the ceiling', async () => {
    const limiter = makeLimiter({ minIntervalMs: 80, maxIntervalMs: 200 })
    for (let i = 0; i < 20; i += 1) {
      const ok = limiter.run(async () => 'ok')
      await vi.runAllTimersAsync()
      await ok
    }
    expect(limiter.intervalMs).toBeGreaterThanOrEqual(80)

    for (let i = 0; i < 5; i += 1) {
      const bad = limiter.run(async () => {
        throw new Rejection(429)
      })
      await vi.runAllTimersAsync()
      await expect(bad).rejects.toThrow(QuotaExhaustedError)
    }
    expect(limiter.intervalMs).toBeLessThanOrEqual(200)
  })

  it('reset returns it to the initial interval', async () => {
    const limiter = makeLimiter()
    const bad = limiter.run(async () => {
      throw new Rejection(429)
    })
    await vi.runAllTimersAsync()
    await expect(bad).rejects.toThrow(QuotaExhaustedError)
    limiter.reset()
    expect(limiter.intervalMs).toBe(100)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/adapters/tts/__tests__/limiter.test.ts`
Expected: FAIL — cannot resolve `../limiter`.

- [ ] **Step 3: Write the implementation**

`lib/adapters/tts/limiter.ts`:
```ts
import { QuotaExhaustedError } from './types'

export type LimiterOptions = {
  initialIntervalMs: number
  minIntervalMs: number
  maxIntervalMs: number
  maxAttempts: number
  isRateLimit: (err: unknown) => boolean
  retryAfterOf: (err: unknown) => number | null
}

const SPEEDUP_AFTER_SUCCESSES = 5
const SLOWDOWN_FACTOR = 2
const SPEEDUP_FACTOR = 0.8

export function parseRetryAfterMs(
  header: string | null,
  now: number = Date.now(),
): number | null {
  if (!header) return null
  const seconds = Number(header)
  if (Number.isFinite(seconds)) return Math.max(0, Math.round(seconds * 1000))
  const at = Date.parse(header)
  if (Number.isNaN(at)) return null
  return Math.max(0, at - now)
}

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms))

export class AdaptiveLimiter {
  private current: number
  private successes = 0
  private nextAllowedAt = 0

  constructor(private readonly options: LimiterOptions) {
    this.current = options.initialIntervalMs
  }

  get intervalMs(): number {
    return this.current
  }

  reset(): void {
    this.current = this.options.initialIntervalMs
    this.successes = 0
    this.nextAllowedAt = 0
  }

  private slowDown(retryAfterMs: number | null): void {
    const widened = this.current * SLOWDOWN_FACTOR
    const target = retryAfterMs !== null ? Math.max(widened, retryAfterMs) : widened
    this.current = Math.min(this.options.maxIntervalMs, target)
    this.successes = 0
  }

  private speedUp(): void {
    this.successes += 1
    if (this.successes < SPEEDUP_AFTER_SUCCESSES) return
    this.successes = 0
    this.current = Math.max(this.options.minIntervalMs, this.current * SPEEDUP_FACTOR)
  }

  private async pace(): Promise<void> {
    const wait = this.nextAllowedAt - Date.now()
    if (wait > 0) await sleep(wait)
    this.nextAllowedAt = Date.now() + this.current
  }

  async run<T>(fn: () => Promise<T>): Promise<T> {
    let lastRetryAfter: number | null = null

    for (let attempt = 1; attempt <= this.options.maxAttempts; attempt += 1) {
      await this.pace()
      try {
        const result = await fn()
        this.speedUp()
        return result
      } catch (err) {
        if (!this.options.isRateLimit(err)) throw err

        lastRetryAfter = this.options.retryAfterOf(err)
        this.slowDown(lastRetryAfter)

        if (attempt < this.options.maxAttempts) {
          // Full jitter, so concurrent callers do not retry in lockstep.
          await sleep(Math.random() * this.current)
        }
      }
    }

    throw new QuotaExhaustedError(
      'TTS quota exhausted after repeated rate limiting',
      lastRetryAfter,
    )
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run lib/adapters/tts/__tests__/limiter.test.ts`
Expected: PASS, 13 tests.

- [ ] **Step 5: Commit**

```bash
git add lib/adapters/tts/limiter.ts lib/adapters/tts/__tests__/limiter.test.ts
git commit -m "feat: add adaptive rate limiter that learns from 429 responses"
```

---

### Task 4: Gemini TTS provider

**Files:**
- Modify: `package.json` (add `@google/genai`)
- Create: `lib/adapters/tts/gemini.ts`
- Test: `lib/adapters/tts/__tests__/gemini.test.ts`

**Interfaces:**
- Consumes: `TtsProvider`, `Voice`, `QuotaExhaustedError`, `TtsProviderError` (Task 2); `GEMINI_VOICES`, `DEFAULT_GEMINI_VOICE` (Task 2); `AdaptiveLimiter`, `parseRetryAfterMs` (Task 3)
- Produces: `class GeminiTtsProvider implements TtsProvider` with constructor `(opts: { apiKey: string; model?: string; client?: GeminiLike })`, and `decodePcmBase64(b64: string): Int16Array`

**The model ID must be configurable.** A newer `gemini-3.1-flash-tts-preview` exists alongside `gemini-2.5-flash-preview-tts`, and preview model names change. Default from `GEMINI_TTS_MODEL`, falling back to a constant.

The constructor accepts an optional `client` so tests can inject a fake — never call the real API in tests.

- [ ] **Step 1: Install the SDK**

```bash
npm install @google/genai@^2.22.0
```

- [ ] **Step 2: Write the failing test**

`lib/adapters/tts/__tests__/gemini.test.ts`:
```ts
import { describe, it, expect, vi } from 'vitest'
import { GeminiTtsProvider, decodePcmBase64 } from '../gemini'
import { QuotaExhaustedError, TtsProviderError } from '../types'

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

    const call = client.models.generateContent.mock.calls[0][0]
    expect(call.model).toBe('test-model')
    expect(JSON.stringify(call.contents)).toContain('Hello.')
    expect(call.config.responseModalities).toEqual(['AUDIO'])
    expect(call.config.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName).toBe('Puck')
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
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npx vitest run lib/adapters/tts/__tests__/gemini.test.ts`
Expected: FAIL — cannot resolve `../gemini`.

- [ ] **Step 4: Write the implementation**

`lib/adapters/tts/gemini.ts`:
```ts
import { GoogleGenAI } from '@google/genai'
import type { TtsProvider, Voice } from './types'
import { QuotaExhaustedError, TtsProviderError } from './types'
import { GEMINI_VOICES, DEFAULT_GEMINI_VOICE } from './voices'
import { AdaptiveLimiter, parseRetryAfterMs } from './limiter'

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
  return new Int16Array(bytes.buffer.slice(0, bytes.length - (bytes.length % 2)))
}

function statusOf(err: unknown): number | null {
  if (err && typeof err === 'object' && 'status' in err) {
    const status = (err as { status?: unknown }).status
    if (typeof status === 'number') return status
  }
  return null
}

function headerRetryAfter(err: unknown): string | null {
  if (err && typeof err === 'object' && 'headers' in err) {
    const headers = (err as { headers?: unknown }).headers
    if (headers && typeof headers === 'object' && 'retry-after' in headers) {
      const value = (headers as Record<string, unknown>)['retry-after']
      if (typeof value === 'string') return value
    }
  }
  return null
}

function extractAudio(response: unknown): string | null {
  const parts = (
    response as {
      candidates?: { content?: { parts?: { inlineData?: { data?: string } }[] } }[]
    }
  )?.candidates?.[0]?.content?.parts
  if (!parts) return null
  for (const part of parts) {
    const data = part?.inlineData?.data
    if (typeof data === 'string' && data.length > 0) return data
  }
  return null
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
    this.limiter = new AdaptiveLimiter({
      initialIntervalMs: opts.initialIntervalMs ?? 1000,
      minIntervalMs: 250,
      maxIntervalMs: 60000,
      maxAttempts: opts.maxAttempts ?? 4,
      isRateLimit: (err) => statusOf(err) === 429,
      retryAfterOf: (err) => parseRetryAfterMs(headerRetryAfter(err)),
    })
  }

  async voices(): Promise<Voice[]> {
    return GEMINI_VOICES
  }

  async synthesize(
    text: string,
    voiceId: string,
  ): Promise<{ pcm: Int16Array; sampleRate: number }> {
    if (!text.trim()) throw new Error('Cannot synthesize empty text')
    if (text.length > MAX_CHARS) {
      throw new Error(
        `Text too long for one request: ${text.length} characters exceeds ${MAX_CHARS}`,
      )
    }

    const voiceName = voiceId || DEFAULT_GEMINI_VOICE

    let response: unknown
    try {
      response = await this.limiter.run(() =>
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
    } catch (err) {
      if (err instanceof QuotaExhaustedError) throw err
      throw new TtsProviderError(
        this.id,
        `gemini synthesis failed: ${err instanceof Error ? err.message : String(err)}`,
      )
    }

    const data = extractAudio(response)
    if (!data) {
      throw new TtsProviderError(
        this.id,
        'gemini returned no audio for this chunk',
      )
    }

    return { pcm: decodePcmBase64(data), sampleRate: SAMPLE_RATE }
  }
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npx vitest run lib/adapters/tts/__tests__/gemini.test.ts`
Expected: PASS, 12 tests.

- [ ] **Step 6: Commit**

```bash
git add package.json package-lock.json lib/adapters/tts/gemini.ts lib/adapters/tts/__tests__/gemini.test.ts
git commit -m "feat: add Gemini TTS provider with configurable model"
```

---

### Task 5: API key resolution

**Files:**
- Create: `lib/keys.ts`
- Test: `lib/__tests__/keys.test.ts`

**Interfaces:**
- Consumes: `db`, `userSettings` (`lib/db/schema.ts`); `decryptSecret` (`lib/crypto.ts`)
- Produces: `resolveGeminiKey(userId: string): Promise<string | null>`, `setUserGeminiKey(userId: string, key: string | null): Promise<void>`, `getUserKeyStatus(userId: string): Promise<{ hasKey: boolean; masked: string | null }>`

Spec §4 fixes the resolution order: the user's own stored key wins, falling back to the server's `GEMINI_API_KEY`. Keys are stored encrypted and only ever returned masked.

Integration test — needs Postgres, which is running.

- [ ] **Step 1: Write the failing test**

`lib/__tests__/keys.test.ts`:
```ts
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'

const TEST_DB = process.env.DATABASE_URL_TEST

describe.skipIf(!TEST_DB)('key resolution', () => {
  let db: typeof import('@/lib/db').db
  let schema: typeof import('@/lib/db/schema')
  let keys: typeof import('../keys')
  let userId: string
  const originalEnvKey = process.env.GEMINI_API_KEY

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB
    process.env.ENCRYPTION_KEY = 'a'.repeat(64)
    ;({ db } = await import('@/lib/db'))
    schema = await import('@/lib/db/schema')
    keys = await import('../keys')
  })

  beforeEach(async () => {
    await db.delete(schema.users)
    userId = crypto.randomUUID()
    await db.insert(schema.users).values({ id: userId, email: `${userId}@test.dev` })
    delete process.env.GEMINI_API_KEY
  })

  afterEach(() => {
    if (originalEnvKey === undefined) delete process.env.GEMINI_API_KEY
    else process.env.GEMINI_API_KEY = originalEnvKey
  })

  it('returns null when neither a user key nor an env key exists', async () => {
    expect(await keys.resolveGeminiKey(userId)).toBeNull()
  })

  it('falls back to the environment key', async () => {
    process.env.GEMINI_API_KEY = 'env-key'
    expect(await keys.resolveGeminiKey(userId)).toBe('env-key')
  })

  it('prefers the user key over the environment key', async () => {
    process.env.GEMINI_API_KEY = 'env-key'
    await keys.setUserGeminiKey(userId, 'user-key')
    expect(await keys.resolveGeminiKey(userId)).toBe('user-key')
  })

  it('stores the key encrypted, not in plaintext', async () => {
    await keys.setUserGeminiKey(userId, 'secret-key')
    const [row] = await db.select().from(schema.userSettings)
    expect(row.geminiApiKeyEncrypted).not.toContain('secret-key')
    expect(row.geminiApiKeyEncrypted).toBeTruthy()
  })

  it('reports status masked, never revealing the key', async () => {
    await keys.setUserGeminiKey(userId, 'AIzaSyExample1234')
    const status = await keys.getUserKeyStatus(userId)
    expect(status.hasKey).toBe(true)
    expect(status.masked).toBe('••••1234')
    expect(JSON.stringify(status)).not.toContain('AIzaSyExample')
  })

  it('reports no key before one is set', async () => {
    expect(await keys.getUserKeyStatus(userId)).toEqual({ hasKey: false, masked: null })
  })

  it('clears a stored key', async () => {
    await keys.setUserGeminiKey(userId, 'user-key')
    await keys.setUserGeminiKey(userId, null)
    expect(await keys.resolveGeminiKey(userId)).toBeNull()
    expect((await keys.getUserKeyStatus(userId)).hasKey).toBe(false)
  })

  it('overwrites an existing key rather than inserting a duplicate', async () => {
    await keys.setUserGeminiKey(userId, 'first')
    await keys.setUserGeminiKey(userId, 'second')
    const rows = await db.select().from(schema.userSettings)
    expect(rows).toHaveLength(1)
    expect(await keys.resolveGeminiKey(userId)).toBe('second')
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/__tests__/keys.test.ts`
Expected: FAIL — cannot resolve `../keys`.

- [ ] **Step 3: Write the implementation**

`lib/keys.ts`:
```ts
import { eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { userSettings } from '@/lib/db/schema'
import { encryptSecret, decryptSecret, maskSecret } from '@/lib/crypto'

async function storedKey(userId: string): Promise<string | null> {
  const [row] = await db
    .select({ encrypted: userSettings.geminiApiKeyEncrypted })
    .from(userSettings)
    .where(eq(userSettings.userId, userId))
    .limit(1)
  if (!row?.encrypted) return null
  return decryptSecret(row.encrypted)
}

export async function resolveGeminiKey(userId: string): Promise<string | null> {
  return (await storedKey(userId)) ?? process.env.GEMINI_API_KEY ?? null
}

export async function setUserGeminiKey(
  userId: string,
  key: string | null,
): Promise<void> {
  const encrypted = key ? encryptSecret(key) : null
  await db
    .insert(userSettings)
    .values({ userId, geminiApiKeyEncrypted: encrypted })
    .onConflictDoUpdate({
      target: userSettings.userId,
      set: { geminiApiKeyEncrypted: encrypted },
    })
}

export async function getUserKeyStatus(
  userId: string,
): Promise<{ hasKey: boolean; masked: string | null }> {
  const key = await storedKey(userId)
  return key ? { hasKey: true, masked: maskSecret(key) } : { hasKey: false, masked: null }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run lib/__tests__/keys.test.ts`
Expected: PASS, 8 tests — and they must RUN, not skip. If vitest reports them skipped, `DATABASE_URL_TEST` is not reaching the test; check `vitest.config.ts` still loads `.env` via `loadEnv` imported from `vite`.

- [ ] **Step 5: Commit**

```bash
git add lib/keys.ts lib/__tests__/keys.test.ts
git commit -m "feat: resolve Gemini key from user settings then environment"
```

---

### Task 6: Rules-based text normalizer

**Files:**
- Create: `lib/adapters/normalizer/types.ts`, `lib/adapters/normalizer/rules.ts`
- Test: `lib/adapters/normalizer/__tests__/rules.test.ts`

**Interfaces:**
- Consumes: nothing
- Produces:
```ts
interface TextNormalizer {
  id: string
  normalize(text: string, context?: { previousSentence?: string }): Promise<string>
}
class RulesNormalizer implements TextNormalizer
function expandRomanNumerals(text: string): string
function expandAbbreviations(text: string): string
function expandNumbers(text: string): string
```

Spec §7 wants abbreviations, Roman numerals, symbols, currency and dates spoken rather than spelled. This deterministic pass costs nothing, needs no API key, and is the default — it captures a large share of the value on its own.

- [ ] **Step 1: Write the failing test**

`lib/adapters/normalizer/__tests__/rules.test.ts`:
```ts
import { describe, it, expect } from 'vitest'
import { RulesNormalizer, expandRomanNumerals, expandAbbreviations, expandNumbers } from '../rules'

const normalizer = new RulesNormalizer()
const run = (text: string) => normalizer.normalize(text)

describe('expandAbbreviations', () => {
  it('expands common Latin abbreviations', () => {
    expect(expandAbbreviations('Fruit, e.g. apples.')).toContain('for example')
    expect(expandAbbreviations('Fruit, i.e. apples.')).toContain('that is')
    expect(expandAbbreviations('Apples, etc.')).toContain('and so on')
  })

  it('expands titles', () => {
    expect(expandAbbreviations('Dr. Smith')).toBe('Doctor Smith')
    expect(expandAbbreviations('Mr. Smith')).toBe('Mister Smith')
    expect(expandAbbreviations('Mrs. Smith')).toBe('Missus Smith')
  })

  it('expands vs. and approx.', () => {
    expect(expandAbbreviations('A vs. B')).toBe('A versus B')
    expect(expandAbbreviations('approx. 10')).toContain('approximately')
  })

  it('leaves ordinary words alone', () => {
    expect(expandAbbreviations('The doctor arrived.')).toBe('The doctor arrived.')
    expect(expandAbbreviations('Misters and misses.')).toBe('Misters and misses.')
  })
})

describe('expandRomanNumerals', () => {
  it('expands a chapter numeral', () => {
    expect(expandRomanNumerals('Chapter IV')).toBe('Chapter Four')
    expect(expandRomanNumerals('Chapter XII')).toBe('Chapter Twelve')
    expect(expandRomanNumerals('Part III')).toBe('Part Three')
  })

  it('only fires after a structural word', () => {
    expect(expandRomanNumerals('I am here.')).toBe('I am here.')
    expect(expandRomanNumerals('Vitamin D')).toBe('Vitamin D')
  })

  it('leaves unknown numerals untouched', () => {
    expect(expandRomanNumerals('Chapter MMXV')).toBe('Chapter MMXV')
  })
})

describe('expandNumbers', () => {
  it('speaks currency amounts', () => {
    expect(expandNumbers('$2.5M')).toBe('2.5 million dollars')
    expect(expandNumbers('$5')).toBe('5 dollars')
    expect(expandNumbers('$1.2B')).toBe('1.2 billion dollars')
  })

  it('speaks percentages and symbols', () => {
    expect(expandNumbers('50%')).toBe('50 percent')
    expect(expandNumbers('A & B')).toBe('A and B')
  })

  it('leaves plain numbers alone', () => {
    expect(expandNumbers('In 1984 he wrote.')).toBe('In 1984 he wrote.')
  })
})

describe('RulesNormalizer', () => {
  it('identifies itself', () => {
    expect(normalizer.id).toBe('rules')
  })

  it('applies every rule together', async () => {
    const out = await run('Ch. IV cost $2.5M, i.e. a lot.')
    expect(out).toContain('Chapter Four')
    expect(out).toContain('2.5 million dollars')
    expect(out).toContain('that is')
  })

  it('never returns less than the guardrail would reject', async () => {
    const input = 'The quick brown fox jumps over the lazy dog. '.repeat(5)
    const out = await run(input)
    expect(out.length).toBeGreaterThanOrEqual(input.length * 0.7)
  })

  it('preserves paragraph breaks', async () => {
    expect(await run('One.\n\nTwo.')).toBe('One.\n\nTwo.')
  })

  it('returns empty for empty input', async () => {
    expect(await run('')).toBe('')
  })

  it('is idempotent', async () => {
    const once = await run('Dr. Smith paid $5 for Ch. II.')
    expect(await run(once)).toBe(once)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/adapters/normalizer/__tests__/rules.test.ts`
Expected: FAIL — cannot resolve `../rules`.

- [ ] **Step 3: Write the interface**

`lib/adapters/normalizer/types.ts`:
```ts
export interface TextNormalizer {
  id: string
  /**
   * Rewrites text for listening. Must never summarise or omit content —
   * callers enforce a length guardrail on the result.
   */
  normalize(
    text: string,
    context?: { previousSentence?: string },
  ): Promise<string>
}
```

- [ ] **Step 4: Write the rules normalizer**

`lib/adapters/normalizer/rules.ts`:
```ts
import type { TextNormalizer } from './types'

const ABBREVIATIONS: [RegExp, string][] = [
  [/\be\.g\./gi, 'for example'],
  [/\bi\.e\./gi, 'that is'],
  [/\betc\./gi, 'and so on'],
  [/\bvs\./gi, 'versus'],
  [/\bapprox\./gi, 'approximately'],
  [/\bMrs\./g, 'Missus'],
  [/\bMr\./g, 'Mister'],
  [/\bMs\./g, 'Miz'],
  [/\bDr\./g, 'Doctor'],
  [/\bProf\./g, 'Professor'],
  [/\bSt\./g, 'Saint'],
  [/\bCh\./g, 'Chapter'],
]

const ROMAN: Record<string, string> = {
  I: 'One', II: 'Two', III: 'Three', IV: 'Four', V: 'Five',
  VI: 'Six', VII: 'Seven', VIII: 'Eight', IX: 'Nine', X: 'Ten',
  XI: 'Eleven', XII: 'Twelve', XIII: 'Thirteen', XIV: 'Fourteen', XV: 'Fifteen',
  XVI: 'Sixteen', XVII: 'Seventeen', XVIII: 'Eighteen', XIX: 'Nineteen', XX: 'Twenty',
}

const MAGNITUDES: Record<string, string> = {
  K: 'thousand',
  M: 'million',
  B: 'billion',
  T: 'trillion',
}

export function expandAbbreviations(text: string): string {
  let out = text
  for (const [pattern, replacement] of ABBREVIATIONS) {
    out = out.replace(pattern, replacement)
  }
  return out
}

export function expandRomanNumerals(text: string): string {
  // Only after a structural word, so the pronoun "I" and "Vitamin D" survive.
  return text.replace(
    /\b(Chapter|Part|Book|Volume|Act|Section|Appendix)\s+([IVXLC]+)\b/g,
    (match, label: string, numeral: string) => {
      const word = ROMAN[numeral]
      return word ? `${label} ${word}` : match
    },
  )
}

export function expandNumbers(text: string): string {
  return text
    .replace(
      /\$\s*(\d+(?:\.\d+)?)\s*([KMBT])\b/g,
      (_m, amount: string, magnitude: string) =>
        `${amount} ${MAGNITUDES[magnitude.toUpperCase()]} dollars`,
    )
    .replace(/\$\s*(\d+(?:\.\d+)?)/g, (_m, amount: string) => `${amount} dollars`)
    .replace(/(\d+(?:\.\d+)?)\s*%/g, (_m, amount: string) => `${amount} percent`)
    .replace(/\s&\s/g, ' and ')
}

export class RulesNormalizer implements TextNormalizer {
  readonly id = 'rules'

  async normalize(text: string): Promise<string> {
    if (!text) return ''
    return expandNumbers(expandRomanNumerals(expandAbbreviations(text)))
  }
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npx vitest run lib/adapters/normalizer/__tests__/rules.test.ts`
Expected: PASS, 17 tests.

- [ ] **Step 6: Commit**

```bash
git add lib/adapters/normalizer
git commit -m "feat: add deterministic rules-based speech normalizer"
```

---

### Task 7: Gemini normalizer with the length guardrail

**Files:**
- Create: `lib/adapters/normalizer/gemini.ts`
- Test: `lib/adapters/normalizer/__tests__/gemini.test.ts`

**Interfaces:**
- Consumes: `TextNormalizer` (Task 6)
- Produces: `class GeminiNormalizer implements TextNormalizer` with constructor `({ apiKey, model?, client? })`; `NORMALIZE_PROMPT: string`; `passesLengthGuard(input: string, output: string): boolean`

**The guardrail is the point.** An LLM asked to "rewrite for speech" will sometimes summarise, and a silently dropped paragraph is invisible until someone listens to the finished audiobook. A response under 70% of the input's length is rejected and retried once, then falls back to the raw text — an un-prettified paragraph beats a missing one.

- [ ] **Step 1: Write the failing test**

`lib/adapters/normalizer/__tests__/gemini.test.ts`:
```ts
import { describe, it, expect, vi } from 'vitest'
import { GeminiNormalizer, passesLengthGuard, NORMALIZE_PROMPT } from '../gemini'

const textResponse = (text: string) => ({
  candidates: [{ content: { parts: [{ text }] } }],
})

function fakeClient(...responses: string[]) {
  const generateContent = vi.fn()
  for (const r of responses) generateContent.mockResolvedValueOnce(textResponse(r))
  return { models: { generateContent } }
}

const INPUT = 'The quick brown fox jumps over the lazy dog. It did so twice.'

describe('passesLengthGuard', () => {
  it('accepts output at or above 70% of input length', () => {
    expect(passesLengthGuard('x'.repeat(100), 'y'.repeat(70))).toBe(true)
    expect(passesLengthGuard('x'.repeat(100), 'y'.repeat(200))).toBe(true)
  })

  it('rejects output below 70%', () => {
    expect(passesLengthGuard('x'.repeat(100), 'y'.repeat(69))).toBe(false)
    expect(passesLengthGuard('x'.repeat(100), '')).toBe(false)
  })

  it('accepts anything for empty input', () => {
    expect(passesLengthGuard('', '')).toBe(true)
  })
})

describe('GeminiNormalizer', () => {
  it('identifies itself', () => {
    const n = new GeminiNormalizer({ apiKey: 'k', client: fakeClient('out') })
    expect(n.id).toBe('gemini')
  })

  it('returns the model output when it passes the guard', async () => {
    const good = `${INPUT} Slightly longer.`
    const n = new GeminiNormalizer({ apiKey: 'k', client: fakeClient(good) })
    expect(await n.normalize(INPUT)).toBe(good)
  })

  it('sends the normalization prompt and the text', async () => {
    const client = fakeClient(INPUT)
    const n = new GeminiNormalizer({ apiKey: 'k', client })
    await n.normalize(INPUT)
    const sent = JSON.stringify(client.models.generateContent.mock.calls[0][0])
    expect(sent).toContain(NORMALIZE_PROMPT.slice(0, 40))
    expect(sent).toContain('quick brown fox')
  })

  it('includes the previous sentence as context when given', async () => {
    const client = fakeClient(INPUT)
    const n = new GeminiNormalizer({ apiKey: 'k', client })
    await n.normalize(INPUT, { previousSentence: 'A prior sentence.' })
    expect(JSON.stringify(client.models.generateContent.mock.calls[0][0])).toContain(
      'A prior sentence.',
    )
  })

  it('retries once when the first response is too short', async () => {
    const client = fakeClient('too short', INPUT)
    const n = new GeminiNormalizer({ apiKey: 'k', client })
    expect(await n.normalize(INPUT)).toBe(INPUT)
    expect(client.models.generateContent).toHaveBeenCalledTimes(2)
  })

  it('falls back to the raw text after two short responses', async () => {
    const client = fakeClient('short', 'also short')
    const n = new GeminiNormalizer({ apiKey: 'k', client })
    expect(await n.normalize(INPUT)).toBe(INPUT)
    expect(client.models.generateContent).toHaveBeenCalledTimes(2)
  })

  it('falls back to the raw text when the API fails', async () => {
    const client = { models: { generateContent: vi.fn().mockRejectedValue(new Error('boom')) } }
    const n = new GeminiNormalizer({ apiKey: 'k', client })
    expect(await n.normalize(INPUT)).toBe(INPUT)
  })

  it('falls back when the response carries no text', async () => {
    const client = { models: { generateContent: vi.fn().mockResolvedValue({ candidates: [] }) } }
    const n = new GeminiNormalizer({ apiKey: 'k', client })
    expect(await n.normalize(INPUT)).toBe(INPUT)
  })

  it('returns empty for empty input without calling the API', async () => {
    const client = fakeClient('x')
    const n = new GeminiNormalizer({ apiKey: 'k', client })
    expect(await n.normalize('')).toBe('')
    expect(client.models.generateContent).not.toHaveBeenCalled()
  })

  it('requires an API key', () => {
    expect(() => new GeminiNormalizer({ apiKey: '' })).toThrow(/api key/i)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/adapters/normalizer/__tests__/gemini.test.ts`
Expected: FAIL — cannot resolve `../gemini`.

- [ ] **Step 3: Write the implementation**

`lib/adapters/normalizer/gemini.ts`:
```ts
import { GoogleGenAI } from '@google/genai'
import type { TextNormalizer } from './types'

export const DEFAULT_NORMALIZER_MODEL = 'gemini-2.5-flash'
const LENGTH_GUARD_RATIO = 0.7
const MAX_ATTEMPTS = 2

export const NORMALIZE_PROMPT = `You prepare book text to be read aloud by a narrator.

Rewrite the passage so it sounds natural when spoken:
- Expand abbreviations, Roman numerals, symbols, currency and dates into spoken words ("Ch. IV" becomes "Chapter Four", "$2.5M" becomes "two point five million dollars", "i.e." becomes "that is").
- Break run-on sentences into natural spoken clauses, and add commas or ellipses where a narrator would pause to breathe.
- Keep quoted dialogue and speaker tags reading conversationally.

Rules you must not break:
- Reproduce ALL of the content. Never summarise, shorten, or omit anything.
- Do not add commentary, headings, or explanation.
- Return only the rewritten passage.`

type GeminiLike = {
  models: { generateContent: (req: unknown) => Promise<unknown> }
}

export function passesLengthGuard(input: string, output: string): boolean {
  if (input.length === 0) return true
  return output.length >= input.length * LENGTH_GUARD_RATIO
}

function extractText(response: unknown): string | null {
  const parts = (
    response as { candidates?: { content?: { parts?: { text?: string }[] } }[] }
  )?.candidates?.[0]?.content?.parts
  if (!parts) return null
  const text = parts
    .map((p) => p?.text ?? '')
    .join('')
    .trim()
  return text.length > 0 ? text : null
}

export class GeminiNormalizer implements TextNormalizer {
  readonly id = 'gemini'

  private readonly client: GeminiLike
  private readonly model: string

  constructor(opts: { apiKey: string; model?: string; client?: GeminiLike }) {
    if (!opts.client && !opts.apiKey) {
      throw new Error('A Gemini API key is required for text normalization')
    }
    this.client =
      opts.client ?? (new GoogleGenAI({ apiKey: opts.apiKey }) as unknown as GeminiLike)
    this.model =
      opts.model ?? process.env.GEMINI_NORMALIZER_MODEL ?? DEFAULT_NORMALIZER_MODEL
  }

  async normalize(
    text: string,
    context?: { previousSentence?: string },
  ): Promise<string> {
    if (!text.trim()) return text ? text : ''

    const preamble = context?.previousSentence
      ? `${NORMALIZE_PROMPT}\n\nThe previous passage ended with: "${context.previousSentence}" — carry the cadence across, but do NOT repeat it.`
      : NORMALIZE_PROMPT

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      try {
        const response = await this.client.models.generateContent({
          model: this.model,
          contents: [{ parts: [{ text: `${preamble}\n\nPassage:\n${text}` }] }],
        })
        const output = extractText(response)
        if (output && passesLengthGuard(text, output)) return output
      } catch {
        // Fall through: an un-prettified paragraph beats a missing one.
        break
      }
    }

    return text
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run lib/adapters/normalizer/__tests__/gemini.test.ts`
Expected: PASS, 13 tests.

- [ ] **Step 5: Commit**

```bash
git add lib/adapters/normalizer/gemini.ts lib/adapters/normalizer/__tests__/gemini.test.ts
git commit -m "feat: add Gemini normalizer with a 70 percent length guardrail"
```

---

### Task 8: Extend the adapter factory

**Files:**
- Modify: `lib/adapters/index.ts`
- Modify: `.env.example`
- Test: `lib/adapters/__tests__/index.test.ts` (extend, do not rewrite)

**Interfaces:**
- Consumes: `MockTtsProvider`, `GeminiTtsProvider` (Tasks 2, 4); `RulesNormalizer`, `GeminiNormalizer` (Tasks 6, 7)
- Produces: `selectTtsKind(env): 'gemini' | 'mock'`, `selectNormalizerKind(env): 'gemini' | 'rules'`, `createTtsProvider(apiKey: string | null, env?): TtsProvider`, `createNormalizer(apiKey: string | null, env?): TextNormalizer`

Providers take a per-request API key (resolved per user in Task 6), so unlike storage they are **not** memoized on the module. `getAdapters()` keeps returning storage only.

Selection follows the existing fail-fast convention: an explicitly requested provider that cannot work is an error naming the variable to set, never a silent downgrade.

- [ ] **Step 1: Write the failing test (append to the existing file)**

Append to `lib/adapters/__tests__/index.test.ts`:
```ts
import { selectTtsKind, selectNormalizerKind, createTtsProvider, createNormalizer } from '../index'

describe('selectTtsKind', () => {
  it('defaults to gemini', () => {
    expect(selectTtsKind({})).toBe('gemini')
  })

  it('honours an explicit choice', () => {
    expect(selectTtsKind({ TTS_PROVIDER: 'mock' })).toBe('mock')
    expect(selectTtsKind({ TTS_PROVIDER: 'gemini' })).toBe('gemini')
  })

  it('rejects an unknown provider by name', () => {
    expect(() => selectTtsKind({ TTS_PROVIDER: 'espeak' })).toThrow(/espeak/)
    expect(() => selectTtsKind({ TTS_PROVIDER: 'espeak' })).toThrow(/TTS_PROVIDER/)
  })
})

describe('selectNormalizerKind', () => {
  it('defaults to rules, which needs no API key', () => {
    expect(selectNormalizerKind({})).toBe('rules')
  })

  it('honours an explicit choice', () => {
    expect(selectNormalizerKind({ NORMALIZER_PROVIDER: 'gemini' })).toBe('gemini')
  })

  it('rejects an unknown normalizer by name', () => {
    expect(() => selectNormalizerKind({ NORMALIZER_PROVIDER: 'llama' })).toThrow(
      /NORMALIZER_PROVIDER/,
    )
  })
})

describe('createTtsProvider', () => {
  it('builds the mock provider without a key', () => {
    expect(createTtsProvider(null, { TTS_PROVIDER: 'mock' }).id).toBe('mock')
  })

  it('builds the Gemini provider with a key', () => {
    expect(createTtsProvider('key', { TTS_PROVIDER: 'gemini' }).id).toBe('gemini')
  })

  it('fails with an actionable message when Gemini has no key', () => {
    expect(() => createTtsProvider(null, { TTS_PROVIDER: 'gemini' })).toThrow(
      /GEMINI_API_KEY|settings/i,
    )
  })
})

describe('createNormalizer', () => {
  it('builds the rules normalizer without a key', () => {
    expect(createNormalizer(null, {}).id).toBe('rules')
  })

  it('falls back to rules when gemini is selected without a key', () => {
    expect(createNormalizer(null, { NORMALIZER_PROVIDER: 'gemini' }).id).toBe('rules')
  })

  it('builds the Gemini normalizer with a key', () => {
    expect(createNormalizer('key', { NORMALIZER_PROVIDER: 'gemini' }).id).toBe('gemini')
  })
})
```

Note the deliberate asymmetry, which the tests pin: a missing key is **fatal for TTS** (there is no offline fallback that produces real speech) but **degrades gracefully for normalization** (the rules normalizer is a genuine substitute).

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/adapters/__tests__/index.test.ts`
Expected: FAIL — `selectTtsKind` is not exported.

- [ ] **Step 3: Extend the factory**

Add to `lib/adapters/index.ts`, keeping the existing storage code untouched:
```ts
import { MockTtsProvider } from './tts/mock'
import { GeminiTtsProvider } from './tts/gemini'
import type { TtsProvider } from './tts/types'
import { RulesNormalizer } from './normalizer/rules'
import { GeminiNormalizer } from './normalizer/gemini'
import type { TextNormalizer } from './normalizer/types'

export type TtsKind = 'gemini' | 'mock'
export type NormalizerKind = 'gemini' | 'rules'

type Env = Record<string, string | undefined>

export function selectTtsKind(env: Env): TtsKind {
  const requested = env.TTS_PROVIDER
  if (!requested) return 'gemini'
  if (requested === 'gemini' || requested === 'mock') return requested
  throw new Error(
    `Unknown TTS_PROVIDER "${requested}". Supported values are "gemini" and "mock".`,
  )
}

export function selectNormalizerKind(env: Env): NormalizerKind {
  const requested = env.NORMALIZER_PROVIDER
  if (!requested) return 'rules'
  if (requested === 'gemini' || requested === 'rules') return requested
  throw new Error(
    `Unknown NORMALIZER_PROVIDER "${requested}". Supported values are "gemini" and "rules".`,
  )
}

export function createTtsProvider(
  apiKey: string | null,
  env: Env = process.env,
): TtsProvider {
  if (selectTtsKind(env) === 'mock') return new MockTtsProvider()
  if (!apiKey) {
    throw new Error(
      'No Gemini API key available. Set GEMINI_API_KEY, or add your own key in settings.',
    )
  }
  return new GeminiTtsProvider({ apiKey })
}

export function createNormalizer(
  apiKey: string | null,
  env: Env = process.env,
): TextNormalizer {
  // Rules is a real substitute, so a missing key degrades instead of failing.
  if (selectNormalizerKind(env) === 'gemini' && apiKey) {
    return new GeminiNormalizer({ apiKey })
  }
  return new RulesNormalizer()
}
```

- [ ] **Step 4: Document the new variables**

Uncomment and extend the plan-2 block in `.env.example`:
```bash
# Synthesis
GEMINI_API_KEY=
TTS_PROVIDER=gemini
# GEMINI_TTS_MODEL=gemini-2.5-flash-preview-tts
NORMALIZER_PROVIDER=rules
# GEMINI_NORMALIZER_MODEL=gemini-2.5-flash
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npx vitest run lib/adapters/__tests__/index.test.ts`
Expected: PASS — the 5 existing storage tests plus 12 new ones.

- [ ] **Step 6: Commit**

```bash
git add lib/adapters/index.ts lib/adapters/__tests__/index.test.ts .env.example
git commit -m "feat: select TTS and normalizer providers from the environment"
```

---

### Task 9: Synthesis pipeline

**Files:**
- Create: `lib/pipeline/synthesize.ts`
- Test: `lib/pipeline/__tests__/synthesize.test.ts`

**Interfaces:**
- Consumes: `db`, `chunks`, `audioRenditions`, `books` (schema); `NotFoundError` (`lib/pipeline/ingest.ts`); `encodeMp3`, `durationMs` (Task 1); `TtsProvider`, `QuotaExhaustedError` (Task 2); `TextNormalizer` (Task 6); `AudioStorage` (`lib/adapters/storage/types.ts`)
- Produces:
```ts
type SynthesizeDeps = { tts: TtsProvider; normalizer: TextNormalizer; storage: AudioStorage }
function renditionKey(chunkId: string, providerId: string, voiceId: string): string
function synthesizeChunk(userId: string, chunkId: string, voiceId: string, deps: SynthesizeDeps): Promise<{ renditionId: string; durationMs: number; cached: boolean }>
function bookProgress(userId: string, bookId: string, providerId: string, voiceId: string): Promise<{ total: number; ready: number; failed: number; status: string }>
```

This is the task the whole plan exists for, and its ordering rules are what make the design work:
- **A cached rendition short-circuits everything.** Switching voice and back must cost nothing.
- **Normalization happens once per chunk and is persisted.** A chunk that already has `normalizedText` skips straight to synthesis — which is precisely why changing voice never re-runs the LLM.
- **`QuotaExhaustedError` parks the book** in `quota_exhausted` rather than marking the chunk failed, so resuming later re-attempts it.

Integration test against real Postgres, using the mock provider and a temp-directory storage.

- [ ] **Step 1: Write the failing test**

`lib/pipeline/__tests__/synthesize.test.ts`:
```ts
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { MockTtsProvider } from '@/lib/adapters/tts/mock'
import { RulesNormalizer } from '@/lib/adapters/normalizer/rules'
import { LocalAudioStorage } from '@/lib/adapters/storage/local'
import { QuotaExhaustedError, type TtsProvider } from '@/lib/adapters/tts/types'

const TEST_DB = process.env.DATABASE_URL_TEST

/**
 * A complete TtsProvider whose synthesize always throws. Built as a literal
 * rather than `{ ...new MockTtsProvider(), synthesize }` because spreading a
 * class instance drops prototype methods — `voices` would vanish and the
 * object would no longer satisfy TtsProvider.
 */
function failingProvider(error: Error): TtsProvider {
  return {
    id: 'mock',
    runsIn: 'both',
    canPersist: true,
    limits: { maxChars: 5000, rpm: null },
    voices: async () => [],
    synthesize: async () => {
      throw error
    },
  }
}

describe.skipIf(!TEST_DB)('synthesizeChunk', () => {
  let db: typeof import('@/lib/db').db
  let schema: typeof import('@/lib/db/schema')
  let ingest: typeof import('../ingest')
  let synth: typeof import('../synthesize')
  let root: string
  let deps: import('../synthesize').SynthesizeDeps
  let userId: string
  let bookId: string
  let chunkId: string

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB
    ;({ db } = await import('@/lib/db'))
    schema = await import('@/lib/db/schema')
    ingest = await import('../ingest')
    synth = await import('../synthesize')
  })

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'synth-'))
    deps = {
      tts: new MockTtsProvider(),
      normalizer: new RulesNormalizer(),
      storage: new LocalAudioStorage(root),
    }
    await db.delete(schema.users)
    userId = crypto.randomUUID()
    await db.insert(schema.users).values({ id: userId, email: `${userId}@test.dev` })
    bookId = await ingest.createBook(userId, {
      title: 'A Tale',
      author: null,
      sourceFilename: 'tale.epub',
    })
    await ingest.addChapters(userId, bookId, [
      { index: 0, title: 'One', text: 'Dr. Smith paid $5 for Ch. II. It was worth it.' },
    ])
    await ingest.finalizeBook(userId, bookId)
    const content = await ingest.getBookWithContent(userId, bookId)
    chunkId = content!.chunks[0].id
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('synthesizes a chunk and records a rendition', async () => {
    const result = await synth.synthesizeChunk(userId, chunkId, 'test', deps)
    expect(result.cached).toBe(false)
    expect(result.durationMs).toBeGreaterThan(0)

    const [rendition] = await db.select().from(schema.audioRenditions)
    expect(rendition.providerId).toBe('mock')
    expect(rendition.voiceId).toBe('test')
    expect(await deps.storage.exists(rendition.storageKey)).toBe(true)
  })

  it('stores real MP3 bytes', async () => {
    const result = await synth.synthesizeChunk(userId, chunkId, 'test', deps)
    expect(result.cached).toBe(false)
    const [rendition] = await db.select().from(schema.audioRenditions)
    const bytes = await deps.storage.get(rendition.storageKey)
    expect(bytes.length).toBeGreaterThan(0)
    expect(bytes[0]).toBe(0xff) // MPEG frame sync
  })

  it('persists normalized text and marks the chunk ready', async () => {
    await synth.synthesizeChunk(userId, chunkId, 'test', deps)
    const content = await ingest.getBookWithContent(userId, bookId)
    const chunk = content!.chunks[0]
    expect(chunk.normalizedText).toContain('Doctor Smith')
    expect(chunk.normalizedText).toContain('5 dollars')
    expect(chunk.status).toBe('ready')
  })

  it('returns the cached rendition on a second call without re-synthesizing', async () => {
    await synth.synthesizeChunk(userId, chunkId, 'test', deps)
    const second = await synth.synthesizeChunk(userId, chunkId, 'test', deps)
    expect(second.cached).toBe(true)
    const rows = await db.select().from(schema.audioRenditions)
    expect(rows).toHaveLength(1)
  })

  it('keeps separate renditions per voice and reuses normalized text', async () => {
    await synth.synthesizeChunk(userId, chunkId, 'test', deps)
    const before = (await ingest.getBookWithContent(userId, bookId))!.chunks[0].normalizedText
    await synth.synthesizeChunk(userId, chunkId, 'test-alt', deps)

    const rows = await db.select().from(schema.audioRenditions)
    expect(rows).toHaveLength(2)
    const after = (await ingest.getBookWithContent(userId, bookId))!.chunks[0].normalizedText
    expect(after).toBe(before)
  })

  it('parks the book as quota_exhausted rather than failing the chunk', async () => {
    const exhausted = failingProvider(new QuotaExhaustedError())
    await expect(
      synth.synthesizeChunk(userId, chunkId, 'test', { ...deps, tts: exhausted }),
    ).rejects.toThrow(QuotaExhaustedError)

    const books = await ingest.listBooks(userId)
    expect(books[0].status).toBe('quota_exhausted')
    const content = await ingest.getBookWithContent(userId, bookId)
    expect(content!.chunks[0].status).not.toBe('failed')
  })

  it('marks the chunk failed and counts the attempt on a provider error', async () => {
    const broken = failingProvider(new Error('provider exploded'))
    await expect(
      synth.synthesizeChunk(userId, chunkId, 'test', { ...deps, tts: broken }),
    ).rejects.toThrow(/exploded/)

    const content = await ingest.getBookWithContent(userId, bookId)
    expect(content!.chunks[0].status).toBe('failed')
    expect(content!.chunks[0].attempts).toBe(1)
    expect(content!.chunks[0].errorMessage).toContain('exploded')
  })

  it('refuses a chunk belonging to another user', async () => {
    const other = crypto.randomUUID()
    await db.insert(schema.users).values({ id: other, email: `${other}@test.dev` })
    await expect(synth.synthesizeChunk(other, chunkId, 'test', deps)).rejects.toThrow(
      /not found/i,
    )
  })

  it('reports book progress for a provider and voice', async () => {
    const before = await synth.bookProgress(userId, bookId, 'mock', 'test')
    expect(before.total).toBeGreaterThan(0)
    expect(before.ready).toBe(0)

    await synth.synthesizeChunk(userId, chunkId, 'test', deps)
    const after = await synth.bookProgress(userId, bookId, 'mock', 'test')
    expect(after.ready).toBe(1)
    expect(after.failed).toBe(0)
  })

  it('counts progress per voice, not globally', async () => {
    await synth.synthesizeChunk(userId, chunkId, 'test', deps)
    const otherVoice = await synth.bookProgress(userId, bookId, 'mock', 'test-alt')
    expect(otherVoice.ready).toBe(0)
  })
})

describe('renditionKey', () => {
  it('is stable and storage-safe', async () => {
    const { renditionKey } = await import('../synthesize')
    const key = renditionKey('abc-123', 'gemini', 'Kore')
    expect(key).toMatch(/^[A-Za-z0-9][A-Za-z0-9/_-]*\.mp3$/)
    expect(renditionKey('abc-123', 'gemini', 'Kore')).toBe(key)
    expect(renditionKey('abc-123', 'gemini', 'Puck')).not.toBe(key)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/pipeline/__tests__/synthesize.test.ts`
Expected: FAIL — cannot resolve `../synthesize`.

- [ ] **Step 3: Write the implementation**

`lib/pipeline/synthesize.ts`:
```ts
import { and, eq, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { books, chunks, audioRenditions } from '@/lib/db/schema'
import { NotFoundError } from './ingest'
import { encodeMp3, durationMs } from '@/lib/audio/mp3'
import { QuotaExhaustedError, type TtsProvider } from '@/lib/adapters/tts/types'
import type { TextNormalizer } from '@/lib/adapters/normalizer/types'
import type { AudioStorage } from '@/lib/adapters/storage/types'

export type SynthesizeDeps = {
  tts: TtsProvider
  normalizer: TextNormalizer
  storage: AudioStorage
}

/** Storage keys must satisfy assertSafeKey: no dots except the extension. */
function slug(value: string): string {
  return value.replace(/[^A-Za-z0-9_-]/g, '-')
}

export function renditionKey(
  chunkId: string,
  providerId: string,
  voiceId: string,
): string {
  return `renditions/${slug(providerId)}/${slug(voiceId)}/${slug(chunkId)}.mp3`
}

async function ownedChunk(userId: string, chunkId: string) {
  const [row] = await db
    .select({ chunk: chunks, bookId: books.id })
    .from(chunks)
    .innerJoin(books, eq(books.id, chunks.bookId))
    .where(and(eq(chunks.id, chunkId), eq(books.userId, userId)))
    .limit(1)
  if (!row) throw new NotFoundError('Chunk not found')
  return row
}

export async function synthesizeChunk(
  userId: string,
  chunkId: string,
  voiceId: string,
  deps: SynthesizeDeps,
): Promise<{ renditionId: string; durationMs: number; cached: boolean }> {
  const { chunk, bookId } = await ownedChunk(userId, chunkId)
  const providerId = deps.tts.id

  const [existing] = await db
    .select()
    .from(audioRenditions)
    .where(
      and(
        eq(audioRenditions.chunkId, chunkId),
        eq(audioRenditions.providerId, providerId),
        eq(audioRenditions.voiceId, voiceId),
      ),
    )
    .limit(1)
  if (existing) {
    return {
      renditionId: existing.id,
      durationMs: existing.durationMs,
      cached: true,
    }
  }

  // Normalization is voice-independent, so it runs once and is reused for
  // every later voice.
  let normalized = chunk.normalizedText
  if (!normalized) {
    await db
      .update(chunks)
      .set({ status: 'normalizing' })
      .where(eq(chunks.id, chunkId))
    normalized = await deps.normalizer.normalize(chunk.rawText)
    await db
      .update(chunks)
      .set({ normalizedText: normalized, status: 'normalized' })
      .where(eq(chunks.id, chunkId))
  }

  await db.update(chunks).set({ status: 'synthesizing' }).where(eq(chunks.id, chunkId))

  let pcm: Int16Array
  let sampleRate: number
  try {
    ;({ pcm, sampleRate } = await deps.tts.synthesize(normalized, voiceId))
  } catch (err) {
    if (err instanceof QuotaExhaustedError) {
      // Not a chunk failure: the work is still pending and will resume.
      await db
        .update(chunks)
        .set({ status: 'normalized' })
        .where(eq(chunks.id, chunkId))
      await db
        .update(books)
        .set({ status: 'quota_exhausted', updatedAt: new Date() })
        .where(eq(books.id, bookId))
      throw err
    }
    await db
      .update(chunks)
      .set({
        status: 'failed',
        attempts: sql`${chunks.attempts} + 1`,
        errorMessage: err instanceof Error ? err.message : String(err),
      })
      .where(eq(chunks.id, chunkId))
    throw err
  }

  const mp3 = encodeMp3(pcm, sampleRate)
  const key = renditionKey(chunkId, providerId, voiceId)
  await deps.storage.put(key, mp3, 'audio/mpeg')

  const [rendition] = await db
    .insert(audioRenditions)
    .values({
      chunkId,
      providerId,
      voiceId,
      storageKey: key,
      durationMs: durationMs(pcm.length, sampleRate),
    })
    .returning({ id: audioRenditions.id, durationMs: audioRenditions.durationMs })

  await db
    .update(chunks)
    .set({ status: 'ready', errorMessage: null })
    .where(eq(chunks.id, chunkId))

  return { renditionId: rendition.id, durationMs: rendition.durationMs, cached: false }
}

export async function bookProgress(
  userId: string,
  bookId: string,
  providerId: string,
  voiceId: string,
): Promise<{ total: number; ready: number; failed: number; status: string }> {
  const [book] = await db
    .select()
    .from(books)
    .where(and(eq(books.id, bookId), eq(books.userId, userId)))
    .limit(1)
  if (!book) throw new NotFoundError('Book not found')

  const [totals] = await db
    .select({
      total: sql<number>`count(*)::int`,
      failed: sql<number>`count(*) filter (where ${chunks.status} = 'failed')::int`,
    })
    .from(chunks)
    .where(eq(chunks.bookId, bookId))

  const [done] = await db
    .select({ ready: sql<number>`count(*)::int` })
    .from(audioRenditions)
    .innerJoin(chunks, eq(chunks.id, audioRenditions.chunkId))
    .where(
      and(
        eq(chunks.bookId, bookId),
        eq(audioRenditions.providerId, providerId),
        eq(audioRenditions.voiceId, voiceId),
      ),
    )

  return {
    total: Number(totals.total),
    ready: Number(done.ready),
    failed: Number(totals.failed),
    status: book.status,
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run lib/pipeline/__tests__/synthesize.test.ts`
Expected: PASS, 11 tests — and they must RUN, not skip.

- [ ] **Step 5: Commit**

```bash
git add lib/pipeline/synthesize.ts lib/pipeline/__tests__/synthesize.test.ts
git commit -m "feat: synthesize chunks to cached MP3 renditions"
```

---

### Task 10: Synthesis and settings API routes

**Files:**
- Create: `app/api/chunks/[id]/synthesize/route.ts`, `app/api/books/[id]/progress/route.ts`, `app/api/settings/route.ts`
- Test: `app/api/__tests__/synthesis-validation.test.ts`
- Modify: `lib/api/validation.ts`

**Interfaces:**
- Consumes: `requireUserId`, `isUnauthorized`, `NotFoundError`; `synthesizeChunk`, `bookProgress` (Task 9); `resolveGeminiKey`, `setUserGeminiKey`, `getUserKeyStatus` (Task 5); `createTtsProvider`, `createNormalizer` (Task 8); `getAdapters`
- Produces: `POST /api/chunks/[id]/synthesize` → `{ renditionId, durationMs, cached, url }`; `GET /api/books/[id]/progress?voice=` → progress; `GET|PUT /api/settings` → key status; plus `parseVoiceBody(body: unknown): { voiceId: string }` and `parseApiKeyBody(body: unknown): { key: string | null }` in `lib/api/validation.ts`

**Every route here must satisfy `app/__tests__/auth-coverage.test.ts`** — auth first, in its own try/catch, 401 only via `isUnauthorized`, 500 otherwise. `QuotaExhaustedError` gets its own status so the client can park rather than treat it as a hard failure: use **429**.

- [ ] **Step 1: Write the failing validation test**

`app/api/__tests__/synthesis-validation.test.ts`:
```ts
import { describe, it, expect } from 'vitest'
import { parseVoiceBody, parseApiKeyBody, ValidationError } from '@/lib/api/validation'

describe('parseVoiceBody', () => {
  it('accepts a voice id', () => {
    expect(parseVoiceBody({ voiceId: 'Kore' })).toEqual({ voiceId: 'Kore' })
  })

  it('rejects a missing or empty voice', () => {
    expect(() => parseVoiceBody({})).toThrow(ValidationError)
    expect(() => parseVoiceBody({ voiceId: '' })).toThrow(ValidationError)
  })

  it('rejects a non-string voice', () => {
    expect(() => parseVoiceBody({ voiceId: 7 })).toThrow(ValidationError)
  })

  it('rejects an over-long voice id', () => {
    expect(() => parseVoiceBody({ voiceId: 'x'.repeat(200) })).toThrow(ValidationError)
  })
})

describe('parseApiKeyBody', () => {
  it('accepts a key', () => {
    expect(parseApiKeyBody({ key: 'AIzaSy-example' })).toEqual({ key: 'AIzaSy-example' })
  })

  it('accepts null to clear the key', () => {
    expect(parseApiKeyBody({ key: null })).toEqual({ key: null })
    expect(parseApiKeyBody({ key: '' })).toEqual({ key: null })
  })

  it('rejects a non-string key', () => {
    expect(() => parseApiKeyBody({ key: 42 })).toThrow(ValidationError)
  })

  it('rejects an absurdly long key', () => {
    expect(() => parseApiKeyBody({ key: 'x'.repeat(1000) })).toThrow(ValidationError)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run app/api/__tests__/synthesis-validation.test.ts`
Expected: FAIL — `parseVoiceBody` is not exported.

- [ ] **Step 3: Add the validators**

Append to `lib/api/validation.ts`:
```ts
const MAX_VOICE_ID = 64
const MAX_KEY = 500

export function parseVoiceBody(body: unknown): { voiceId: string } {
  const raw = asRecord(body)
  const voiceId = raw.voiceId
  if (typeof voiceId !== 'string' || !voiceId.trim() || voiceId.length > MAX_VOICE_ID) {
    throw new ValidationError('voiceId must be a non-empty string under 64 characters')
  }
  return { voiceId: voiceId.trim() }
}

export function parseApiKeyBody(body: unknown): { key: string | null } {
  const raw = asRecord(body)
  const key = raw.key
  if (key === null || key === '') return { key: null }
  if (typeof key !== 'string' || key.length > MAX_KEY) {
    throw new ValidationError('key must be a string under 500 characters, or null to clear it')
  }
  return { key }
}
```

`asRecord` is already defined in that file — reuse it, do not redefine it.

- [ ] **Step 4: Write the synthesize route**

`app/api/chunks/[id]/synthesize/route.ts`:
```ts
import { NextResponse } from 'next/server'
import { requireUserId } from '@/lib/auth'
import { isUnauthorized, parseVoiceBody, ValidationError } from '@/lib/api/validation'
import { synthesizeChunk, renditionKey } from '@/lib/pipeline/synthesize'
import { NotFoundError } from '@/lib/pipeline/ingest'
import { QuotaExhaustedError } from '@/lib/adapters/tts/types'
import { createTtsProvider, createNormalizer, getAdapters } from '@/lib/adapters'
import { resolveGeminiKey } from '@/lib/keys'

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  let userId: string
  try {
    userId = await requireUserId()
  } catch (err) {
    if (isUnauthorized(err)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Authentication check failed' }, { status: 500 })
  }

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const { id } = await params
  try {
    const { voiceId } = parseVoiceBody(body)
    const apiKey = await resolveGeminiKey(userId)
    const tts = createTtsProvider(apiKey)
    const storage = getAdapters().storage
    const result = await synthesizeChunk(userId, id, voiceId, {
      tts,
      normalizer: createNormalizer(apiKey),
      storage,
    })
    return NextResponse.json({
      ...result,
      url: await storage.url(renditionKey(id, tts.id, voiceId)),
    })
  } catch (err) {
    if (err instanceof ValidationError) {
      return NextResponse.json({ error: err.message }, { status: 400 })
    }
    if (err instanceof NotFoundError) {
      return NextResponse.json({ error: 'Chunk not found' }, { status: 404 })
    }
    if (err instanceof QuotaExhaustedError) {
      return NextResponse.json(
        { error: 'TTS quota exhausted. Processing will resume later.', quotaExhausted: true },
        { status: 429 },
      )
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Synthesis failed' },
      { status: 500 },
    )
  }
}
```

- [ ] **Step 5: Write the progress and settings routes**

`app/api/books/[id]/progress/route.ts`:
```ts
import { NextResponse } from 'next/server'
import { requireUserId } from '@/lib/auth'
import { isUnauthorized } from '@/lib/api/validation'
import { bookProgress } from '@/lib/pipeline/synthesize'
import { NotFoundError } from '@/lib/pipeline/ingest'
import { createTtsProvider } from '@/lib/adapters'
import { resolveGeminiKey } from '@/lib/keys'
import { DEFAULT_GEMINI_VOICE } from '@/lib/adapters/tts/voices'

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  let userId: string
  try {
    userId = await requireUserId()
  } catch (err) {
    if (isUnauthorized(err)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Authentication check failed' }, { status: 500 })
  }

  const { id } = await params
  const voiceId =
    new URL(request.url).searchParams.get('voice') ?? DEFAULT_GEMINI_VOICE

  try {
    const providerId = createTtsProvider(await resolveGeminiKey(userId)).id
    return NextResponse.json(await bookProgress(userId, id, providerId, voiceId))
  } catch (err) {
    if (err instanceof NotFoundError) {
      return NextResponse.json({ error: 'Book not found' }, { status: 404 })
    }
    return NextResponse.json({ error: 'Failed to read progress' }, { status: 500 })
  }
}
```

`app/api/settings/route.ts`:
```ts
import { NextResponse } from 'next/server'
import { requireUserId } from '@/lib/auth'
import { isUnauthorized, parseApiKeyBody, ValidationError } from '@/lib/api/validation'
import { getUserKeyStatus, setUserGeminiKey } from '@/lib/keys'

async function currentUser(): Promise<
  { ok: true; userId: string } | { ok: false; response: NextResponse }
> {
  try {
    return { ok: true, userId: await requireUserId() }
  } catch (err) {
    if (isUnauthorized(err)) {
      return {
        ok: false,
        response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }),
      }
    }
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'Authentication check failed' },
        { status: 500 },
      ),
    }
  }
}

export async function GET() {
  const auth = await currentUser()
  if (!auth.ok) return auth.response
  try {
    return NextResponse.json(await getUserKeyStatus(auth.userId))
  } catch {
    return NextResponse.json({ error: 'Failed to read settings' }, { status: 500 })
  }
}

export async function PUT(request: Request) {
  const auth = await currentUser()
  if (!auth.ok) return auth.response

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  try {
    const { key } = parseApiKeyBody(body)
    await setUserGeminiKey(auth.userId, key)
    return NextResponse.json(await getUserKeyStatus(auth.userId))
  } catch (err) {
    if (err instanceof ValidationError) {
      return NextResponse.json({ error: err.message }, { status: 400 })
    }
    return NextResponse.json({ error: 'Failed to save settings' }, { status: 500 })
  }
}
```

- [ ] **Step 6: Verify**

Run: `npm test` — expect all green, including `app/__tests__/auth-coverage.test.ts`, which now sees three new routes.
Run: `npx tsc --noEmit`
Run: `DATABASE_URL=postgres://postgres:postgres@localhost:5432/audiobook npm run build`

- [ ] **Step 7: Commit**

```bash
git add lib/api/validation.ts app/api/chunks app/api/books/\[id\]/progress app/api/settings app/api/__tests__
git commit -m "feat: add synthesis, progress and settings API routes"
```

---

### Task 11: Audio streaming route

**Files:**
- Create: `app/api/audio/[key]/route.ts`
- Test: `lib/adapters/storage/__tests__/audio-route-key.test.ts`

**Interfaces:**
- Consumes: `requireUserId`, `isUnauthorized`, `getAdapters`, `assertSafeKey` (`lib/adapters/storage/local.ts`), `db`/`audioRenditions`/`chunks`/`books`
- Produces: `GET /api/audio/[key]` streaming `audio/mpeg`; `canUserAccessKey(userId: string, storageKey: string): Promise<boolean>`

`LocalAudioStorage.url()` already returns `/api/audio/<encoded key>`, so this route is what makes those URLs resolve. **It must verify the key belongs to the requesting user** — a storage key is guessable enough that serving it unchecked would leak another user's audio.

- [ ] **Step 1: Write the failing test**

`lib/adapters/storage/__tests__/audio-route-key.test.ts`:
```ts
import { describe, it, expect, beforeAll, beforeEach } from 'vitest'

const TEST_DB = process.env.DATABASE_URL_TEST

describe.skipIf(!TEST_DB)('canUserAccessKey', () => {
  let db: typeof import('@/lib/db').db
  let schema: typeof import('@/lib/db/schema')
  let ingest: typeof import('@/lib/pipeline/ingest')
  let access: typeof import('@/app/api/audio/[key]/route')
  let userId: string
  let otherId: string
  let storageKey: string

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB
    ;({ db } = await import('@/lib/db'))
    schema = await import('@/lib/db/schema')
    ingest = await import('@/lib/pipeline/ingest')
    access = await import('@/app/api/audio/[key]/route')
  })

  beforeEach(async () => {
    await db.delete(schema.users)
    userId = crypto.randomUUID()
    otherId = crypto.randomUUID()
    await db.insert(schema.users).values([
      { id: userId, email: `${userId}@test.dev` },
      { id: otherId, email: `${otherId}@test.dev` },
    ])
    const bookId = await ingest.createBook(userId, {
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/adapters/storage/__tests__/audio-route-key.test.ts`
Expected: FAIL — cannot resolve the route module.

- [ ] **Step 3: Write the route**

`app/api/audio/[key]/route.ts`:
```ts
import { NextResponse } from 'next/server'
import { and, eq } from 'drizzle-orm'
import { requireUserId } from '@/lib/auth'
import { isUnauthorized } from '@/lib/api/validation'
import { getAdapters } from '@/lib/adapters'
import { db } from '@/lib/db'
import { audioRenditions, chunks, books } from '@/lib/db/schema'

export async function canUserAccessKey(
  userId: string,
  storageKey: string,
): Promise<boolean> {
  const [row] = await db
    .select({ id: audioRenditions.id })
    .from(audioRenditions)
    .innerJoin(chunks, eq(chunks.id, audioRenditions.chunkId))
    .innerJoin(books, eq(books.id, chunks.bookId))
    .where(and(eq(audioRenditions.storageKey, storageKey), eq(books.userId, userId)))
    .limit(1)
  return Boolean(row)
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ key: string }> },
) {
  let userId: string
  try {
    userId = await requireUserId()
  } catch (err) {
    if (isUnauthorized(err)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Authentication check failed' }, { status: 500 })
  }

  const { key } = await params
  const storageKey = decodeURIComponent(key)

  try {
    // A storage key alone must never be enough to fetch audio.
    if (!(await canUserAccessKey(userId, storageKey))) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 })
    }
    const bytes = await getAdapters().storage.get(storageKey)
    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        'content-type': 'audio/mpeg',
        'content-length': String(bytes.length),
        'cache-control': 'private, max-age=31536000, immutable',
      },
    })
  } catch {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run lib/adapters/storage/__tests__/audio-route-key.test.ts`
Expected: PASS, 3 tests — they must RUN, not skip.

- [ ] **Step 5: Commit**

```bash
git add app/api/audio lib/adapters/storage/__tests__/audio-route-key.test.ts
git commit -m "feat: stream stored audio with per-user access checks"
```

---

### Task 12: Settings page

**Files:**
- Create: `app/settings/page.tsx`, `components/settings/ApiKeyForm.tsx`
- Test: `components/settings/__tests__/ApiKeyForm.test.tsx`

**Interfaces:**
- Consumes: `requireUserIdOrRedirect`, `getUserKeyStatus` (Task 5); `GET|PUT /api/settings` (Task 10)
- Produces: `<ApiKeyForm initial={{ hasKey, masked }} />`

The page **must** use `requireUserIdOrRedirect()` — `app/__tests__/auth-coverage.test.ts` enforces it, and the throwing variant would render an error page instead of sending the visitor to `/signin`.

The form must never display a full key: the server only ever returns a mask.

- [ ] **Step 1: Write the failing test**

`components/settings/__tests__/ApiKeyForm.test.tsx`:
```tsx
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { ApiKeyForm } from '../ApiKeyForm'

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({
      ok: true,
      json: async () => ({ hasKey: true, masked: '••••9999' }),
    })),
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('ApiKeyForm', () => {
  it('shows the masked key when one is stored', () => {
    render(<ApiKeyForm initial={{ hasKey: true, masked: '••••1234' }} />)
    expect(screen.getByText('••••1234')).toBeDefined()
  })

  it('invites a key when none is stored', () => {
    render(<ApiKeyForm initial={{ hasKey: false, masked: null }} />)
    expect(screen.getByText(/no key saved/i)).toBeDefined()
  })

  it('masks the input field so the key is not shoulder-surfable', () => {
    render(<ApiKeyForm initial={{ hasKey: false, masked: null }} />)
    const input = screen.getByLabelText(/gemini api key/i) as HTMLInputElement
    expect(input.type).toBe('password')
  })

  it('PUTs the entered key and shows the returned mask', async () => {
    render(<ApiKeyForm initial={{ hasKey: false, masked: null }} />)
    fireEvent.change(screen.getByLabelText(/gemini api key/i), {
      target: { value: 'AIzaSyExample9999' },
    })
    fireEvent.click(screen.getByRole('button', { name: /save/i }))

    await waitFor(() => expect(screen.getByText('••••9999')).toBeDefined())
    const [url, init] = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0]
    expect(url).toBe('/api/settings')
    expect(init.method).toBe('PUT')
    expect(JSON.parse(init.body).key).toBe('AIzaSyExample9999')
  })

  it('clears the field after saving so the key is not left on screen', async () => {
    render(<ApiKeyForm initial={{ hasKey: false, masked: null }} />)
    const input = screen.getByLabelText(/gemini api key/i) as HTMLInputElement
    fireEvent.change(input, { target: { value: 'AIzaSyExample9999' } })
    fireEvent.click(screen.getByRole('button', { name: /save/i }))
    await waitFor(() => expect(input.value).toBe(''))
  })

  it('sends null when removing the key', async () => {
    render(<ApiKeyForm initial={{ hasKey: true, masked: '••••1234' }} />)
    fireEvent.click(screen.getByRole('button', { name: /remove/i }))
    await waitFor(() =>
      expect((globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls.length).toBe(1),
    )
    const [, init] = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0]
    expect(JSON.parse(init.body).key).toBeNull()
  })

  it('surfaces a server error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, json: async () => ({ error: 'nope' }) })),
    )
    render(<ApiKeyForm initial={{ hasKey: false, masked: null }} />)
    fireEvent.change(screen.getByLabelText(/gemini api key/i), {
      target: { value: 'x' },
    })
    fireEvent.click(screen.getByRole('button', { name: /save/i }))
    await waitFor(() => expect(screen.getByText('nope')).toBeDefined())
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run components/settings/__tests__/ApiKeyForm.test.tsx`
Expected: FAIL — cannot resolve `../ApiKeyForm`.

- [ ] **Step 3: Write the form**

`components/settings/ApiKeyForm.tsx`:
```tsx
'use client'

import { useState } from 'react'
import { KeyRound, Loader2 } from 'lucide-react'

type Status = { hasKey: boolean; masked: string | null }

export function ApiKeyForm({ initial }: { initial: Status }) {
  const [status, setStatus] = useState<Status>(initial)
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function save(key: string | null) {
    setBusy(true)
    setError(null)
    try {
      const response = await fetch('/api/settings', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ key }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error ?? 'Failed to save')
      setStatus(data as Status)
      setValue('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="rounded-xl border border-neutral-800 bg-neutral-900 p-6">
      <div className="mb-4 flex items-center gap-2">
        <KeyRound className="h-4 w-4 text-neutral-400" />
        <h2 className="font-medium">Gemini API key</h2>
      </div>

      <p className="mb-4 text-sm text-neutral-400">
        Used for speech synthesis. Stored encrypted, and never shown again after
        saving. Without one, the server&apos;s own key is used if configured.
      </p>

      <p className="mb-4 text-sm">
        {status.hasKey ? (
          <span className="text-neutral-300">
            Saved: <span className="font-mono">{status.masked}</span>
          </span>
        ) : (
          <span className="text-neutral-500">No key saved.</span>
        )}
      </p>

      <label htmlFor="gemini-key" className="mb-1 block text-sm text-neutral-400">
        Gemini API key
      </label>
      <input
        id="gemini-key"
        type="password"
        autoComplete="off"
        value={value}
        disabled={busy}
        onChange={(e) => setValue(e.target.value)}
        placeholder="AIza..."
        className="mb-3 w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-sm"
      />

      <div className="flex gap-2">
        <button
          type="button"
          disabled={busy || !value.trim()}
          onClick={() => void save(value.trim())}
          className="inline-flex items-center gap-2 rounded-lg bg-neutral-100 px-4 py-2 text-sm font-medium text-neutral-900 disabled:opacity-50"
        >
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
          Save
        </button>
        {status.hasKey && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void save(null)}
            className="rounded-lg border border-neutral-700 px-4 py-2 text-sm text-neutral-300 disabled:opacity-50"
          >
            Remove
          </button>
        )}
      </div>

      {error && (
        <p className="mt-3 rounded-lg bg-red-950 px-3 py-2 text-sm text-red-300">
          {error}
        </p>
      )}
    </div>
  )
}
```

- [ ] **Step 4: Write the page**

`app/settings/page.tsx`:
```tsx
import Link from 'next/link'
import { ChevronLeft } from 'lucide-react'
import { requireUserIdOrRedirect } from '@/lib/auth'
import { getUserKeyStatus } from '@/lib/keys'
import { ApiKeyForm } from '@/components/settings/ApiKeyForm'

export const dynamic = 'force-dynamic'

export default async function SettingsPage() {
  const userId = await requireUserIdOrRedirect()
  const status = await getUserKeyStatus(userId)

  return (
    <main className="mx-auto max-w-2xl px-6 py-12">
      <Link
        href="/library"
        className="mb-8 inline-flex items-center gap-1 text-sm text-neutral-400 hover:text-neutral-100"
      >
        <ChevronLeft className="h-4 w-4" />
        Library
      </Link>
      <h1 className="mb-6 text-2xl font-semibold">Settings</h1>
      <ApiKeyForm initial={status} />
    </main>
  )
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npx vitest run components/settings/__tests__/ApiKeyForm.test.tsx`
Expected: PASS, 7 tests.

- [ ] **Step 6: Commit**

```bash
git add app/settings components/settings
git commit -m "feat: add settings page for the user's own Gemini key"
```

---

### Task 13: Client-driven synthesis runner

**Files:**
- Create: `lib/synthesis/runner.ts`
- Test: `lib/synthesis/__tests__/runner.test.ts`

**Interfaces:**
- Consumes: `POST /api/chunks/[id]/synthesize` (Task 10)
- Produces:
```ts
type RunnerEvent = { type: 'progress'; done: number; total: number } | { type: 'quota' } | { type: 'error'; message: string } | { type: 'done' }
function synthesizeBook(opts: { chunkIds: string[]; voiceId: string; onEvent: (e: RunnerEvent) => void; signal?: AbortSignal; fetchImpl?: typeof fetch }): Promise<void>
```

Spec §8.5: on the default deployment there is no queue, so **the browser drives the pipeline one chunk at a time**. Requests are sequential on purpose — the server-side limiter already paces against 429s, and firing concurrently would just trip quota faster.

Stopping on the first 429 is deliberate: the book is parked, and hammering a rate-limited API wastes the user's quota.

- [ ] **Step 1: Write the failing test**

`lib/synthesis/__tests__/runner.test.ts`:
```ts
import { describe, it, expect, vi } from 'vitest'
import { synthesizeBook, type RunnerEvent } from '../runner'

function fetchReturning(...responses: { ok: boolean; status?: number; body?: unknown }[]) {
  const impl = vi.fn()
  for (const r of responses) {
    impl.mockResolvedValueOnce({
      ok: r.ok,
      status: r.status ?? (r.ok ? 200 : 500),
      json: async () => r.body ?? {},
    })
  }
  return impl as unknown as typeof fetch
}

const ok = { ok: true, body: { cached: false, durationMs: 100 } }

describe('synthesizeBook', () => {
  it('synthesizes every chunk in order', async () => {
    const fetchImpl = fetchReturning(ok, ok, ok)
    const events: RunnerEvent[] = []
    await synthesizeBook({
      chunkIds: ['a', 'b', 'c'],
      voiceId: 'Kore',
      onEvent: (e) => events.push(e),
      fetchImpl,
    })

    const calls = (fetchImpl as ReturnType<typeof vi.fn>).mock.calls
    expect(calls.map((c) => c[0])).toEqual([
      '/api/chunks/a/synthesize',
      '/api/chunks/b/synthesize',
      '/api/chunks/c/synthesize',
    ])
    expect(events.at(-1)).toEqual({ type: 'done' })
  })

  it('sends the chosen voice', async () => {
    const fetchImpl = fetchReturning(ok)
    await synthesizeBook({ chunkIds: ['a'], voiceId: 'Puck', onEvent: () => {}, fetchImpl })
    const init = (fetchImpl as ReturnType<typeof vi.fn>).mock.calls[0][1]
    expect(JSON.parse(init.body).voiceId).toBe('Puck')
  })

  it('reports progress as it goes', async () => {
    const events: RunnerEvent[] = []
    await synthesizeBook({
      chunkIds: ['a', 'b'],
      voiceId: 'Kore',
      onEvent: (e) => events.push(e),
      fetchImpl: fetchReturning(ok, ok),
    })
    const progress = events.filter((e) => e.type === 'progress')
    expect(progress).toEqual([
      { type: 'progress', done: 1, total: 2 },
      { type: 'progress', done: 2, total: 2 },
    ])
  })

  it('stops at a 429 and reports quota rather than hammering the API', async () => {
    const fetchImpl = fetchReturning(ok, { ok: false, status: 429, body: { error: 'quota' } }, ok)
    const events: RunnerEvent[] = []
    await synthesizeBook({
      chunkIds: ['a', 'b', 'c'],
      voiceId: 'Kore',
      onEvent: (e) => events.push(e),
      fetchImpl,
    })
    expect((fetchImpl as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(2)
    expect(events.some((e) => e.type === 'quota')).toBe(true)
    expect(events.some((e) => e.type === 'done')).toBe(false)
  })

  it('reports a failed chunk but continues with the rest', async () => {
    const fetchImpl = fetchReturning(
      { ok: false, status: 500, body: { error: 'boom' } },
      ok,
    )
    const events: RunnerEvent[] = []
    await synthesizeBook({
      chunkIds: ['a', 'b'],
      voiceId: 'Kore',
      onEvent: (e) => events.push(e),
      fetchImpl,
    })
    expect((fetchImpl as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(2)
    expect(events.find((e) => e.type === 'error')).toMatchObject({ message: 'boom' })
    expect(events.at(-1)).toEqual({ type: 'done' })
  })

  it('stops when aborted', async () => {
    const controller = new AbortController()
    const fetchImpl = vi.fn(async () => {
      controller.abort()
      return { ok: true, status: 200, json: async () => ({ cached: false }) }
    }) as unknown as typeof fetch

    await synthesizeBook({
      chunkIds: ['a', 'b', 'c'],
      voiceId: 'Kore',
      onEvent: () => {},
      signal: controller.signal,
      fetchImpl,
    })
    expect((fetchImpl as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(1)
  })

  it('handles an empty book', async () => {
    const events: RunnerEvent[] = []
    await synthesizeBook({
      chunkIds: [],
      voiceId: 'Kore',
      onEvent: (e) => events.push(e),
      fetchImpl: fetchReturning(),
    })
    expect(events).toEqual([{ type: 'done' }])
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/synthesis/__tests__/runner.test.ts`
Expected: FAIL — cannot resolve `../runner`.

- [ ] **Step 3: Write the implementation**

`lib/synthesis/runner.ts`:
```ts
export type RunnerEvent =
  | { type: 'progress'; done: number; total: number }
  | { type: 'quota' }
  | { type: 'error'; message: string }
  | { type: 'done' }

export async function synthesizeBook(opts: {
  chunkIds: string[]
  voiceId: string
  onEvent: (event: RunnerEvent) => void
  signal?: AbortSignal
  fetchImpl?: typeof fetch
}): Promise<void> {
  const { chunkIds, voiceId, onEvent, signal } = opts
  const doFetch = opts.fetchImpl ?? fetch
  const total = chunkIds.length
  let done = 0

  for (const chunkId of chunkIds) {
    if (signal?.aborted) return

    let response: Awaited<ReturnType<typeof fetch>>
    try {
      response = await doFetch(`/api/chunks/${chunkId}/synthesize`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ voiceId }),
      })
    } catch (err) {
      onEvent({
        type: 'error',
        message: err instanceof Error ? err.message : 'Request failed',
      })
      continue
    }

    if (response.status === 429) {
      // The book is parked. Continuing would only burn more quota.
      onEvent({ type: 'quota' })
      return
    }

    if (!response.ok) {
      const detail = await response.json().catch(() => ({}) as { error?: string })
      onEvent({ type: 'error', message: detail.error ?? `Request failed (${response.status})` })
      continue
    }

    done += 1
    onEvent({ type: 'progress', done, total })
  }

  onEvent({ type: 'done' })
}
```

Note `done` counts only successes, so the progress bar never claims completion for a book with failed chunks.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run lib/synthesis/__tests__/runner.test.ts`
Expected: PASS, 7 tests.

- [ ] **Step 5: Commit**

```bash
git add lib/synthesis
git commit -m "feat: drive book synthesis chunk by chunk from the browser"
```

---

### Task 14: Book synthesis UI

**Files:**
- Create: `components/player/VoiceSelector.tsx`, `components/synthesis/SynthesisPanel.tsx`
- Modify: `app/books/[id]/page.tsx`
- Test: `components/synthesis/__tests__/SynthesisPanel.test.tsx`

**Interfaces:**
- Consumes: `synthesizeBook`, `RunnerEvent` (Task 13); `GEMINI_VOICES`, `DEFAULT_GEMINI_VOICE` (Task 2); `bookProgress` (Task 9)
- Produces: `<VoiceSelector value onChange disabled />`, `<SynthesisPanel bookId chunkIds initialProgress />`

This closes the plan: the book page gains a voice selector and a button that generates the audiobook, showing live progress and a distinct, non-alarming state when quota runs out.

- [ ] **Step 1: Write the failing test**

`components/synthesis/__tests__/SynthesisPanel.test.tsx`:
```tsx
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { SynthesisPanel } from '../SynthesisPanel'

const progress = { total: 3, ready: 0, failed: 0, status: 'ready' }

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ cached: false, durationMs: 100 }),
    })),
  )
})

afterEach(() => vi.unstubAllGlobals())

describe('SynthesisPanel', () => {
  it('shows how much of the book already has audio', () => {
    render(
      <SynthesisPanel
        bookId="b1"
        chunkIds={['a', 'b', 'c']}
        initialProgress={{ ...progress, ready: 1 }}
      />,
    )
    expect(screen.getByText(/1 of 3/i)).toBeDefined()
  })

  it('offers a voice selector', () => {
    render(<SynthesisPanel bookId="b1" chunkIds={['a']} initialProgress={progress} />)
    expect(screen.getByLabelText(/voice/i)).toBeDefined()
  })

  it('generates audio for every chunk when started', async () => {
    render(
      <SynthesisPanel bookId="b1" chunkIds={['a', 'b', 'c']} initialProgress={progress} />,
    )
    fireEvent.click(screen.getByRole('button', { name: /generate/i }))
    await waitFor(() =>
      expect((globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(3),
    )
    await waitFor(() => expect(screen.getByText(/3 of 3/i)).toBeDefined())
  })

  it('sends the selected voice', async () => {
    render(<SynthesisPanel bookId="b1" chunkIds={['a']} initialProgress={progress} />)
    fireEvent.change(screen.getByLabelText(/voice/i), { target: { value: 'Puck' } })
    fireEvent.click(screen.getByRole('button', { name: /generate/i }))
    await waitFor(() =>
      expect((globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls.length).toBe(1),
    )
    const init = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0][1]
    expect(JSON.parse(init.body).voiceId).toBe('Puck')
  })

  it('explains a quota stop without calling it an error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, status: 429, json: async () => ({ error: 'quota' }) })),
    )
    render(<SynthesisPanel bookId="b1" chunkIds={['a']} initialProgress={progress} />)
    fireEvent.click(screen.getByRole('button', { name: /generate/i }))
    await waitFor(() => expect(screen.getByText(/quota/i)).toBeDefined())
    expect(screen.getByText(/resume/i)).toBeDefined()
  })

  it('disables the controls while running', async () => {
    render(<SynthesisPanel bookId="b1" chunkIds={['a']} initialProgress={progress} />)
    const button = screen.getByRole('button', { name: /generate/i })
    fireEvent.click(button)
    expect(screen.getByLabelText(/voice/i)).toHaveProperty('disabled', true)
    await waitFor(() => expect(screen.getByText(/1 of 1/i)).toBeDefined())
  })

  it('says nothing to generate for an empty book', () => {
    render(
      <SynthesisPanel bookId="b1" chunkIds={[]} initialProgress={{ ...progress, total: 0 }} />,
    )
    expect(screen.getByRole('button', { name: /generate/i })).toHaveProperty(
      'disabled',
      true,
    )
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run components/synthesis/__tests__/SynthesisPanel.test.tsx`
Expected: FAIL — cannot resolve `../SynthesisPanel`.

- [ ] **Step 3: Write the voice selector**

`components/player/VoiceSelector.tsx`:
```tsx
'use client'

import { GEMINI_VOICES } from '@/lib/adapters/tts/voices'

export function VoiceSelector({
  value,
  onChange,
  disabled,
}: {
  value: string
  onChange: (voiceId: string) => void
  disabled?: boolean
}) {
  return (
    <div>
      <label htmlFor="voice" className="mb-1 block text-sm text-neutral-400">
        Voice
      </label>
      <select
        id="voice"
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        className="rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-sm disabled:opacity-50"
      >
        {GEMINI_VOICES.map((voice) => (
          <option key={voice.id} value={voice.id}>
            {voice.name} — {voice.description}
          </option>
        ))}
      </select>
    </div>
  )
}
```

- [ ] **Step 4: Write the panel**

`components/synthesis/SynthesisPanel.tsx`:
```tsx
'use client'

import { useState } from 'react'
import { AudioLines, Loader2 } from 'lucide-react'
import { synthesizeBook, type RunnerEvent } from '@/lib/synthesis/runner'
import { DEFAULT_GEMINI_VOICE } from '@/lib/adapters/tts/voices'
import { VoiceSelector } from '@/components/player/VoiceSelector'

type Progress = { total: number; ready: number; failed: number; status: string }

export function SynthesisPanel({
  bookId,
  chunkIds,
  initialProgress,
}: {
  bookId: string
  chunkIds: string[]
  initialProgress: Progress
}) {
  const [voiceId, setVoiceId] = useState(DEFAULT_GEMINI_VOICE)
  const [ready, setReady] = useState(initialProgress.ready)
  const [running, setRunning] = useState(false)
  const [quota, setQuota] = useState(false)
  const [errors, setErrors] = useState<string[]>([])

  const total = initialProgress.total

  async function start() {
    setRunning(true)
    setQuota(false)
    setErrors([])
    const base = ready

    const handle = (event: RunnerEvent): void => {
      if (event.type === 'progress') setReady(base + event.done)
      else if (event.type === 'quota') setQuota(true)
      else if (event.type === 'error') setErrors((prev) => [...prev, event.message])
    }

    try {
      await synthesizeBook({ chunkIds, voiceId, onEvent: handle })
    } finally {
      setRunning(false)
    }
  }

  return (
    <section className="mb-10 rounded-xl border border-neutral-800 bg-neutral-900 p-5">
      <div className="mb-4 flex items-center gap-2">
        <AudioLines className="h-4 w-4 text-neutral-400" />
        <h2 className="font-medium">Audiobook</h2>
      </div>

      <p className="mb-4 text-sm text-neutral-400">
        {ready} of {total} segments have audio
        {initialProgress.failed > 0 && ` · ${initialProgress.failed} failed`}
      </p>

      <div className="flex flex-wrap items-end gap-3">
        <VoiceSelector value={voiceId} onChange={setVoiceId} disabled={running} />
        <button
          type="button"
          disabled={running || total === 0}
          onClick={() => void start()}
          className="inline-flex items-center gap-2 rounded-lg bg-neutral-100 px-4 py-2 text-sm font-medium text-neutral-900 disabled:opacity-50"
        >
          {running && <Loader2 className="h-4 w-4 animate-spin" />}
          Generate audio
        </button>
      </div>

      {quota && (
        <p className="mt-4 rounded-lg bg-amber-950 px-3 py-2 text-sm text-amber-200">
          Daily quota reached. Progress is saved — resume generating later and it
          will pick up where it stopped.
        </p>
      )}

      {errors.length > 0 && (
        <p className="mt-3 rounded-lg bg-red-950 px-3 py-2 text-sm text-red-300">
          {errors.length} segment{errors.length > 1 ? 's' : ''} failed: {errors[0]}
        </p>
      )}
    </section>
  )
}
```

- [ ] **Step 5: Wire it into the book page**

In `app/books/[id]/page.tsx`, import `bookProgress` from `@/lib/pipeline/synthesize`, `createTtsProvider` from `@/lib/adapters`, `resolveGeminiKey` from `@/lib/keys`, `DEFAULT_GEMINI_VOICE` from `@/lib/adapters/tts/voices`, and `SynthesisPanel`. After loading `content`, add:
```tsx
  const providerId = createTtsProvider(await resolveGeminiKey(userId)).id
  const progress = await bookProgress(userId, id, providerId, DEFAULT_GEMINI_VOICE)
```
and render `<SynthesisPanel bookId={id} chunkIds={chunks.map((c) => c.id)} initialProgress={progress} />` directly above the `<div className="grid ...">` that holds the reader.

`createTtsProvider` throws when Gemini is selected with no key anywhere. Wrap those two lines in a try/catch that falls back to `{ total: chunks.length, ready: 0, failed: 0, status: book.status }` and a `providerId` of `'gemini'`, so a user who has not yet added a key still sees the page and can reach Settings.

- [ ] **Step 6: Run test to verify it passes**

Run: `npx vitest run components/synthesis/__tests__/SynthesisPanel.test.tsx`
Expected: PASS, 7 tests.

- [ ] **Step 7: Verify the whole thing**

Run: `npm test` — all green, including `auth-coverage`.
Run: `npx tsc --noEmit`
Run: `DATABASE_URL=postgres://postgres:postgres@localhost:5432/audiobook npm run build`

Then exercise it for real with `TTS_PROVIDER=mock npm run dev`: open an uploaded book, click Generate audio, watch progress advance, and confirm `/api/audio/...` returns audio. The mock provider makes this work with no API key and no quota spend.

- [ ] **Step 8: Commit**

```bash
git add components/player components/synthesis app/books
git commit -m "feat: add voice selection and book synthesis to the reader"
```

---

## Plan Complete

At the end of Task 14: a signed-in user can add their own Gemini key, pick a voice, generate an entire audiobook chunk by chunk with live progress, have it resume cleanly when quota runs out, and fetch the stored MP3s through an access-checked route.

**Verification before declaring the plan done:**

```bash
npm test && npx tsc --noEmit && DATABASE_URL=postgres://postgres:postgres@localhost:5432/audiobook npm run build
```

All three must pass, and the database integration tests must RUN rather than skip. Then confirm the full path manually with `TTS_PROVIDER=mock`, and once with a real key on a short book.

**Not in this plan** (they belong to plans 3 and 4): playback and the audio player, karaoke highlighting, seeking, the Supabase and BullMQ adapters, and the Kokoro/Piper/OpenRouter providers.
