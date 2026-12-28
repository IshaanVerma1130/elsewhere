# Kokoro Browser TTS Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Generate audiobooks entirely on the user's own hardware, with no API, no quota and no spend, by running Kokoro TTS in the browser and uploading the finished MP3s back to the server.

**Architecture:** Kokoro is the first `runsIn: 'browser'` provider, so the server-side pipeline splits in two. `prepareChunk` does the ownership check, the cache short-circuit and the (still server-side, still persisted-once) normalization, returning the text to speak. The browser then synthesizes, encodes MP3 with the existing `encodeMp3`, and POSTs the bytes to `storeRendition`, which validates them, stores them and records the rendition under the same `(chunkId, providerId, voiceId)` key everything else already uses. The existing server-side path (`synthesizeChunk`) is untouched.

**Tech Stack:** `kokoro-js` (Apache-2.0, ONNX + Transformers.js, WASM/WebGPU), the existing `@breezystack/lamejs` MP3 encoder (pure JS, so it runs unchanged in the browser), Drizzle/Postgres, Next.js App Router, Vitest.

**Spec:** `docs/superpowers/specs/2026-09-12-epub-to-audiobook-design.md` — §15 phase 6 ("Alternative adapters — … Kokoro, Piper, OpenRouter. Each is additive and touches no downstream code"), brought forward ahead of the player. §8.1 (providers return raw PCM), §3 (rendition keying), §4 (auth) still bind.

## Why this phase exists, and why now

The owner's Gemini free tier is **3 RPM / 10k input TPM / 20 requests per day**. Measured against their real book in the database — **448 chunks, 79,990 words, 450,595 characters**, against our 4,500-character request cap:

| Approach | Requests | Days for one book |
|---|---|---|
| Current chunking | 448 | ~23 days |
| Perfectly repacked to 4,500 chars | 101 | ~5 days |

20 requests/day × 4,500 chars is 90,000 characters/day, so even perfect packing needs five days per book. **Gemini's free TTS tier cannot produce audiobooks**, and no amount of batching on our side changes that. Kokoro runs locally with no request limit at all, which is the constraint this project was designed around ("no new spend", self-hostable).

Gemini stays useful for auditioning voices — 20 requests/day is plenty to compare narrators on a paragraph.

## Global Constraints

- **Providers return raw PCM plus a sample rate and never encode.** Encoding, storage and caching are shared pipeline code (spec §8.1). This holds for browser providers too: `KokoroTtsProvider.synthesize` returns `Int16Array`, and the browser calls the same `encodeMp3` the server does.
- **MP3 at 64 kbps mono is mandatory, not an optimization** (spec §8.3).
- **Renditions are keyed `(chunkId, providerId, voiceId)`** so switching voice never re-runs the normalizer and switching back is free (spec §3).
- **Normalization happens once per chunk, server-side, and is persisted** with `normalizer_id` stamped in the same write. The browser never normalizes.
- **All book, chapter, chunk and rendition queries are scoped by `userId`.** Another user's row is indistinguishable from one that does not exist.
- **Every route and page carries the correct auth guard variant** — `requireUserId()` in `route.ts`, `requireUserIdOrRedirect()` in `page.tsx`. `app/__tests__/auth-coverage.test.ts` fails the build otherwise, and it now checks which variant, not merely that one is mentioned.
- **Vercel caps request bodies at 4.5MB.** The upload route enforces its own smaller cap.
- Database is plain Postgres. No Supabase-specific SQL, extensions, or RLS.
- Adapters are selected by environment variables only. No manual mode flag.
- TypeScript strict mode. Path alias `@/` → repo root.
- **`npm run verify` (tests + typecheck + build) is the gate.** A passing test list with a red build is not acceptable — that exact gap hid a broken build for four tasks in the previous phase.

## Inherited facts that will bite you if forgotten

- **vitest does NOT load `.env`.** `vitest.config.ts` loads it explicitly via `loadEnv(mode, process.cwd(), '')` imported from **`vite`** (not `vitest/config`, which does not re-export it). Break that and the database integration tests skip while still reporting green.
- **Test files run sequentially** (`fileParallelism: false`) because several share one physical Postgres database, and **each file must clean up only the rows it created**, scoped by id. An unscoped `db.delete(users)` previously cost four of five suite runs.
- **A `route.ts` may only export Next.js's own route fields.** Exporting a helper beside `GET` passes `tsc` and vitest but fails `next build` — this is why `canUserAccessKey` lives in `lib/audio/access.ts`.
- **`isUnauthorized(err)`** (`lib/api/validation.ts`) distinguishes a real auth failure from an incidental one; auth catches return 401 only for it, 500 otherwise.
- **`NotFoundError`** is exported from `lib/pipeline/ingest.ts` and matched with `instanceof`.
- `chunks.sentenceOffsets` are relative to that chunk's own text.

## Existing code this plan builds on

| Symbol | Location | Note |
|---|---|---|
| `TtsProvider`, `Voice`, `QuotaExhaustedError`, `TtsProviderError` | `lib/adapters/tts/types.ts` | `runsIn: 'server' \| 'browser' \| 'both'` already exists and has never been exercised with `'browser'` |
| `encodeMp3(pcm, sampleRate, kbps = 64)`, `durationMs(sampleCount, sampleRate)` | `lib/audio/mp3.ts` | pure JS, runs in the browser unchanged |
| `renditionKey`, `cachedRendition`, `synthesizeChunk`, `bookProgress` | `lib/pipeline/synthesize.ts` | private helpers `ownedChunk`, `hit`, `findRendition`, `unparkBook`, `isUniqueViolation` are reused by the new functions, which is why they go in this same file |
| `canUserAccessKey` | `lib/audio/access.ts` | |
| `selectTtsKind`, `ttsProviderId`, `createTtsProvider`, `createNormalizer`, `MissingApiKeyError` | `lib/adapters/index.ts` | |
| `synthesizeBook`, `RunnerEvent` | `lib/synthesis/runner.ts` | union is `progress \| quota \| error \| stalled \| aborted \| done` |
| `SynthesisPanel`, `VoiceSelector` | `components/synthesis/`, `components/player/` | |

## File structure

| File | Responsibility |
|---|---|
| `lib/adapters/tts/kokoro-voices.ts` | the 28 voice ids with display names (data only) |
| `lib/adapters/tts/kokoro-backend.ts` | pure `selectKokoroBackend()` — WebGPU/fp32 vs WASM/q8 |
| `lib/adapters/tts/kokoro.ts` | `KokoroTtsProvider implements TtsProvider`, lazy model load, Float32→Int16 |
| `lib/audio/mp3.ts` (modify) | add `assertMp3(bytes)` — frame-sync validation for uploads |
| `lib/pipeline/synthesize.ts` (modify) | add `prepareChunk` and `storeRendition`, reusing the existing private helpers |
| `app/api/chunks/[id]/prepare/route.ts` | ownership + cache check + normalization; returns text to speak |
| `app/api/chunks/[id]/rendition/route.ts` | authenticated MP3 upload |
| `lib/adapters/index.ts` (modify) | `'kokoro'` as a selectable TTS kind |
| `lib/synthesis/browser-runner.ts` | the browser-side loop: prepare → generate → encode → upload |
| `components/synthesis/SynthesisPanel.tsx` (modify) | model-download progress, browser vs server path |
| `.env.example` (modify) | document `TTS_PROVIDER=kokoro` |

---

### Task 1: Kokoro voice catalog

**Files:**
- Create: `lib/adapters/tts/kokoro-voices.ts`
- Test: `lib/adapters/tts/__tests__/kokoro-voices.test.ts`

**Interfaces:**
- Consumes: `Voice` from `lib/adapters/tts/types.ts` (`{ id: string; name: string; description: string }`)
- Produces: `KOKORO_VOICES: Voice[]`, `DEFAULT_KOKORO_VOICE = 'af_heart'`

Voice ids are persisted in the unique key `(chunkId, providerId, voiceId)`, so they must be the library's exact strings — never renamed, never normalized for display. The ids encode language and gender: `af_` American female, `am_` American male, `bf_` British female, `bm_` British male.

- [ ] **Step 1: Write the failing test**

`lib/adapters/tts/__tests__/kokoro-voices.test.ts`:
```ts
import { describe, it, expect } from 'vitest'
import { KOKORO_VOICES, DEFAULT_KOKORO_VOICE } from '../kokoro-voices'

describe('KOKORO_VOICES', () => {
  it('lists all 28 voices', () => {
    expect(KOKORO_VOICES).toHaveLength(28)
  })

  it('has a unique, non-empty id for every voice', () => {
    const ids = KOKORO_VOICES.map((v) => v.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids.every((id) => id.length > 0)).toBe(true)
  })

  it('uses the library ids verbatim, including the language prefix', () => {
    const ids = KOKORO_VOICES.map((v) => v.id)
    expect(ids).toContain('af_heart')
    expect(ids).toContain('am_michael')
    expect(ids).toContain('bf_emma')
    expect(ids).toContain('bm_george')
    expect(ids.every((id) => /^(af|am|bf|bm)_[a-z]+$/.test(id))).toBe(true)
  })

  it('gives every voice a display name and a description', () => {
    for (const voice of KOKORO_VOICES) {
      expect(voice.name.length).toBeGreaterThan(0)
      expect(voice.description.length).toBeGreaterThan(0)
    }
  })

  it('defaults to a voice that exists in the catalogue', () => {
    expect(KOKORO_VOICES.some((v) => v.id === DEFAULT_KOKORO_VOICE)).toBe(true)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/adapters/tts/__tests__/kokoro-voices.test.ts`
Expected: FAIL — cannot resolve `../kokoro-voices`.

- [ ] **Step 3: Write the implementation**

`lib/adapters/tts/kokoro-voices.ts`:
```ts
import type { Voice } from './types'

/**
 * Kokoro's own voice ids, verbatim from onnx-community/Kokoro-82M-v1.0-ONNX.
 * These are persisted in the unique key (chunkId, providerId, voiceId), so
 * renaming one orphans every rendition already generated with it.
 *
 * Prefixes: a = American, b = British; f = female, m = male.
 */
export const KOKORO_VOICES: Voice[] = [
  { id: 'af_heart', name: 'Heart', description: 'American female, warm' },
  { id: 'af_alloy', name: 'Alloy', description: 'American female, even' },
  { id: 'af_aoede', name: 'Aoede', description: 'American female, lyrical' },
  { id: 'af_bella', name: 'Bella', description: 'American female, bright' },
  { id: 'af_jessica', name: 'Jessica', description: 'American female, measured' },
  { id: 'af_kore', name: 'Kore', description: 'American female, clear' },
  { id: 'af_nicole', name: 'Nicole', description: 'American female, soft' },
  { id: 'af_nova', name: 'Nova', description: 'American female, crisp' },
  { id: 'af_river', name: 'River', description: 'American female, calm' },
  { id: 'af_sarah', name: 'Sarah', description: 'American female, friendly' },
  { id: 'af_sky', name: 'Sky', description: 'American female, light' },
  { id: 'am_adam', name: 'Adam', description: 'American male, steady' },
  { id: 'am_echo', name: 'Echo', description: 'American male, resonant' },
  { id: 'am_eric', name: 'Eric', description: 'American male, direct' },
  { id: 'am_fenrir', name: 'Fenrir', description: 'American male, deep' },
  { id: 'am_liam', name: 'Liam', description: 'American male, relaxed' },
  { id: 'am_michael', name: 'Michael', description: 'American male, narrator' },
  { id: 'am_onyx', name: 'Onyx', description: 'American male, rich' },
  { id: 'am_puck', name: 'Puck', description: 'American male, lively' },
  { id: 'am_santa', name: 'Santa', description: 'American male, jovial' },
  { id: 'bf_alice', name: 'Alice', description: 'British female, precise' },
  { id: 'bf_emma', name: 'Emma', description: 'British female, warm' },
  { id: 'bf_isabella', name: 'Isabella', description: 'British female, formal' },
  { id: 'bf_lily', name: 'Lily', description: 'British female, gentle' },
  { id: 'bm_daniel', name: 'Daniel', description: 'British male, measured' },
  { id: 'bm_fable', name: 'Fable', description: 'British male, storyteller' },
  { id: 'bm_george', name: 'George', description: 'British male, classic' },
  { id: 'bm_lewis', name: 'Lewis', description: 'British male, grave' },
]

/** Kokoro's own reference voice, and the best default for long narration. */
export const DEFAULT_KOKORO_VOICE = 'af_heart'
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run lib/adapters/tts/__tests__/kokoro-voices.test.ts`
Expected: PASS, 5 tests.

- [ ] **Step 5: Commit**

```bash
git add lib/adapters/tts/kokoro-voices.ts lib/adapters/tts/__tests__/kokoro-voices.test.ts
git commit -m "feat: add the Kokoro voice catalogue"
```

---

### Task 2: Backend auto-detection

**Files:**
- Create: `lib/adapters/tts/kokoro-backend.ts`
- Test: `lib/adapters/tts/__tests__/kokoro-backend.test.ts`

**Interfaces:**
- Consumes: nothing
- Produces:
```ts
type KokoroBackend = { device: 'webgpu' | 'wasm'; dtype: 'fp32' | 'q8' }
function selectKokoroBackend(nav?: unknown): KokoroBackend
const KOKORO_MODEL_ID = 'onnx-community/Kokoro-82M-v1.0-ONNX'
```

The pairing matters and is not free choice: kokoro-js's own guidance is fp32 with WebGPU, q8 with WASM. It also decides the download: **fp32 is 326MB, q8 is 92.4MB**. Detection must be a pure function of an injected navigator-like object so it is testable in Node, where `navigator.gpu` does not exist.

- [ ] **Step 1: Write the failing test**

`lib/adapters/tts/__tests__/kokoro-backend.test.ts`:
```ts
import { describe, it, expect } from 'vitest'
import { selectKokoroBackend, KOKORO_MODEL_ID } from '../kokoro-backend'

describe('selectKokoroBackend', () => {
  it('uses WebGPU with fp32 when the browser exposes a GPU', () => {
    expect(selectKokoroBackend({ gpu: {} })).toEqual({ device: 'webgpu', dtype: 'fp32' })
  })

  it('falls back to WASM with q8 when there is no GPU', () => {
    expect(selectKokoroBackend({})).toEqual({ device: 'wasm', dtype: 'q8' })
  })

  it('falls back to WASM when there is no navigator at all', () => {
    expect(selectKokoroBackend(undefined)).toEqual({ device: 'wasm', dtype: 'q8' })
  })

  it('falls back to WASM for a non-object navigator', () => {
    expect(selectKokoroBackend('nonsense')).toEqual({ device: 'wasm', dtype: 'q8' })
  })

  it('names the model the ONNX community publishes', () => {
    expect(KOKORO_MODEL_ID).toBe('onnx-community/Kokoro-82M-v1.0-ONNX')
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/adapters/tts/__tests__/kokoro-backend.test.ts`
Expected: FAIL — cannot resolve `../kokoro-backend`.

- [ ] **Step 3: Write the implementation**

`lib/adapters/tts/kokoro-backend.ts`:
```ts
export const KOKORO_MODEL_ID = 'onnx-community/Kokoro-82M-v1.0-ONNX'

export type KokoroBackend = {
  device: 'webgpu' | 'wasm'
  dtype: 'fp32' | 'q8'
}

/**
 * kokoro-js pairs these deliberately: fp32 suits WebGPU, q8 suits WASM.
 * The choice also sets the download the user waits through on first use —
 * fp32 is 326MB, q8 is 92.4MB — so we only ask for the large one when
 * there is a GPU to justify it.
 *
 * Takes a navigator-like object rather than reading the global so it can be
 * tested under Node, where `navigator.gpu` does not exist. Anything that is
 * not an object exposing `gpu` falls back to the universally-supported path.
 */
export function selectKokoroBackend(nav: unknown = globalThis.navigator): KokoroBackend {
  const hasGpu =
    typeof nav === 'object' && nav !== null && 'gpu' in nav && Boolean((nav as { gpu?: unknown }).gpu)
  return hasGpu ? { device: 'webgpu', dtype: 'fp32' } : { device: 'wasm', dtype: 'q8' }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run lib/adapters/tts/__tests__/kokoro-backend.test.ts`
Expected: PASS, 5 tests.

- [ ] **Step 5: Commit**

```bash
git add lib/adapters/tts/kokoro-backend.ts lib/adapters/tts/__tests__/kokoro-backend.test.ts
git commit -m "feat: pick the Kokoro backend from WebGPU availability"
```

---

### Task 3: The Kokoro provider

**Files:**
- Modify: `package.json` (add `kokoro-js`)
- Create: `lib/adapters/tts/kokoro.ts`
- Test: `lib/adapters/tts/__tests__/kokoro.test.ts`

**Interfaces:**
- Consumes: `TtsProvider`, `Voice`, `TtsProviderError` (`./types`); `KOKORO_VOICES`, `DEFAULT_KOKORO_VOICE` (Task 1); `selectKokoroBackend`, `KOKORO_MODEL_ID`, `KokoroBackend` (Task 2)
- Produces:
```ts
type KokoroLike = { generate(text: string, opts: { voice: string }): Promise<RawAudioLike> }
type RawAudioLike = { audio: Float32Array; sampling_rate: number }
type KokoroLoader = (backend: KokoroBackend, onProgress?: (fraction: number) => void) => Promise<KokoroLike>
function floatToPcm16(samples: Float32Array): Int16Array
class KokoroTtsProvider implements TtsProvider   // constructor: ({ loader?, backend? })
```

**This is the first `runsIn: 'browser'` provider.** The flag has existed since the interface was written but nothing has ever exercised it, so the value of this task is proving the interface actually accommodates a non-server provider without changing it.

The model is loaded lazily and cached on the instance: `from_pretrained` downloads 92MB–326MB, and doing that per chunk would be catastrophic across a 448-chunk book.

**Do not call the real library in tests.** The constructor takes a `loader` so tests inject a fake; the default loader dynamically imports `kokoro-js`, which keeps the 92MB dependency out of any server bundle that never uses it.

- [ ] **Step 0: Verify the returned audio shape before writing code against it**

The published docs describe `tts.generate(text, { voice })` returning a `RawAudio` with `save()`, `toBlob()` and `toWav()`, but do not document the raw sample accessor this task depends on. Confirm it once, rather than guessing:

```bash
npm i kokoro-js
node --input-type=module -e "
import { KokoroTTS } from 'kokoro-js'
const tts = await KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', { dtype: 'q8', device: 'cpu' })
const audio = await tts.generate('Hello there.', { voice: 'af_heart' })
console.log('keys:', Object.keys(audio))
console.log('proto:', Object.getOwnPropertyNames(Object.getPrototypeOf(audio)))
console.log('sampling_rate:', audio.sampling_rate, 'audio is Float32Array:', audio.audio instanceof Float32Array, 'length:', audio.audio?.length)
console.log('voices:', Object.keys(tts.list_voices()).length)
"
```

Record the real output in your report. If the property is not `audio` / `sampling_rate`, adjust `RawAudioLike` and the conversion below to match what the library actually returns, and say so — do **not** write defensive `a ?? b` fallbacks for a shape you have now observed directly.

- [ ] **Step 1: Write the failing test**

`lib/adapters/tts/__tests__/kokoro.test.ts`:
```ts
import { describe, it, expect, vi } from 'vitest'
import { KokoroTtsProvider, floatToPcm16 } from '../kokoro'
import { TtsProviderError } from '../types'

const audioOf = (samples: number[], rate = 24000) => ({
  audio: Float32Array.from(samples),
  sampling_rate: rate,
})

function fakeKokoro(impl?: (text: string, opts: { voice: string }) => unknown) {
  const generate = vi.fn(
    impl ?? (async () => audioOf([0, 0.5, -0.5, 1, -1])),
  )
  return { generate: generate as never, generateMock: generate }
}

describe('floatToPcm16', () => {
  it('scales the full-scale range to 16-bit bounds', () => {
    const pcm = floatToPcm16(Float32Array.from([0, 1, -1]))
    expect(pcm[0]).toBe(0)
    expect(pcm[1]).toBe(32767)
    expect(pcm[2]).toBe(-32768)
  })

  it('clamps samples beyond full scale instead of wrapping', () => {
    const pcm = floatToPcm16(Float32Array.from([2, -2]))
    expect(pcm[0]).toBe(32767)
    expect(pcm[1]).toBe(-32768)
  })

  it('returns an Int16Array of the same length', () => {
    const pcm = floatToPcm16(new Float32Array(7))
    expect(pcm).toBeInstanceOf(Int16Array)
    expect(pcm).toHaveLength(7)
  })
})

describe('KokoroTtsProvider', () => {
  it('declares itself a browser provider that can persist its audio', () => {
    const p = new KokoroTtsProvider({ loader: async () => fakeKokoro() })
    expect(p.id).toBe('kokoro')
    expect(p.runsIn).toBe('browser')
    expect(p.canPersist).toBe(true)
    expect(p.limits.rpm).toBeNull()
  })

  it('lists the catalogue voices', async () => {
    const p = new KokoroTtsProvider({ loader: async () => fakeKokoro() })
    const voices = await p.voices()
    expect(voices).toHaveLength(28)
    expect(voices.map((v) => v.id)).toContain('af_heart')
  })

  it('returns PCM and the model sample rate', async () => {
    const p = new KokoroTtsProvider({ loader: async () => fakeKokoro() })
    const { pcm, sampleRate } = await p.synthesize('Hello.', 'af_heart')
    expect(pcm).toBeInstanceOf(Int16Array)
    expect(pcm).toHaveLength(5)
    expect(sampleRate).toBe(24000)
  })

  it('passes the requested voice through to the model', async () => {
    const fake = fakeKokoro()
    const p = new KokoroTtsProvider({ loader: async () => fake })
    await p.synthesize('Hello.', 'bm_george')
    expect(fake.generateMock).toHaveBeenCalledWith('Hello.', { voice: 'bm_george' })
  })

  it('falls back to the default voice when none is given', async () => {
    const fake = fakeKokoro()
    const p = new KokoroTtsProvider({ loader: async () => fake })
    await p.synthesize('Hello.', '')
    expect(fake.generateMock).toHaveBeenCalledWith('Hello.', { voice: 'af_heart' })
  })

  it('loads the model once across many chunks', async () => {
    const loader = vi.fn(async () => fakeKokoro())
    const p = new KokoroTtsProvider({ loader })
    await p.synthesize('One.', 'af_heart')
    await p.synthesize('Two.', 'af_heart')
    await p.synthesize('Three.', 'af_heart')
    expect(loader).toHaveBeenCalledTimes(1)
  })

  it('does not start a second load while the first is still in flight', async () => {
    const loader = vi.fn(
      () => new Promise<ReturnType<typeof fakeKokoro>>((resolve) =>
        setTimeout(() => resolve(fakeKokoro()), 10),
      ),
    )
    const p = new KokoroTtsProvider({ loader })
    await Promise.all([
      p.synthesize('One.', 'af_heart'),
      p.synthesize('Two.', 'af_heart'),
    ])
    expect(loader).toHaveBeenCalledTimes(1)
  })

  it('rejects text longer than the provider limit', async () => {
    const p = new KokoroTtsProvider({ loader: async () => fakeKokoro() })
    await expect(p.synthesize('x'.repeat(5000), 'af_heart')).rejects.toThrow(
      /5000 characters/,
    )
  })

  it('wraps a model failure as a TtsProviderError naming the provider', async () => {
    const p = new KokoroTtsProvider({
      loader: async () =>
        fakeKokoro(async () => {
          throw new Error('onnx session failed')
        }),
    })
    await expect(p.synthesize('Hello.', 'af_heart')).rejects.toThrow(TtsProviderError)
  })

  it('wraps a failed model download rather than leaking the raw error', async () => {
    const p = new KokoroTtsProvider({
      loader: async () => {
        throw new Error('network down')
      },
    })
    await expect(p.synthesize('Hello.', 'af_heart')).rejects.toThrow(TtsProviderError)
  })

  it('retries the load after a failure instead of caching the rejection', async () => {
    let calls = 0
    const loader = vi.fn(async () => {
      calls += 1
      if (calls === 1) throw new Error('network down')
      return fakeKokoro()
    })
    const p = new KokoroTtsProvider({ loader })
    await expect(p.synthesize('Hello.', 'af_heart')).rejects.toThrow(TtsProviderError)
    const { pcm } = await p.synthesize('Hello.', 'af_heart')
    expect(pcm).toHaveLength(5)
    expect(loader).toHaveBeenCalledTimes(2)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/adapters/tts/__tests__/kokoro.test.ts`
Expected: FAIL — cannot resolve `../kokoro`.

- [ ] **Step 3: Write the implementation**

`lib/adapters/tts/kokoro.ts`:
```ts
import type { TtsProvider, Voice } from './types'
import { TtsProviderError } from './types'
import { KOKORO_VOICES, DEFAULT_KOKORO_VOICE } from './kokoro-voices'
import { KOKORO_MODEL_ID, selectKokoroBackend, type KokoroBackend } from './kokoro-backend'

/** Kokoro's own chunking guidance; our chunker already caps well below this. */
const MAX_CHARS = 4500

export type RawAudioLike = { audio: Float32Array; sampling_rate: number }

export type KokoroLike = {
  generate(text: string, opts: { voice: string }): Promise<RawAudioLike>
}

export type KokoroLoader = (
  backend: KokoroBackend,
  onProgress?: (fraction: number) => void,
) => Promise<KokoroLike>

/**
 * Transformers.js emits float samples in [-1, 1]; the pipeline's MP3 encoder
 * takes signed 16-bit PCM. Clamping rather than letting the cast wrap is the
 * point: a wrapped sample turns a loud passage into a burst of noise.
 */
export function floatToPcm16(samples: Float32Array): Int16Array {
  const pcm = new Int16Array(samples.length)
  for (let i = 0; i < samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i]))
    pcm[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff
  }
  return pcm
}

/** Imported lazily so the ~92MB model runtime never lands in a server bundle. */
const defaultLoader: KokoroLoader = async (backend, onProgress) => {
  const { KokoroTTS } = await import('kokoro-js')
  return (await KokoroTTS.from_pretrained(KOKORO_MODEL_ID, {
    dtype: backend.dtype,
    device: backend.device,
    progress_callback: onProgress
      ? (p: { progress?: number }) => onProgress((p.progress ?? 0) / 100)
      : undefined,
  })) as unknown as KokoroLike
}

export class KokoroTtsProvider implements TtsProvider {
  readonly id = 'kokoro'
  // The first provider that cannot run on the server: the model executes in
  // the user's browser via WASM or WebGPU. It CAN persist, though — the
  // browser encodes MP3 and uploads it, which is what canPersist means.
  readonly runsIn = 'browser' as const
  readonly canPersist = true
  // No rate limit of any kind: this is the user's own hardware, which is the
  // entire reason this provider exists.
  readonly limits = { maxChars: MAX_CHARS, rpm: null }

  private readonly loader: KokoroLoader
  private readonly backend: KokoroBackend
  private model: KokoroLike | null = null
  private loading: Promise<KokoroLike> | null = null

  constructor(opts: { loader?: KokoroLoader; backend?: KokoroBackend } = {}) {
    this.loader = opts.loader ?? defaultLoader
    this.backend = opts.backend ?? selectKokoroBackend()
  }

  async voices(): Promise<Voice[]> {
    return KOKORO_VOICES
  }

  /**
   * Loads once and shares one in-flight promise, so the 448 chunks of a real
   * book download the model a single time — and two concurrent callers do
   * not each start their own 92MB download. A failure clears the promise so
   * the next attempt can retry rather than inheriting a cached rejection.
   */
  async load(onProgress?: (fraction: number) => void): Promise<KokoroLike> {
    if (this.model) return this.model
    if (!this.loading) {
      this.loading = this.loader(this.backend, onProgress)
        .then((model) => {
          this.model = model
          return model
        })
        .catch((err) => {
          this.loading = null
          throw err
        })
    }
    return this.loading
  }

  async synthesize(
    text: string,
    voiceId: string,
  ): Promise<{ pcm: Int16Array; sampleRate: number }> {
    if (text.length > MAX_CHARS) {
      throw new TtsProviderError(
        this.id,
        `Text too long for one request: ${text.length} characters exceeds ${MAX_CHARS}`,
      )
    }
    let model: KokoroLike
    try {
      model = await this.load()
    } catch (err) {
      throw new TtsProviderError(
        this.id,
        `Could not load the Kokoro model: ${err instanceof Error ? err.message : String(err)}`,
      )
    }
    try {
      const audio = await model.generate(text, { voice: voiceId || DEFAULT_KOKORO_VOICE })
      return { pcm: floatToPcm16(audio.audio), sampleRate: audio.sampling_rate }
    } catch (err) {
      throw new TtsProviderError(
        this.id,
        err instanceof Error ? err.message : String(err),
      )
    }
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run lib/adapters/tts/__tests__/kokoro.test.ts`
Expected: PASS, 14 tests.

If `kokoro-js` has no bundled types and `import('kokoro-js')` fails `tsc`, add a minimal declaration at `types/kokoro-js.d.ts` declaring the module with `KokoroTTS.from_pretrained`. Do not use `any` — declare the shape you actually call.

- [ ] **Step 5: Verify the whole gate, then commit**

```bash
npm run verify
git add package.json package-lock.json lib/adapters/tts/kokoro.ts lib/adapters/tts/__tests__/kokoro.test.ts types/kokoro-js.d.ts
git commit -m "feat: add the browser-side Kokoro TTS provider"
```

---

### Task 4: MP3 validation for uploads

**Files:**
- Modify: `lib/audio/mp3.ts` (append; do not touch `encodeMp3` or `durationMs`)
- Test: `lib/audio/__tests__/mp3.test.ts` (extend; do not rewrite)

**Interfaces:**
- Consumes: nothing
- Produces: `MAX_RENDITION_BYTES = 4_000_000`, `assertMp3(bytes: Uint8Array): void`

Until now every byte reaching storage was produced by our own encoder on the server. The upload route accepts bytes from a browser, so something must check they are actually MP3 before they are stored and later served back with `Content-Type: audio/mpeg`. This is not a defence against the owner uploading junk into their own audiobook — it is a guard against a mislabelled blob being served as audio, and against an upload large enough to be rejected by the platform anyway.

Vercel caps request bodies at 4.5MB; the cap here is deliberately below that so the failure is ours, with a clear message, rather than the platform's.

- [ ] **Step 1: Write the failing test**

Append to `lib/audio/__tests__/mp3.test.ts`:
```ts
import { assertMp3, MAX_RENDITION_BYTES, encodeMp3 } from '../mp3'

describe('assertMp3', () => {
  const tone = (seconds: number) => {
    const pcm = new Int16Array(24000 * seconds)
    for (let i = 0; i < pcm.length; i += 1) {
      pcm[i] = Math.round(Math.sin((i / 24000) * 440 * 2 * Math.PI) * 8000)
    }
    return pcm
  }

  it('accepts audio produced by our own encoder', () => {
    expect(() => assertMp3(encodeMp3(tone(1), 24000))).not.toThrow()
  })

  it('rejects an empty body', () => {
    expect(() => assertMp3(new Uint8Array(0))).toThrow(/empty/i)
  })

  it('rejects bytes that are not an MPEG frame', () => {
    expect(() => assertMp3(new Uint8Array([0x00, 0x01, 0x02, 0x03]))).toThrow(/not.*mp3/i)
  })

  it('rejects a PNG masquerading as audio', () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    expect(() => assertMp3(png)).toThrow(/not.*mp3/i)
  })

  it('accepts a file that opens with an ID3 tag', () => {
    const id3 = new Uint8Array(16)
    id3.set([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x0a], 0)
    expect(() => assertMp3(id3)).not.toThrow()
  })

  it('rejects a body over the size cap', () => {
    const tooBig = new Uint8Array(MAX_RENDITION_BYTES + 1)
    tooBig[0] = 0xff
    tooBig[1] = 0xfb
    expect(() => assertMp3(tooBig)).toThrow(/too large/i)
  })

  it('caps below the platform body limit so our message wins', () => {
    expect(MAX_RENDITION_BYTES).toBeLessThan(4_500_000)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/audio/__tests__/mp3.test.ts`
Expected: FAIL — `assertMp3` is not exported.

- [ ] **Step 3: Write the implementation**

Append to `lib/audio/mp3.ts`:
```ts
/**
 * Below Vercel's 4.5MB request body cap, so an over-sized upload fails with
 * our message rather than the platform's opaque one. A 4,500-character chunk
 * at 64kbps is roughly 560KB, so this leaves ample headroom.
 */
export const MAX_RENDITION_BYTES = 4_000_000

/**
 * Uploaded audio is generated in the browser, so unlike server-side renditions
 * it is not inherently trustworthy. This checks the bytes really are MPEG
 * audio before they are stored and later served as `audio/mpeg`.
 *
 * An MPEG audio frame starts with eleven set sync bits: 0xFF then the top
 * three bits of the next byte. Some encoders emit an ID3v2 tag first, which
 * starts with the ASCII "ID3".
 */
export function assertMp3(bytes: Uint8Array): void {
  if (bytes.length === 0) {
    throw new Error('Audio body is empty')
  }
  if (bytes.length > MAX_RENDITION_BYTES) {
    throw new Error(
      `Audio body is too large: ${bytes.length} bytes exceeds ${MAX_RENDITION_BYTES}`,
    )
  }
  const id3 = bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33
  const frameSync = bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0
  if (!id3 && !frameSync) {
    throw new Error('Audio body is not MP3 data')
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run lib/audio/__tests__/mp3.test.ts`
Expected: PASS — the pre-existing encoder tests plus 7 new ones. Confirm the pre-existing ones still pass unchanged.

- [ ] **Step 5: Commit**

```bash
git add lib/audio/mp3.ts lib/audio/__tests__/mp3.test.ts
git commit -m "feat: validate uploaded audio is really MP3 and within size"
```

---

### Task 5: Split the pipeline into prepare and store

**Files:**
- Modify: `lib/pipeline/synthesize.ts` (append two exported functions; **do not change `synthesizeChunk`, `cachedRendition`, `bookProgress`, or any existing helper**)
- Test: `lib/pipeline/__tests__/synthesize.test.ts` (extend; do not rewrite)

**Interfaces:**
- Consumes: `encodeMp3`, `durationMs`, `assertMp3`, `MAX_RENDITION_BYTES` (Task 4, `@/lib/audio/mp3`); existing private helpers `ownedChunk`, `hit`, `findRendition`, `unparkBook`, `isUniqueViolation`, `renditionKey` in this same file; `TextNormalizer`; `AudioStorage`
- Produces:
```ts
type PrepareResult =
  | { cached: true; renditionId: string; durationMs: number }
  | { cached: false; text: string }

function prepareChunk(
  userId: string, chunkId: string, providerId: string, voiceId: string,
  deps: { normalizer: TextNormalizer },
): Promise<PrepareResult>

function storeRendition(
  userId: string, chunkId: string, providerId: string, voiceId: string,
  mp3: Uint8Array, reportedDurationMs: number,
  deps: { storage: AudioStorage },
): Promise<{ renditionId: string; durationMs: number; cached: boolean }>
```

**These two functions are `synthesizeChunk` cut in half**, with the browser doing the middle. `prepareChunk` is everything up to and including normalization; `storeRendition` is everything from the finished bytes onward. They live in this file rather than a new one because they reuse its private helpers — `hit`'s status repair, `isUniqueViolation`'s concurrent-insert recovery and `unparkBook` are subtle and must not be reimplemented.

The server-side path stays exactly as it is. Its tests are load-bearing and must keep passing untouched, in particular `normalizes only once across a voice switch` and `parks the book as quota_exhausted rather than failing the chunk`.

Duration is reported by the client. It is sanity-checked but not recomputed: parsing MP3 frame headers server-side to recover a duration the client already knows would be real work to defend against a user mislabelling their own audiobook.

- [ ] **Step 1: Write the failing test**

Append to `lib/pipeline/__tests__/synthesize.test.ts`, inside the existing `describe.skipIf(!TEST_DB)` block so it uses the same real Postgres and the same scoped-by-id cleanup:
```ts
describe('prepareChunk and storeRendition', () => {
  it('returns the text to speak and persists the normalization once', async () => {
    const { chunkId } = await seedChunk('Dr. Smith paid $5.')
    const first = await prepare.prepareChunk(userId, chunkId, 'kokoro', 'af_heart', {
      normalizer: new RulesNormalizer(),
    })
    expect(first.cached).toBe(false)
    if (first.cached) throw new Error('unreachable')
    expect(first.text).toContain('Doctor')

    const [row] = await db.select().from(schema.chunks).where(eq(schema.chunks.id, chunkId))
    expect(row.normalizedText).toBe(first.text)
    expect(row.normalizerId).toBe('rules')
  })

  it('does not re-normalize a chunk that already has text', async () => {
    const { chunkId } = await seedChunk('Dr. Smith paid $5.')
    const normalize = vi.fn(async (t: string) => `normalized:${t}`)
    const spy = { id: 'spy', normalize }
    await prepare.prepareChunk(userId, chunkId, 'kokoro', 'af_heart', { normalizer: spy })
    await prepare.prepareChunk(userId, chunkId, 'kokoro', 'bm_george', { normalizer: spy })
    expect(normalize).toHaveBeenCalledTimes(1)
  })

  it('short-circuits when a rendition already exists for that voice', async () => {
    const { chunkId } = await seedChunk('Hello there.')
    const normalize = vi.fn(async (t: string) => t)
    await prepare.prepareChunk(userId, chunkId, 'kokoro', 'af_heart', {
      normalizer: { id: 'spy', normalize },
    })
    await prepare.storeRendition(userId, chunkId, 'kokoro', 'af_heart', mp3Fixture(), 1000, {
      storage,
    })
    normalize.mockClear()

    const again = await prepare.prepareChunk(userId, chunkId, 'kokoro', 'af_heart', {
      normalizer: { id: 'spy', normalize },
    })
    expect(again.cached).toBe(true)
    expect(normalize).not.toHaveBeenCalled()
  })

  it('refuses a chunk belonging to another user', async () => {
    const { chunkId } = await seedChunk('Hello there.')
    await expect(
      prepare.prepareChunk(otherUserId, chunkId, 'kokoro', 'af_heart', {
        normalizer: new RulesNormalizer(),
      }),
    ).rejects.toThrow(NotFoundError)
    await expect(
      prepare.storeRendition(otherUserId, chunkId, 'kokoro', 'af_heart', mp3Fixture(), 1000, {
        storage,
      }),
    ).rejects.toThrow(NotFoundError)
  })

  it('stores the bytes, records the rendition and marks the chunk ready', async () => {
    const { chunkId } = await seedChunk('Hello there.')
    const bytes = mp3Fixture()
    const result = await prepare.storeRendition(
      userId, chunkId, 'kokoro', 'af_heart', bytes, 2500, { storage },
    )
    expect(result.cached).toBe(false)
    expect(result.durationMs).toBe(2500)

    const [rendition] = await db
      .select()
      .from(schema.audioRenditions)
      .where(eq(schema.audioRenditions.id, result.renditionId))
    expect(await storage.get(rendition.storageKey)).toEqual(bytes)

    const [row] = await db.select().from(schema.chunks).where(eq(schema.chunks.id, chunkId))
    expect(row.status).toBe('ready')
  })

  it('un-parks a quota_exhausted book on a successful store', async () => {
    const { chunkId, bookId } = await seedChunk('Hello there.')
    await db
      .update(schema.books)
      .set({ status: 'quota_exhausted' })
      .where(eq(schema.books.id, bookId))
    await prepare.storeRendition(userId, chunkId, 'kokoro', 'af_heart', mp3Fixture(), 1000, {
      storage,
    })
    const [book] = await db.select().from(schema.books).where(eq(schema.books.id, bookId))
    expect(book.status).toBe('ready')
  })

  it('treats a repeat upload for the same voice as a cache hit', async () => {
    const { chunkId } = await seedChunk('Hello there.')
    const first = await prepare.storeRendition(
      userId, chunkId, 'kokoro', 'af_heart', mp3Fixture(), 1000, { storage },
    )
    const second = await prepare.storeRendition(
      userId, chunkId, 'kokoro', 'af_heart', mp3Fixture(), 1000, { storage },
    )
    expect(second.cached).toBe(true)
    expect(second.renditionId).toBe(first.renditionId)

    const rows = await db
      .select()
      .from(schema.audioRenditions)
      .where(eq(schema.audioRenditions.chunkId, chunkId))
    expect(rows).toHaveLength(1)
  })

  it('rejects bytes that are not MP3 without storing anything', async () => {
    const { chunkId } = await seedChunk('Hello there.')
    await expect(
      prepare.storeRendition(
        userId, chunkId, 'kokoro', 'af_heart', new Uint8Array([1, 2, 3]), 1000, { storage },
      ),
    ).rejects.toThrow(/not.*mp3/i)
    const rows = await db
      .select()
      .from(schema.audioRenditions)
      .where(eq(schema.audioRenditions.chunkId, chunkId))
    expect(rows).toHaveLength(0)
  })

  it('rejects a nonsensical duration', async () => {
    const { chunkId } = await seedChunk('Hello there.')
    await expect(
      prepare.storeRendition(userId, chunkId, 'kokoro', 'af_heart', mp3Fixture(), 0, { storage }),
    ).rejects.toThrow(/duration/i)
    await expect(
      prepare.storeRendition(
        userId, chunkId, 'kokoro', 'af_heart', mp3Fixture(), 60 * 60 * 1000, { storage },
      ),
    ).rejects.toThrow(/duration/i)
  })
})
```

Add near the other imports in that file:
```ts
import * as prepare from '@/lib/pipeline/synthesize'
import { encodeMp3 } from '@/lib/audio/mp3'

/** Real MP3 bytes, so assertMp3 is exercised rather than bypassed. */
function mp3Fixture(): Uint8Array {
  return encodeMp3(new Int16Array(24000), 24000)
}
```

Reuse the file's existing fixture helper for creating a user, book, chapter and chunk. If it does not already expose one returning `{ chunkId, bookId }`, extract the setup the existing tests share into `seedChunk(rawText: string)` **without changing what those tests assert**, and give the file a second user id (`otherUserId`) created and cleaned up the same scoped way.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/pipeline/__tests__/synthesize.test.ts`
Expected: FAIL — `prepareChunk` is not exported. If it reports tests as **skipped**, `DATABASE_URL_TEST` is not reaching vitest; fix that before continuing, because a skipped database test proves nothing.

- [ ] **Step 3: Write the implementation**

Append to `lib/pipeline/synthesize.ts`:
```ts
export type PrepareResult =
  | { cached: true; renditionId: string; durationMs: number }
  | { cached: false; text: string }

/**
 * The first half of synthesizeChunk, for providers that run in the browser.
 * Ownership, the cache short-circuit and normalization all stay on the
 * server — normalization in particular must happen exactly once per chunk
 * and be persisted with the normalizer that produced it, which a browser
 * cannot be trusted to coordinate across 448 chunks.
 */
export async function prepareChunk(
  userId: string,
  chunkId: string,
  providerId: string,
  voiceId: string,
  deps: { normalizer: TextNormalizer },
): Promise<PrepareResult> {
  const { chunk } = await ownedChunk(userId, chunkId)

  const cached = await hit(chunk, chunkId, providerId, voiceId)
  if (cached) {
    return { cached: true, renditionId: cached.renditionId, durationMs: cached.durationMs }
  }

  let normalized = chunk.normalizedText
  if (!normalized) {
    await db.update(chunks).set({ status: 'normalizing' }).where(eq(chunks.id, chunkId))
    normalized = await deps.normalizer.normalize(chunk.rawText)
    await db
      .update(chunks)
      .set({
        normalizedText: normalized,
        normalizerId: deps.normalizer.id,
        status: 'normalized',
      })
      .where(eq(chunks.id, chunkId))
  }

  await db.update(chunks).set({ status: 'synthesizing' }).where(eq(chunks.id, chunkId))
  return { cached: false, text: normalized }
}

/** A chunk of narration longer than this is a client bug, not a long sentence. */
const MAX_RENDITION_MS = 30 * 60 * 1000

/**
 * The second half of synthesizeChunk: the browser has produced MP3 bytes,
 * and from here the handling is identical to the server-side path — same
 * storage key, same unique constraint, same concurrent-insert recovery,
 * same book un-parking.
 *
 * The duration is reported by the client rather than recomputed. Parsing MP3
 * frame headers to recover a number the client already knows would only
 * defend against a user mislabelling the duration of their own audiobook.
 */
export async function storeRendition(
  userId: string,
  chunkId: string,
  providerId: string,
  voiceId: string,
  mp3: Uint8Array,
  reportedDurationMs: number,
  deps: { storage: AudioStorage },
): Promise<{ renditionId: string; durationMs: number; cached: boolean }> {
  const { chunk, bookId } = await ownedChunk(userId, chunkId)

  assertMp3(mp3)
  if (
    !Number.isFinite(reportedDurationMs) ||
    reportedDurationMs <= 0 ||
    reportedDurationMs > MAX_RENDITION_MS
  ) {
    throw new Error(`Invalid audio duration: ${reportedDurationMs}ms`)
  }

  const existing = await hit(chunk, chunkId, providerId, voiceId)
  if (existing) {
    await unparkBook(bookId)
    return existing
  }

  try {
    const key = renditionKey(chunkId, providerId, voiceId)
    await deps.storage.put(key, mp3, 'audio/mpeg')

    let rendition: { id: string; durationMs: number }
    try {
      ;[rendition] = await db
        .insert(audioRenditions)
        .values({
          chunkId,
          providerId,
          voiceId,
          storageKey: key,
          durationMs: Math.round(reportedDurationMs),
        })
        .returning({ id: audioRenditions.id, durationMs: audioRenditions.durationMs })
    } catch (insertErr) {
      if (isUniqueViolation(insertErr)) {
        const winner = await findRendition(chunkId, providerId, voiceId)
        if (winner) {
          await db
            .update(chunks)
            .set({ status: 'ready', errorMessage: null })
            .where(eq(chunks.id, chunkId))
          await unparkBook(bookId)
          return { renditionId: winner.id, durationMs: winner.durationMs, cached: true }
        }
      }
      throw insertErr
    }

    await db
      .update(chunks)
      .set({ status: 'ready', errorMessage: null })
      .where(eq(chunks.id, chunkId))
    await unparkBook(bookId)

    return { renditionId: rendition.id, durationMs: rendition.durationMs, cached: false }
  } catch (err) {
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
}
```

Add `assertMp3` to the existing `@/lib/audio/mp3` import at the top of the file.

Note the deliberate ordering in `storeRendition`: validation runs **before** the cache check and before any write, so a malformed upload never marks a chunk failed for a chunk that was already fine.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run lib/pipeline/__tests__/synthesize.test.ts`
Expected: PASS — all pre-existing tests plus 9 new ones, none skipped.

- [ ] **Step 5: Commit**

```bash
git add lib/pipeline/synthesize.ts lib/pipeline/__tests__/synthesize.test.ts
git commit -m "feat: split the pipeline into prepare and store halves"
```

---

### Task 6: Prepare and upload routes

**Files:**
- Create: `app/api/chunks/[id]/prepare/route.ts`
- Create: `app/api/chunks/[id]/rendition/route.ts`
- Modify: `lib/api/validation.ts` (append; do not rewrite)
- Test: `app/api/__tests__/browser-synthesis-validation.test.ts`

**Interfaces:**
- Consumes: `requireUserId` (`@/lib/auth`); `isUnauthorized`, `ValidationError` (`@/lib/api/validation`); `NotFoundError` (`@/lib/pipeline/ingest`); `prepareChunk`, `storeRendition` (Task 5); `createNormalizer`, `ttsProviderId`, `getAdapters` (`@/lib/adapters`); `resolveGeminiKey` (`@/lib/keys`); `MAX_RENDITION_BYTES` (Task 4)
- Produces:
  - `POST /api/chunks/[id]/prepare` body `{ voiceId }` → `{ cached: true, renditionId, durationMs }` or `{ cached: false, text }`
  - `POST /api/chunks/[id]/rendition?voice=<id>&duration=<ms>` body: raw `audio/mpeg` → `{ renditionId, durationMs, cached }`
  - `parsePrepareBody(body: unknown): { voiceId: string }` in `lib/api/validation.ts`

**Auth is machine-enforced and the check now verifies the variant**: a `route.ts` must call `requireUserId()`, not `requireUserIdOrRedirect()`. Call it first, in its own try/catch, return 401 only via `isUnauthorized(err)` and 500 otherwise — a bare `catch { return 401 }` reports a database outage as "Unauthorized", which this project has shipped once already.

The upload takes raw bytes rather than multipart or base64: base64 inflates by a third against a 4.5MB platform cap, and multipart parsing buys nothing for a single binary body.

`prepare` resolves the normalizer, which may be the Gemini one, so it resolves the user's key — but a missing key must NOT fail here: `createNormalizer` degrades to the rules normalizer by design. Do not add a `MissingApiKeyError` branch to these routes; Kokoro needs no key at all, and that is the whole point of this phase.

- [ ] **Step 1: Write the failing test**

`app/api/__tests__/browser-synthesis-validation.test.ts`:
```ts
import { describe, it, expect } from 'vitest'
import { parsePrepareBody, ValidationError } from '@/lib/api/validation'

describe('parsePrepareBody', () => {
  it('accepts a voice id', () => {
    expect(parsePrepareBody({ voiceId: 'af_heart' })).toEqual({ voiceId: 'af_heart' })
  })

  it('rejects a missing voice', () => {
    expect(() => parsePrepareBody({})).toThrow(ValidationError)
  })

  it('rejects a non-string voice', () => {
    expect(() => parsePrepareBody({ voiceId: 42 })).toThrow(ValidationError)
    expect(() => parsePrepareBody({ voiceId: ['af_heart'] })).toThrow(ValidationError)
  })

  it('rejects an empty or whitespace-only voice', () => {
    expect(() => parsePrepareBody({ voiceId: '' })).toThrow(ValidationError)
    expect(() => parsePrepareBody({ voiceId: '   ' })).toThrow(ValidationError)
  })

  it('rejects an absurdly long voice id', () => {
    expect(() => parsePrepareBody({ voiceId: 'a'.repeat(200) })).toThrow(ValidationError)
  })

  it('rejects a non-object body', () => {
    expect(() => parsePrepareBody(null)).toThrow(ValidationError)
    expect(() => parsePrepareBody('af_heart')).toThrow(ValidationError)
    expect(() => parsePrepareBody([])).toThrow(ValidationError)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run app/api/__tests__/browser-synthesis-validation.test.ts`
Expected: FAIL — `parsePrepareBody` is not exported.

- [ ] **Step 3: Write the validator**

Append to `lib/api/validation.ts`:
```ts
export function parsePrepareBody(body: unknown): { voiceId: string } {
  const record = asRecord(body)
  const voiceId = record.voiceId
  if (typeof voiceId !== 'string' || voiceId.trim().length === 0) {
    throw new ValidationError('voiceId is required')
  }
  if (voiceId.length > 100) {
    throw new ValidationError('voiceId is too long')
  }
  return { voiceId }
}
```

Use the file's existing `asRecord` helper — it already rejects `null`, arrays and non-objects, and the existing parsers all go through it.

- [ ] **Step 4: Write the prepare route**

`app/api/chunks/[id]/prepare/route.ts`:
```ts
import { NextResponse } from 'next/server'
import { requireUserId } from '@/lib/auth'
import { isUnauthorized, parsePrepareBody, ValidationError } from '@/lib/api/validation'
import { prepareChunk } from '@/lib/pipeline/synthesize'
import { createNormalizer, ttsProviderId } from '@/lib/adapters'
import { resolveGeminiKey } from '@/lib/keys'
import { NotFoundError } from '@/lib/pipeline/ingest'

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
    const { voiceId } = parsePrepareBody(body)
    // A missing key is fine here: createNormalizer degrades to the rules
    // normalizer, and Kokoro needs no key at all.
    const apiKey = await resolveGeminiKey(userId)
    const normalizer = createNormalizer(apiKey)
    const result = await prepareChunk(userId, id, ttsProviderId(), voiceId, { normalizer })
    return NextResponse.json(result)
  } catch (err) {
    if (err instanceof ValidationError) {
      return NextResponse.json({ error: err.message }, { status: 400 })
    }
    if (err instanceof NotFoundError) {
      return NextResponse.json({ error: 'Chunk not found' }, { status: 404 })
    }
    return NextResponse.json({ error: 'Failed to prepare chunk' }, { status: 500 })
  }
}
```

- [ ] **Step 5: Write the upload route**

`app/api/chunks/[id]/rendition/route.ts`:
```ts
import { NextResponse } from 'next/server'
import { requireUserId } from '@/lib/auth'
import { isUnauthorized } from '@/lib/api/validation'
import { storeRendition } from '@/lib/pipeline/synthesize'
import { getAdapters, ttsProviderId } from '@/lib/adapters'
import { MAX_RENDITION_BYTES } from '@/lib/audio/mp3'
import { NotFoundError } from '@/lib/pipeline/ingest'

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

  const { id } = await params
  const url = new URL(request.url)
  const voiceId = url.searchParams.get('voice') ?? ''
  const duration = Number(url.searchParams.get('duration'))
  if (!voiceId) {
    return NextResponse.json({ error: 'voice is required' }, { status: 400 })
  }

  let bytes: Uint8Array
  try {
    bytes = new Uint8Array(await request.arrayBuffer())
  } catch {
    return NextResponse.json({ error: 'Could not read the audio body' }, { status: 400 })
  }
  // Checked here as well as in storeRendition so an oversized body is
  // rejected before it reaches storage or the database.
  if (bytes.length > MAX_RENDITION_BYTES) {
    return NextResponse.json({ error: 'Audio body is too large' }, { status: 413 })
  }

  try {
    const { storage } = getAdapters()
    const result = await storeRendition(
      userId, id, ttsProviderId(), voiceId, bytes, duration, { storage },
    )
    return NextResponse.json(result)
  } catch (err) {
    if (err instanceof NotFoundError) {
      return NextResponse.json({ error: 'Chunk not found' }, { status: 404 })
    }
    if (
      err instanceof Error &&
      (/not mp3|is empty|too large|Invalid audio duration/i.test(err.message))
    ) {
      return NextResponse.json({ error: err.message }, { status: 400 })
    }
    return NextResponse.json({ error: 'Failed to store audio' }, { status: 500 })
  }
}
```

- [ ] **Step 6: Verify auth coverage still passes**

Run: `npx vitest run app/__tests__/auth-coverage.test.ts`
Expected: PASS. It now checks the variant per file kind, so a `route.ts` calling `requireUserIdOrRedirect()` fails by name.

- [ ] **Step 7: Run the gate and commit**

```bash
npm run verify
git add app/api/chunks/\[id\]/prepare/route.ts app/api/chunks/\[id\]/rendition/route.ts lib/api/validation.ts app/api/__tests__/browser-synthesis-validation.test.ts
git commit -m "feat: add prepare and rendition-upload routes"
```

---

### Task 7: Select Kokoro from the environment

**Files:**
- Modify: `lib/adapters/index.ts`
- Modify: `.env.example`
- Test: `lib/adapters/__tests__/index.test.ts` (extend; do not rewrite)

**Interfaces:**
- Consumes: `KokoroTtsProvider` (Task 3)
- Produces: `selectTtsKind` gains `'kokoro'`; `ttsProviderId` returns `'kokoro'`; `createTtsProvider` throws a clear error for kokoro on the server

**The asymmetry to preserve:** a missing API key is fatal for Gemini TTS but degrades gracefully to the rules normalizer for normalization. Kokoro adds a third case — it needs no key at all, so `TTS_PROVIDER=kokoro` must never produce a key error.

`createTtsProvider` is a **server-side** factory. Kokoro cannot run there: it would download 92MB per cold start and cannot reach the user's GPU. So asking the server factory for kokoro is a programming error, and must fail with a message that says where the provider actually runs — not silently downgrade to another provider, which would spend quota the user thinks they are not spending.

- [ ] **Step 1: Write the failing test**

Append to `lib/adapters/__tests__/index.test.ts`:
```ts
describe('kokoro selection', () => {
  it('selects kokoro when asked', () => {
    expect(selectTtsKind({ TTS_PROVIDER: 'kokoro' })).toBe('kokoro')
  })

  it('names kokoro as the provider id, so renditions key on it', () => {
    expect(ttsProviderId({ TTS_PROVIDER: 'kokoro' })).toBe('kokoro')
  })

  it('returns the real kind rather than collapsing everything into gemini', () => {
    expect(ttsProviderId({ TTS_PROVIDER: 'mock' })).toBe('mock')
    expect(ttsProviderId({ TTS_PROVIDER: 'gemini', GEMINI_API_KEY: 'k' })).toBe('gemini')
    expect(ttsProviderId({ TTS_PROVIDER: 'kokoro' })).toBe('kokoro')
  })

  it('never demands an API key for kokoro', () => {
    expect(() => selectTtsKind({ TTS_PROVIDER: 'kokoro', GEMINI_API_KEY: '' })).not.toThrow()
  })

  it('refuses to build kokoro on the server, naming where it runs', () => {
    expect(() => createTtsProvider(null, { TTS_PROVIDER: 'kokoro' })).toThrow(/browser/i)
  })

  it('does not silently downgrade kokoro to a key-spending provider', () => {
    expect(() => createTtsProvider('a-key', { TTS_PROVIDER: 'kokoro' })).toThrow(/browser/i)
  })

  it('still selects gemini by default', () => {
    expect(selectTtsKind({})).toBe('gemini')
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/adapters/__tests__/index.test.ts`
Expected: FAIL — `'kokoro'` is not an accepted `TTS_PROVIDER`.

- [ ] **Step 3: Write the implementation**

In `lib/adapters/index.ts`, add `'kokoro'` to the `TtsKind` union and to `selectTtsKind`'s accepted values, and in `createTtsProvider` add, **before** the Gemini key check:
```ts
  if (kind === 'kokoro') {
    throw new Error(
      'The Kokoro provider runs in the browser, not on the server. ' +
        'The browser synthesizes and uploads its audio to /api/chunks/[id]/rendition.',
    )
  }
```

**`ttsProviderId` must also change, and getting this wrong is silent data corruption.** It currently reads:

```ts
export function ttsProviderId(env: StorageEnv = process.env): string {
  return selectTtsKind(env) === 'mock' ? 'mock' : 'gemini'
}
```

That ternary collapses everything that is not `mock` into `'gemini'`. Widen the union without touching it and every Kokoro rendition is stored under `providerId: 'gemini'` — the cache would then serve Kokoro audio to a user who asked for Gemini, and `bookProgress` would count the wrong renditions. Replace the body with a pass-through:

```ts
export function ttsProviderId(env: StorageEnv = process.env): string {
  return selectTtsKind(env)
}
```

This string is persisted in the unique key `(chunkId, providerId, voiceId)` and read by `bookProgress` and both new routes, so it must name the provider that actually produced the audio.

- [ ] **Step 4: Document the variable**

In `.env.example`, under the Synthesis block:
```
# TTS_PROVIDER=gemini   # gemini | kokoro | mock
# kokoro runs in your browser: no API key, no quota, no cost. The model is
# downloaded once (92MB on WASM, 326MB on WebGPU) and cached by the browser.
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npx vitest run lib/adapters/__tests__/index.test.ts`
Expected: PASS — pre-existing tests plus 6 new ones.

- [ ] **Step 6: Commit**

```bash
git add lib/adapters/index.ts lib/adapters/__tests__/index.test.ts .env.example
git commit -m "feat: select the Kokoro provider from the environment"
```

---

### Task 8: The browser-side runner

**Files:**
- Create: `lib/synthesis/browser-runner.ts`
- Test: `lib/synthesis/__tests__/browser-runner.test.ts`

**Interfaces:**
- Consumes: `RunnerEvent` (`./runner`); `TtsProvider` (`@/lib/adapters/tts/types`); `encodeMp3`, `durationMs` (`@/lib/audio/mp3`); `POST /api/chunks/[id]/prepare` and `POST /api/chunks/[id]/rendition` (Task 6)
- Produces:
```ts
function synthesizeBookInBrowser(opts: {
  chunkIds: string[]
  voiceId: string
  provider: TtsProvider
  onEvent: (event: RunnerEvent) => void
  signal?: AbortSignal
  fetchImpl?: typeof fetch
}): Promise<void>
```

This is the browser twin of `synthesizeBook`. Per chunk: POST `prepare` → if cached, count it and move on → otherwise `provider.synthesize(text, voiceId)` → `encodeMp3` → POST the bytes to `rendition`.

**It reuses `RunnerEvent` unchanged**, so `SynthesisPanel` needs no new event handling. Keep the behaviours the server runner's reviews established, because they are the same behaviours for the same reasons:
- strictly sequential — one chunk at a time, no concurrency or batching
- stop after **5 consecutive** failures, emitting `{type:'stalled', failures}`; any success resets the counter
- honour the `AbortSignal` both between chunks and by passing it to every `fetch`, emitting `{type:'aborted'}` and never a spurious `error` for the cancelled request
- emit `{type:'progress', done, total}` counting successes, and `{type:'done'}` at the end

`{type:'quota'}` is unreachable here — Kokoro has no quota — but the union keeps it, and the loop still stops on a 429 should a future browser provider have one.

- [ ] **Step 1: Write the failing test**

`lib/synthesis/__tests__/browser-runner.test.ts`:
```ts
import { describe, it, expect, vi } from 'vitest'
import { synthesizeBookInBrowser } from '../browser-runner'
import type { RunnerEvent } from '../runner'
import type { TtsProvider } from '@/lib/adapters/tts/types'

function provider(overrides: Partial<TtsProvider> = {}): TtsProvider {
  return {
    id: 'kokoro',
    runsIn: 'browser',
    canPersist: true,
    limits: { maxChars: 4500, rpm: null },
    voices: async () => [],
    synthesize: async () => ({ pcm: new Int16Array(2400), sampleRate: 24000 }),
    ...overrides,
  }
}

const prepared = (text = 'Hello there.') => ({
  ok: true,
  status: 200,
  json: async () => ({ cached: false, text }),
})
const cachedHit = { ok: true, status: 200, json: async () => ({ cached: true }) }
const stored = { ok: true, status: 200, json: async () => ({ cached: false }) }
const failed = (status = 500, error = 'boom') => ({
  ok: false,
  status,
  json: async () => ({ error }),
})

function fetchScript(...responses: unknown[]) {
  const impl = vi.fn()
  for (const r of responses) impl.mockResolvedValueOnce(r)
  impl.mockResolvedValue(stored)
  return impl as unknown as typeof fetch
}

const events = () => {
  const seen: RunnerEvent[] = []
  return { seen, onEvent: (e: RunnerEvent) => seen.push(e) }
}

describe('synthesizeBookInBrowser', () => {
  it('prepares, synthesizes and uploads each chunk in order', async () => {
    const fetchImpl = fetchScript(prepared(), stored, prepared(), stored)
    const { seen, onEvent } = events()
    await synthesizeBookInBrowser({
      chunkIds: ['a', 'b'], voiceId: 'af_heart', provider: provider(), onEvent, fetchImpl,
    })
    const urls = (fetchImpl as ReturnType<typeof vi.fn>).mock.calls.map((c) => String(c[0]))
    expect(urls[0]).toBe('/api/chunks/a/prepare')
    expect(urls[1]).toContain('/api/chunks/a/rendition')
    expect(urls[2]).toBe('/api/chunks/b/prepare')
    expect(seen.at(-1)).toEqual({ type: 'done' })
  })

  it('skips synthesis entirely for an already-cached chunk', async () => {
    const synthesize = vi.fn(async () => ({ pcm: new Int16Array(10), sampleRate: 24000 }))
    const fetchImpl = fetchScript(cachedHit)
    const { seen, onEvent } = events()
    await synthesizeBookInBrowser({
      chunkIds: ['a'], voiceId: 'af_heart', provider: provider({ synthesize }), onEvent, fetchImpl,
    })
    expect(synthesize).not.toHaveBeenCalled()
    expect((fetchImpl as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(1)
    expect(seen).toContainEqual({ type: 'progress', done: 1, total: 1 })
  })

  it('sends the voice and a positive duration with the upload', async () => {
    const fetchImpl = fetchScript(prepared(), stored)
    const { onEvent } = events()
    await synthesizeBookInBrowser({
      chunkIds: ['a'], voiceId: 'bm_george', provider: provider(), onEvent, fetchImpl,
    })
    const [uploadUrl, init] = (fetchImpl as ReturnType<typeof vi.fn>).mock.calls[1]
    const url = new URL(String(uploadUrl), 'http://localhost')
    expect(url.searchParams.get('voice')).toBe('bm_george')
    expect(Number(url.searchParams.get('duration'))).toBeGreaterThan(0)
    expect((init as RequestInit).method).toBe('POST')
    expect((init as Record<string, unknown>).body).toBeInstanceOf(Uint8Array)
  })

  it('reports a failed chunk and continues with the rest', async () => {
    const fetchImpl = fetchScript(failed(500, 'prepare exploded'), prepared(), stored)
    const { seen, onEvent } = events()
    await synthesizeBookInBrowser({
      chunkIds: ['a', 'b'], voiceId: 'af_heart', provider: provider(), onEvent, fetchImpl,
    })
    expect(seen).toContainEqual({ type: 'error', message: 'prepare exploded' })
    expect(seen.at(-1)).toEqual({ type: 'done' })
  })

  it('surfaces a synthesis failure as an error event rather than throwing', async () => {
    const fetchImpl = fetchScript(prepared())
    const { seen, onEvent } = events()
    await synthesizeBookInBrowser({
      chunkIds: ['a'],
      voiceId: 'af_heart',
      provider: provider({
        synthesize: async () => {
          throw new Error('onnx exploded')
        },
      }),
      onEvent,
      fetchImpl,
    })
    expect(seen.some((e) => e.type === 'error' && /onnx exploded/.test(e.message))).toBe(true)
  })

  it('stops after five consecutive failures', async () => {
    const fetchImpl = fetchScript(...Array.from({ length: 10 }, () => failed()))
    const { seen, onEvent } = events()
    await synthesizeBookInBrowser({
      chunkIds: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'],
      voiceId: 'af_heart', provider: provider(), onEvent, fetchImpl,
    })
    expect((fetchImpl as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(5)
    expect(seen.at(-1)).toEqual({ type: 'stalled', failures: 5 })
  })

  it('resets the failure counter after a success', async () => {
    const fetchImpl = fetchScript(
      failed(), failed(), failed(), failed(),
      prepared(), stored,
      failed(), failed(), failed(), failed(),
    )
    const { seen, onEvent } = events()
    await synthesizeBookInBrowser({
      chunkIds: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'],
      voiceId: 'af_heart', provider: provider(), onEvent, fetchImpl,
    })
    expect(seen.at(-1)).toEqual({ type: 'done' })
  })

  it('stops immediately on a 429', async () => {
    const fetchImpl = fetchScript(failed(429, 'quota'))
    const { seen, onEvent } = events()
    await synthesizeBookInBrowser({
      chunkIds: ['a', 'b', 'c'], voiceId: 'af_heart', provider: provider(), onEvent, fetchImpl,
    })
    expect((fetchImpl as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(1)
    expect(seen.at(-1)).toEqual({ type: 'quota' })
  })

  it('emits aborted and dispatches nothing for an already-aborted signal', async () => {
    const controller = new AbortController()
    controller.abort()
    const fetchImpl = fetchScript()
    const { seen, onEvent } = events()
    await synthesizeBookInBrowser({
      chunkIds: ['a'], voiceId: 'af_heart', provider: provider(), onEvent,
      signal: controller.signal, fetchImpl,
    })
    expect((fetchImpl as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(0)
    expect(seen).toEqual([{ type: 'aborted' }])
  })

  it('passes the signal to fetch and reports no spurious error when cancelled', async () => {
    const controller = new AbortController()
    const impl = vi.fn(async (_url: unknown, init?: RequestInit) => {
      controller.abort()
      const err = new Error('The operation was aborted.')
      err.name = 'AbortError'
      expect(init?.signal).toBe(controller.signal)
      throw err
    })
    const { seen, onEvent } = events()
    await synthesizeBookInBrowser({
      chunkIds: ['a', 'b'], voiceId: 'af_heart', provider: provider(), onEvent,
      signal: controller.signal, fetchImpl: impl as unknown as typeof fetch,
    })
    expect(seen).toEqual([{ type: 'aborted' }])
  })

  it('handles an empty book', async () => {
    const fetchImpl = fetchScript()
    const { seen, onEvent } = events()
    await synthesizeBookInBrowser({
      chunkIds: [], voiceId: 'af_heart', provider: provider(), onEvent, fetchImpl,
    })
    expect((fetchImpl as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(0)
    expect(seen).toEqual([{ type: 'done' }])
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/synthesis/__tests__/browser-runner.test.ts`
Expected: FAIL — cannot resolve `../browser-runner`.

- [ ] **Step 3: Write the implementation**

`lib/synthesis/browser-runner.ts`:
```ts
import type { RunnerEvent } from './runner'
import type { TtsProvider } from '@/lib/adapters/tts/types'
import { encodeMp3, durationMs } from '@/lib/audio/mp3'

/** Same reasoning as the server runner: a systemic fault must not burn a whole book. */
const MAX_CONSECUTIVE_FAILURES = 5

type PrepareResponse =
  | { cached: true; renditionId: string; durationMs: number }
  | { cached: false; text: string }

async function errorMessage(response: { json(): Promise<unknown> }, status: number) {
  try {
    const detail = (await response.json()) as { error?: string }
    return detail.error ?? `Request failed (${status})`
  } catch {
    return `Request failed (${status})`
  }
}

/**
 * The browser twin of synthesizeBook, for providers that cannot run on the
 * server. The server still owns ownership checks, the rendition cache and
 * normalization; the browser only turns text into bytes and hands them back.
 */
export async function synthesizeBookInBrowser(opts: {
  chunkIds: string[]
  voiceId: string
  provider: TtsProvider
  onEvent: (event: RunnerEvent) => void
  signal?: AbortSignal
  fetchImpl?: typeof fetch
}): Promise<void> {
  const { chunkIds, voiceId, provider, onEvent, signal } = opts
  const doFetch = opts.fetchImpl ?? fetch
  const total = chunkIds.length
  let done = 0
  let consecutiveFailures = 0

  if (signal?.aborted) {
    onEvent({ type: 'aborted' })
    return
  }

  for (const chunkId of chunkIds) {
    if (signal?.aborted) {
      onEvent({ type: 'aborted' })
      return
    }

    try {
      const prepareResponse = await doFetch(`/api/chunks/${chunkId}/prepare`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ voiceId }),
        signal,
      })
      if (prepareResponse.status === 429) {
        onEvent({ type: 'quota' })
        return
      }
      if (!prepareResponse.ok) {
        throw new Error(await errorMessage(prepareResponse, prepareResponse.status))
      }

      const prepared = (await prepareResponse.json()) as PrepareResponse
      if (!prepared.cached) {
        const { pcm, sampleRate } = await provider.synthesize(prepared.text, voiceId)
        const mp3 = encodeMp3(pcm, sampleRate)
        const ms = durationMs(pcm.length, sampleRate)
        const uploadResponse = await doFetch(
          `/api/chunks/${chunkId}/rendition?voice=${encodeURIComponent(voiceId)}&duration=${ms}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'audio/mpeg' },
            body: mp3,
            signal,
          },
        )
        if (uploadResponse.status === 429) {
          onEvent({ type: 'quota' })
          return
        }
        if (!uploadResponse.ok) {
          throw new Error(await errorMessage(uploadResponse, uploadResponse.status))
        }
      }

      consecutiveFailures = 0
      done += 1
      onEvent({ type: 'progress', done, total })
    } catch (err) {
      // A cancelled request rejects here; that is the user stopping, not a
      // chunk failing, so it must not be counted or reported as an error.
      if (signal?.aborted) {
        onEvent({ type: 'aborted' })
        return
      }
      onEvent({ type: 'error', message: err instanceof Error ? err.message : String(err) })
      consecutiveFailures += 1
      if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
        onEvent({ type: 'stalled', failures: consecutiveFailures })
        return
      }
    }
  }

  if (signal?.aborted) {
    onEvent({ type: 'aborted' })
    return
  }
  onEvent({ type: 'done' })
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run lib/synthesis/__tests__/browser-runner.test.ts`
Expected: PASS, 11 tests.

- [ ] **Step 5: Prove the sequencing and stop rules are not vacuous**

Mutate and confirm each test fails, then revert each:
- fire the loop with `Promise.all` → the ordering test must fail
- delete `consecutiveFailures = 0` → the reset test must fail
- change the `stalled` return to `continue` → the five-failure test must fail
- remove `signal` from the fetch options → the signal-passing test must fail

Record the exact failure messages in your report. A test that passes under its mutation pins nothing.

- [ ] **Step 6: Commit**

```bash
git add lib/synthesis/browser-runner.ts lib/synthesis/__tests__/browser-runner.test.ts
git commit -m "feat: drive browser-side synthesis chunk by chunk"
```

---

### Task 9: Wire the browser path into the UI

**Files:**
- Modify: `components/synthesis/SynthesisPanel.tsx`
- Modify: `app/books/[id]/page.tsx`
- Modify: `components/player/VoiceSelector.tsx`
- Test: `components/synthesis/__tests__/SynthesisPanel.test.tsx` (extend; do not rewrite)

**Interfaces:**
- Consumes: `synthesizeBookInBrowser` (Task 8); `synthesizeBook`, `RunnerEvent` (`@/lib/synthesis/runner`); `KokoroTtsProvider` (Task 3); `KOKORO_VOICES`, `DEFAULT_KOKORO_VOICE` (Task 1); `GEMINI_VOICES`, `DEFAULT_GEMINI_VOICE`; `ttsProviderId` (`@/lib/adapters`)
- Produces: `<SynthesisPanel bookId chunkIds initialProgress providerId />`, `<VoiceSelector voices value onChange disabled />`

Two user-visible additions, and one prop change.

**The model download must be visible.** The first Generate on a fresh browser stalls for 92MB (or 326MB on WebGPU) with nothing happening. Without feedback that reads as a hung app, and a user who reloads mid-download pays for it twice. Show a distinct "Preparing the voice model" state with a percentage before any chunk work begins.

**The voice list now depends on the provider.** `VoiceSelector` currently imports `GEMINI_VOICES` directly; it must take the list as a prop so the same component serves both catalogues. The book page passes the right one for the configured provider.

- [ ] **Step 1: Write the failing test**

Append to `components/synthesis/__tests__/SynthesisPanel.test.tsx`:
```ts
describe('SynthesisPanel with a browser provider', () => {
  it('offers the Kokoro voices, not the Gemini ones', () => {
    render(<SynthesisPanel bookId="b1" chunkIds={['a']} providerId="kokoro"
      initialProgress={{ total: 1, ready: 0, failed: 0, status: 'ready' }} />)
    expect(screen.getByRole('combobox')).toBeInTheDocument()
    // Pick names unique to each catalogue: Aoede, Fenrir, Kore and Puck
    // appear in BOTH, so asserting on one of those proves nothing.
    expect(screen.getByRole('option', { name: /Heart/ })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /Zephyr/ })).toBeNull()
  })

  it('tells the user the voice model is downloading before any chunk work', async () => {
    render(<SynthesisPanel bookId="b1" chunkIds={['a']} providerId="kokoro"
      initialProgress={{ total: 1, ready: 0, failed: 0, status: 'ready' }} />)
    fireEvent.click(screen.getByRole('button', { name: /generate/i }))
    expect(await screen.findByText(/preparing the voice model/i)).toBeInTheDocument()
  })

  it('says the model downloads once and is cached', () => {
    render(<SynthesisPanel bookId="b1" chunkIds={['a']} providerId="kokoro"
      initialProgress={{ total: 1, ready: 0, failed: 0, status: 'ready' }} />)
    expect(screen.getByText(/downloaded once/i)).toBeInTheDocument()
  })

  it('keeps showing the Gemini voices for the server provider', () => {
    render(<SynthesisPanel bookId="b1" chunkIds={['a']} providerId="gemini"
      initialProgress={{ total: 1, ready: 0, failed: 0, status: 'ready' }} />)
    expect(screen.getByRole('option', { name: /Zephyr/ })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /Heart/ })).toBeNull()
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run components/synthesis/__tests__/SynthesisPanel.test.tsx`
Expected: FAIL — `providerId` is not a prop and the Kokoro voices are not offered.

- [ ] **Step 3: Make VoiceSelector take its voices as a prop**

In `components/player/VoiceSelector.tsx`, replace the direct `GEMINI_VOICES` import with a required `voices: Voice[]` prop and render from it. Update every existing call site. Its existing tests must keep passing — if one constructs the component without voices, pass `GEMINI_VOICES` explicitly there rather than reintroducing a default, so the dependency stays visible.

- [ ] **Step 4: Wire the panel**

In `components/synthesis/SynthesisPanel.tsx`:

1. Add `providerId: string` to the props.
2. Derive the catalogue and default once:
```ts
const isBrowserProvider = providerId === 'kokoro'
const voices = isBrowserProvider ? KOKORO_VOICES : GEMINI_VOICES
const [voiceId, setVoiceId] = useState(
  isBrowserProvider ? DEFAULT_KOKORO_VOICE : DEFAULT_GEMINI_VOICE,
)
const [modelProgress, setModelProgress] = useState<number | null>(null)
```
3. In `start()`, branch on the provider. For the browser path, construct the provider once, load the model with progress, then run the browser runner:
```ts
if (isBrowserProvider) {
  const { KokoroTtsProvider } = await import('@/lib/adapters/tts/kokoro')
  const provider = new KokoroTtsProvider()
  setModelProgress(0)
  try {
    // Downloading 92MB with no feedback is indistinguishable from a hang,
    // and a user who reloads mid-download pays the cost twice.
    await provider.load((fraction) => setModelProgress(fraction))
  } finally {
    setModelProgress(null)
  }
  await synthesizeBookInBrowser({
    chunkIds, voiceId, provider, onEvent: handle, signal: controller.signal,
  })
} else {
  await synthesizeBook({ chunkIds, voiceId, onEvent: handle, signal: controller.signal })
}
```
4. Render the download state above the progress line:
```tsx
{modelProgress !== null && (
  <p className="mb-4 text-sm text-neutral-400">
    Preparing the voice model… {Math.round(modelProgress * 100)}%
  </p>
)}
```
5. Add one line of standing copy for the browser provider, so the first-run wait is expected rather than alarming:
```tsx
{isBrowserProvider && (
  <p className="mb-4 text-sm text-neutral-400">
    Audio is generated on this device — no API key, no quota. The voice model is
    downloaded once and cached by your browser.
  </p>
)}
```

Leave the existing `quota`, `error`, `stalled`, `aborted` and `done` handling exactly as it is. The `switch` keeps its `never` exhaustiveness trap.

- [ ] **Step 5: Pass the provider from the page**

In `app/books/[id]/page.tsx`, import `ttsProviderId` from `@/lib/adapters` and pass `providerId={ttsProviderId()}` to `SynthesisPanel`. It is already used there to compute progress, so the value is consistent between the two.

- [ ] **Step 6: Run test to verify it passes**

Run: `npx vitest run components/synthesis/__tests__/SynthesisPanel.test.tsx`
Expected: PASS — pre-existing tests plus 4 new ones.

- [ ] **Step 7: Run the full gate**

```bash
npm run verify
```
Expected: tests, typecheck and build all green. The dynamic `import('@/lib/adapters/tts/kokoro')` must not pull `kokoro-js` into the server bundle — if the build complains about a Node-only or WASM dependency, keep the import dynamic and inside the browser branch rather than hoisting it.

- [ ] **Step 8: Commit**

```bash
git add components/synthesis/SynthesisPanel.tsx components/player/VoiceSelector.tsx app/books/\[id\]/page.tsx components/synthesis/__tests__/SynthesisPanel.test.tsx
git commit -m "feat: generate audiobooks in the browser with Kokoro"
```

---

## Manual verification

Automated tests never load the real model. Do this once at the end, and record what you observe:

```bash
TTS_PROVIDER=kokoro npm run dev
```

1. Open a book, confirm the voice list shows Kokoro names (Heart, Michael, Emma, George) and the "generated on this device" note.
2. Press Generate. Confirm "Preparing the voice model…" appears with a rising percentage on first run.
3. Confirm progress advances and MP3 files appear under `./storage`.
4. Open `/api/audio/<key>` for one of them and confirm it plays real speech.
5. Reload and press Generate again: it should complete almost instantly from cache, with no model download and no new files.
6. Switch to a different voice and regenerate one chunk: new audio, and the database's `chunks.normalized_text` for it must be unchanged — normalization must not re-run.

## Out of scope

Piper on the Raspberry Pi, and playback. Playback is still the next phase: this one makes the audio exist without a quota, but there is still no player in the app — a finished book is a set of MP3s reachable at `/api/audio/<key>`.
