# Local Voices Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Kokoro generates on the processor only, with q4 timestamped, and
the 38 English Piper voices generate beside it. The voice a book uses
decides which engine makes its audio.

**Architecture:** Two PRs. **PR A** deletes every WebGPU path and pins
Kokoro to `{ device: 'wasm', dtype: 'q4' }`. **PR B** brings over the
Piper spike and patches the stock Hugging Face models in the worker so they
report durations. It also adds `engineForVoice` / `renditionProviderId` so
renditions are keyed `piper` or `kokoro` by voice, and merges the two
catalogues into one grouped picker.

**Tech Stack:** Next.js, TypeScript, onnxruntime-web (WASM), kokoro-js
(vendored), the `phonemizer` package (eSpeak NG), esbuild, vitest, the
Cache API.

**Spec:** `docs/superpowers/specs/2026-10-13-local-voices-design.md`

## Global Constraints

- Kokoro model id stays `onnx-community/Kokoro-82M-v1.0-ONNX-timestamped`.
  The dtype is `q4` and the device is `wasm`. Download label `305MB`.
- ONNX Runtime threads: never set above its default
  `min(4, ceil(cores / 2))`.
- `TTS_PROVIDER=kokoro` keeps its value. It now means "voices that run in
  the browser".
- Rendition key `(chunkId, providerId, voiceId)`. Kokoro voices stay under
  `kokoro` and Piper voices go under `piper`. Nothing is migrated, and no
  voice id is ever renamed.
- Piper voices are the 38 English voices only. Multi-speaker voices use
  `sid = 0`.
- Piper models come from
  `https://huggingface.co/rhasspy/piper-voices/resolve/main`, are cached in
  the Cache API bucket `piper-voices`, and are never hosted by us.
- Phones (`isHandheld()`) may generate with Piper voices and never with
  Kokoro voices. A phone can still **select** and **play** a Kokoro voice.
  This deviates from the spec's "Kokoro group disabled" because the picker
  is also the player's picker. Generate is what gets blocked.
- CLAUDE.md applies: branch per PR, few tests that each fail on a real
  break, check exit codes and never pipe them, `npm run build:verify` and
  never bare `build`, a merge commit, and branches are never deleted.
- Memory rule: verify on localhost:3000 in the owner's own Chrome
  (claude-in-chrome) before opening each PR. Never start a second dev
  server.

## Review Focus

1. **A Stop during a Piper model download, then Generate again.** A partly
   downloaded model must never be cached as if whole, or the voice is broken
   until the cache is cleared. (Test: Task B2.)
2. **A book generated in Kokoro, then switched to a Piper voice.** Progress
   reads 0 of N for Piper and the Kokoro audio still plays when switched
   back. Renditions must land under the right provider. (Test: Task B4.)
3. **A phone with a Kokoro voice selected.** Generate is refused with copy
   naming Piper. With a Piper voice selected, Generate is offered. (Test:
   Task B5.)
4. **A stock model whose graph has no `/Ceil` node, or a future Piper
   export.** The voice must still speak, with no timings. (Test: Task B2;
   the patch reports `null`.)
5. **A reader whose browser still holds the old fp32 or q8 Kokoro file.**
   The download notice must not claim q4 is cached. `modelCached` must
   match `model_q4.onnx` exactly. (Test: Task A1.)

---

# PR A: Kokoro on the processor only

Branch: `git switch main && git pull --ff-only && git switch -c feat/kokoro-processor-only`

### Task A1: One Kokoro backend, q4

**Files:**
- Modify: `lib/adapters/tts/kokoro-backend.ts`
- Modify: `lib/model-cache.ts`
- Modify: `lib/adapters/tts/__tests__/kokoro-backend.test.ts`
- Modify: `lib/__tests__/model-cache.test.ts`

**Interfaces:**
- Produces: `KOKORO_BACKEND: KokoroBackend` (`{ device: 'wasm', dtype: 'q4' }`),
  `type KokoroBackend = { device: 'wasm'; dtype: 'q4' }`,
  `KOKORO_MODEL_SIZE_LABEL: string` (`'305MB'`),
  `KOKORO_BACKEND_LABEL: string` (`'Processor (WASM)'`),
  `modelCached(): Promise<boolean>`.
  `isHandheld` and `HANDHELD_NEEDS_GPU` are kept as they are; PR B
  replaces `HANDHELD_NEEDS_GPU`.
- Removed: `selectKokoroBackend`, `probeKokoroBackend`, `WEBGPU_BACKEND`,
  `WASM_BACKEND`, `devicePreference`, `setDevicePreference`,
  `preferProcessor`, `prefersProcessor`, `chooseBackend`.

- [ ] **Step 1: Rewrite the backend module.** Replace the top of
  `kokoro-backend.ts` (everything above `isHandheld`) with:

```ts
/**
 * The timestamped export: the same weights as Kokoro-82M-v1.0-ONNX, plus a
 * `durations` output giving each phoneme token's length. That output is
 * what read-along timing is built from; the plain export does not have it
 * and was measured no faster (2026-10-13).
 */
export const KOKORO_MODEL_ID = 'onnx-community/Kokoro-82M-v1.0-ONNX-timestamped'

/**
 * Kokoro runs on the processor only. WebGPU fp32 took all of a MacBook's
 * unified memory with no way to cap it and stalled the desktop while a book
 * generated; fp16 produced gibberish. q4 on WASM measured 2.15x real time
 * against q8's 1.15x (docs/superpowers/specs/2026-10-13-local-voices-design.md),
 * and the owner chose speed: a reader should not catch up with the
 * generator.
 */
export type KokoroBackend = { device: 'wasm'; dtype: 'q4' }

export const KOKORO_BACKEND: KokoroBackend = { device: 'wasm', dtype: 'q4' }

/** The download, as a label ready to drop into copy. The one place this number is stated. */
export const KOKORO_MODEL_SIZE_LABEL = '305MB'

/** Where narration runs, named by the part of the machine doing the work. */
export const KOKORO_BACKEND_LABEL = 'Processor (WASM)'
```

  Delete `PREFER_KEY` and every function down to (not including) the doc
  comment above `isHandheld`. In `isHandheld`'s doc comment, replace "On a
  phone it is not - a full book on a phone's CPU runs for days" with "On a
  phone it is not for Kokoro - a full book on a phone's CPU runs for days".

- [ ] **Step 2: Point the cache check at q4.** In `lib/model-cache.ts`,
  replace the import, the map and the function signature:

```ts
import { KOKORO_MODEL_ID } from '@/lib/adapters/tts/kokoro-backend'

const TRANSFORMERS_CACHE = 'transformers-cache'

/**
 * The file transformers.js requests for q4 (its DEFAULT_DTYPE_SUFFIX_MAPPING
 * gives q4 the `_q4` suffix). Matched exactly: a cache that still holds
 * last month's fp32 or q8 copy says nothing about q4.
 */
const MODEL_FILE = '/onnx/model_q4.onnx'

export async function modelCached(): Promise<boolean> {
  try {
    if (typeof caches === 'undefined') return false
    const cache = await caches.open(TRANSFORMERS_CACHE)
    const keys = await cache.keys()
    return keys.some((req) => req.url.includes(KOKORO_MODEL_ID) && req.url.endsWith(MODEL_FILE))
  } catch {
    return false
  }
}
```

  Keep the existing doc comment above `modelCached` and change "326MB" to
  "305MB".

- [ ] **Step 3: Update the tests.** In `kokoro-backend.test.ts`, delete
  every test of `chooseBackend`, `selectKokoroBackend` and
  `probeKokoroBackend` and keep the `isHandheld` test. In
  `lib/__tests__/model-cache.test.ts`, the case that seeds a cache with
  another dtype's file must now seed `model_quantized.onnx` and `model.onnx`
  and expect `false`, and the positive case seeds `model_q4.onnx` and
  expects `true`. That is Review Focus 5. Calls become `modelCached()` with
  no argument.

- [ ] **Step 4: Mutation check.** Temporarily change `MODEL_FILE` to
  `'/onnx/model_quantized.onnx'`, run
  `npx vitest run lib/__tests__/model-cache.test.ts`, and confirm it FAILS.
  Revert.

- [ ] **Step 5: Run.** `npx vitest run lib/__tests__/model-cache.test.ts lib/adapters/tts/__tests__/kokoro-backend.test.ts`
  should PASS. Do not run typecheck yet: callers break until A2 and A3.

### Task A2: Provider, worker loader, run controller, crash marker

**Files:**
- Modify: `lib/adapters/tts/kokoro.ts:4,520-540,560-640`
- Modify: `lib/adapters/tts/kokoro-worker-loader.ts:60-80,140-150,325-345`
- Modify: `lib/synthesis/run-controller.ts`
- Modify: `lib/synthesis/interrupted-run.ts`
- Modify tests: `lib/adapters/tts/__tests__/kokoro.test.ts`,
  `lib/adapters/tts/__tests__/kokoro-worker-loader.test.ts`,
  `lib/synthesis/__tests__/run-controller.test.ts`,
  `lib/synthesis/__tests__/interrupted-run.test.tsx`

**Interfaces:**
- Consumes: `KOKORO_BACKEND` (A1).
- Produces: `new KokoroTtsProvider({ loader? })` (no `backend` and no
  `allowProcessor`). `RunRequest.browser: boolean`, replacing
  `RunRequest.kokoro`. `RunNotice` loses `'model-loaded'`.
  `markRunStarted(bookId, voiceId)` and `markRunGenerating(bookId)` take no
  device. The `crashed` record loses `device`.

- [ ] **Step 1: kokoro.ts.**
  - The import becomes `import { KOKORO_MODEL_ID, KOKORO_BACKEND, type KokoroBackend } from './kokoro-backend'`.
  - The constructor becomes
    `constructor(opts: { loader?: KokoroLoader } = {}) { this.loader = opts.loader ?? getDefaultLoader() }`.
  - `backend` becomes `readonly backend: KokoroBackend = KOKORO_BACKEND`.
  - Delete the `allowProcessor` field.
  - In `load()`, delete the `.catch((err) => { if (this.backend.device !== 'webgpu' ...` fallback block entirely, so the chain is `this.loader(this.backend, onProgress).then(...).catch(...)`.
  - `modelCached(startDtype)` becomes `modelCached()`.
  - Reword the comments that mention WebGPU or 326MB to say "the processor"
    and "305MB".

- [ ] **Step 2: kokoro-worker-loader.ts.** Delete
  `RECYCLE_AFTER_GENERATIONS`, the generation counter, and the
  `if (backend.device === "webgpu" && sinceRecycle >= ...)` block. Also
  delete the comment paragraphs about ONNX Runtime's WebGPU buffer pool
  (around lines 60-80 and 140-150). In `kokoro-worker-loader.test.ts`,
  delete the tests that import `RECYCLE_AFTER_GENERATIONS` (around lines
  166, 319, 434 and 456). Keep the rest.

- [ ] **Step 3: interrupted-run.ts.** Remove the `device` parameter from
  `markRunStarted` and `markRunGenerating` and the `device?:` field on the
  stored marker type and on what `crashedRun` returns. Old markers in
  localStorage that still carry `device` are read and the field ignored.
  Update `interrupted-run.test.tsx` call sites.

- [ ] **Step 4: run-controller.ts.**
  - Replace the `kokoro` field with:

```ts
  /** True for a run in this browser (Kokoro); false runs on the server. */
  browser: boolean
```

  - Delete the `KokoroBackend` import and the `'model-loaded'` member of
    `RunNotice`.
  - In `run()`, `const { bookId, browser, local } = request`, then
    `markRunStarted(bookId, request.voiceId)`, then `if (browser) {`, then
    `new KokoroTtsProvider()`.
  - After load, delete the `notify(... 'model-loaded' ...)` line and call
    `markRunGenerating(bookId)`.
  - In `run-controller.test.ts`, replace `kokoro: { backend: WASM_BACKEND, allowProcessor: true }`
    with `browser: true`, and drop the `WASM_BACKEND` import.

- [ ] **Step 5: kokoro.test.ts.** Delete the test that drives the WebGPU
  fallback (`allowProcessor`, around line 182). Constructor calls lose
  `backend` and `allowProcessor`.

- [ ] **Step 6: Run** `npx vitest run lib/adapters/tts lib/synthesis` and
  expect PASS (components still fail typecheck until A3).

### Task A3: Studio, panel, capability, recommend, copy

**Files:**
- Modify: `components/synthesis/SynthesisPanel.tsx`
- Modify: `components/synthesis/AudioStudioDrawer.tsx`
- Modify: `components/synthesis/DeviceSpecs.tsx`
- Modify: `lib/synthesis/recommend.ts`
- Modify: `lib/capability.ts`
- Modify: `components/landing/faq-content.ts`,
  `components/landing/LandingStructuredData.tsx`, `app/page.tsx`,
  `PRODUCT.md`, `README.md`
- Modify tests: `components/synthesis/__tests__/SynthesisPanel.test.tsx`,
  `components/synthesis/__tests__/AudioStudioDrawer.test.tsx`,
  `lib/synthesis/__tests__/recommend.test.ts`,
  `lib/__tests__/capability.test.ts`

**Interfaces:**
- Consumes: A1 and A2.
- Produces: `DeviceFacts` without `gpu` or `gpuName`. `Recommendation`
  without `method`. `AudioStudioDrawer` props without `kokoroDevice` or
  `onChooseDevice`. `DeviceSpecs` props without `device`.

- [ ] **Step 1: capability.ts.**
  - Remove `gpu` and `gpuName` from `DeviceFacts` and from `measure()`
    (delete the `requestAdapter` block, lines ~101-116).
  - In `assess`, replace the `!facts.gpu` reason with a thread-count reason:

```ts
  // Kokoro q4 on 4 ONNX threads ran 2.15x real time on an 8-core M3. ONNX
  // Runtime takes half the cores, so under 4 cores it gets one or two
  // threads and falls behind playback.
  if (facts.threads !== null && facts.threads < 4) {
    reasons.push(
      `${facts.threads} processor threads. Narration may come more slowly than you listen, so a full book could take hours.`,
    )
  }
```

  - The verdict becomes
    `const verdict: Verdict = facts.threads !== null && facts.threads < 4 ? 'slow' : 'tight'`.
  - Change "326MB" to "305MB" in the storage reason and in the
    `NEEDED_BYTES` comment.
  - Update `capability.test.ts`: the "no GPU is slow" case becomes "2
    threads is slow", with facts `{ threads: 2, ... }`.

- [ ] **Step 2: recommend.ts.**
  - Delete `method` from `Recommendation` and the `KokoroBackend` import.
  - Delete `if (handheld && !facts.gpu) return null`. PR B revisits
    handhelds; in PR A a handheld still returns null:
    `if (handheld) return null`.
  - The first `why` line for a computer becomes
    `'Narration runs on the processor, so the computer stays responsive while it works.'`.
  - Delete the `facts.gpu` branches.
  - Update `recommend.test.ts`: drop `gpu` from the facts fixtures and any
    `method` assertions.

- [ ] **Step 3: DeviceSpecs.tsx.**
  - Drop the `device` prop.
  - `generatesOn` becomes `isKokoro ? KOKORO_BACKEND_LABEL : 'A cloud service'`.
  - The voice-model row reads `KOKORO_MODEL_SIZE_LABEL` directly, and the
    `modelSizeLabel` prop is removed.

- [ ] **Step 4: AudioStudioDrawer.tsx.**
  - Delete `DeviceChoice`, `METHOD_NAME`, and the `kokoroDevice`,
    `onChooseDevice` and `modelSizeLabel` props (and the `selectKokoroBackend`
    use at line 128).
  - `methodSkipped` becomes `true` always, so delete the variable and pass
    `skipped: { method: true, storage: storageSkipped }`.
  - Step 2's `summary` becomes `!isKokoro ? 'Cloud service' : handheld ? 'Not available here' : 'Processor'`,
    and `blocked={isKokoro && handheld}`.
  - Its body is the explanatory paragraph only:
    `!isKokoro ? 'Narration is generated by a cloud service, so there is nothing to choose.' : handheld ? HANDHELD_NEEDS_GPU : 'Narration runs on this computer’s processor, which keeps the screen smooth while it works.'`,
    then `<DeviceSpecs ... />` without `device` or `modelSizeLabel`.
  - In the recommendation card, drop `METHOD_NAME[rec.method]` from the
    joined line. `recApplied` loses the `kokoroDevice` clause, and
    `useRecommended` loses the `onChooseDevice` line.
  - Update `AudioStudioDrawer.test.tsx`: remove the `kokoroDevice` prop
    from the render helper (line 34) and the device-choice test (around
    line 195).

- [ ] **Step 5: SynthesisPanel.tsx.**
  - Delete the `kokoroBackend` and `gpuAvailable` state, the probe
    `useEffect`, `backendRef`, `chooseDevice` and `generateOnProcessor`.
    Keep the `handheld` state, set from `isHandheld()` in a mount effect.
  - `modelSizeLabel` is gone (the Studio reads the constant).
  - `deviceBlockedReason = isBrowserProvider && handheld ? HANDHELD_NEEDS_GPU : null`.
  - The `modelHere` effect calls `modelCached()` and depends on
    `[isBrowserProvider]`.
  - In `start()`, delete `const backend = ...`. `runController.start({... browser: isBrowserProvider, ...})`.
  - Delete the `case 'model-loaded':` branch (line ~748).
  - Crash notice: the copy becomes
    `handheld ? <existing phone sentence> : 'This device most likely ran out of memory. Close other tabs and try again, or generate one chapter at a time.'`.
    The button is always `onClick={() => void beginRun(crashed.voiceId)}`
    with the label `'Try again'`.
  - Drop the `kokoroDevice`, `modelSizeLabel` and `onChooseDevice` props
    on `<AudioStudioDrawer>`.
  - Clean up the imports: remove `probeKokoroBackend`, `chooseBackend`,
    `devicePreference`, `setDevicePreference`, `preferProcessor`,
    `WASM_BACKEND`, `WEBGPU_BACKEND`, `selectKokoroBackend`,
    `KOKORO_BACKEND_LABEL` and `KOKORO_MODEL_SIZE_LABEL` where unused.
  - In `SynthesisPanel.test.tsx`, delete the tests around lines 527-542
    that stub `selectKokoroBackend` or the device choice, and update any
    `kokoro:` expectations on `runController.start` to `browser: true`.

- [ ] **Step 6: Copy.** Replace the WebGPU claims, keeping each sentence's
  shape:
  - `app/page.tsx:31`: "...Narrated on your own device by Kokoro neural
    speech. Free, with no subscription." Line 37 `'webgpu voice synthesis'`
    becomes `'on-device voice synthesis'`.
  - `faq-content.ts:17`: "Any recent desktop browser works; narration runs
    on your computer's processor, so the screen stays smooth. Safari is
    known to hang while generating. Reading and listening work in any modern
    browser."
  - `LandingStructuredData.tsx:16,20,27`: drop "with WebGPU acceleration" /
    "(WebGPU)"; line 27 becomes `'On-device neural speech synthesis'`.
  - `PRODUCT.md`, `README.md`: `grep -n -i webgpu` and rewrite each mention
    to the processor-only fact.

- [ ] **Step 7: Run.** `npm run typecheck` (exit 0), then the full suite
  `npm test` (exit 0). Shared modules moved, so run the full suite. Then
  `npm run build:verify` (exit 0). Check each exit code with `echo $?` and
  never pipe.

### Task A4: Audition clips match what readers get

**Files:**
- Modify: `scripts/make-voice-samples.mts`
- Modify: `public/voices/kokoro/*.mp3` (28 files, regenerated)
- Modify: `docs/voice-samples.md`

- [ ] **Step 1:** In `make-voice-samples.mts`:
  - Replace the dtype paragraph of the header with "the dtype is
    KOKORO_BACKEND's, q4, what every reader gets".
  - Replace the import with `import { KOKORO_MODEL_ID, KOKORO_BACKEND } from '../lib/adapters/tts/kokoro-backend'`
    and `const backend = KOKORO_BACKEND`.
  - The provider becomes `new KokoroTtsProvider({ loader: async (b) => ... })`;
    the loader already receives `b.dtype`.
- [ ] **Step 2:** `npx tsx scripts/make-voice-samples.mts` (expect "28
  clips" and exit 0). Listen to two of them (`open public/voices/kokoro/af_heart.mp3`).
- [ ] **Step 3:** In `docs/voice-samples.md`, change the stated dtype to q4.

### Task A5: Verify, PR, merge

- [ ] **Step 1:** Commit A1 to A4 as one commit or a few. Each subject is
  lowercase imperative, and each body says why (unified memory, the
  desktop stall, the q4 measurement).
- [ ] **Step 2:** In the owner's Chrome, on localhost:3000 (dev server
  already running; do not start another):
  - Open a book and open the Studio. Step 2 says "Processor" and the device
    rows say "Processor (WASM)" and "305MB".
  - Generate one chapter. The 305 MB download progresses, passages appear,
    and the desktop stays smooth.
  - Play it, and words highlight (read-along).
- [ ] **Step 3:** Push, then
  `/opt/homebrew/bin/gh pr create --base main --title "feat: generate kokoro on the processor only, with q4" --body "<problem, cause, verification>"`.
  Wait for CI with `/opt/homebrew/bin/gh run watch` (memory: `gh pr checks`
  exits 0 when red, so parse the state). Wait 4 minutes, and if `verify`
  passed, run `/opt/homebrew/bin/gh pr merge <n> --merge`. Never
  `--delete-branch`.

---

# PR B: Piper voices

Branch (after PR A is merged): `git switch main && git pull --ff-only && git switch -c feat/piper-voices`

### Task B1: Bring the spike over and share the PCM helper

**Files:**
- Create (from the spike): `lib/adapters/tts/piper.ts`,
  `piper-align.ts`, `piper-engine.ts`, `piper-phonemize.ts`,
  `piper-timings.ts`, `piper-voices.ts`, `piper-worker-entry.ts`,
  `piper-worker-loader.ts`, `lib/adapters/tts/__tests__/piper.test.ts`,
  `scripts/vendor-piper.mjs`, `types/onnxruntime-web.d.ts`
- Create: `lib/audio/pcm.ts`
- Modify: `lib/adapters/tts/kokoro.ts` (export moves), `package.json`
  scripts, `.gitignore`

**Interfaces:**
- Produces: `floatToPcm16(samples: Float32Array): Int16Array` from
  `@/lib/audio/pcm`. `PiperTtsProvider` with `id = 'piper'` and
  `load(voiceId, onProgress?, signal?)`. `/vendor/piper/piper-worker.js`.

- [ ] **Step 1:** Run:

```bash
git checkout feat/piper-tts-spike -- lib/adapters/tts/piper.ts lib/adapters/tts/piper-align.ts lib/adapters/tts/piper-engine.ts lib/adapters/tts/piper-phonemize.ts lib/adapters/tts/piper-timings.ts lib/adapters/tts/piper-voices.ts lib/adapters/tts/piper-worker-entry.ts lib/adapters/tts/piper-worker-loader.ts lib/adapters/tts/__tests__/piper.test.ts scripts/vendor-piper.mjs types/onnxruntime-web.d.ts
```

- [ ] **Step 2: Shared PCM.** Move `floatToPcm16` verbatim, with its
  comment, from `kokoro.ts` into `lib/audio/pcm.ts` as an export. In
  `kokoro.ts`, add `import { floatToPcm16 } from '@/lib/audio/pcm'` and
  also `export { floatToPcm16 } from '@/lib/audio/pcm'` if any test imports
  it from kokoro (`grep -rn "floatToPcm16" lib components`). In `piper.ts`,
  import it from `@/lib/audio/pcm` and delete the "Shared with Kokoro"
  comment.
- [ ] **Step 3: Vendor script.** In `scripts/vendor-piper.mjs`:
  - Delete the "Spike tooling: NOT hooked" paragraph.
  - Delete the `.wasm` copy loop. The worker uses Kokoro's copies of the
    same files from the same `node_modules/onnxruntime-web`.
  - Add a skip when the bundle is newer than every input, to match
    vendor-kokoro's `newer()`. In practice: always rebuild; esbuild takes
    under a second.

  In `piper-worker-entry.ts`, set `ort.env.wasm.wasmPaths = new URL('../kokoro/', import.meta.url).href`,
  with the comment "Kokoro's vendor step copies the same ONNX Runtime
  build's .wasm; one copy serves both", and delete the explicit
  `numThreads` line, leaving ONNX Runtime its default.
- [ ] **Step 4: package.json.** Add `"vendor:piper": "node scripts/vendor-piper.mjs"`,
  and change `predev`, `prebuild`, `prebuild:verify` and `pretest` from
  `npm run vendor:kokoro` to `npm run vendor:kokoro && npm run vendor:piper`.
  Add `public/vendor/piper/` to `.gitignore` beside the kokoro line.
- [ ] **Step 5:** Run `npm run vendor:piper && ls public/vendor/piper`
  and expect `piper-worker.js`. Then run
  `npx vitest run lib/adapters/tts/__tests__/piper.test.ts` and expect PASS.
- [ ] **Step 6:** Commit with
  `git commit -m "feat: bring the piper engine over from the spike"` and a
  body naming the spike branch.

### Task B2: Durations from stock models, and a cache that never holds half a model

**Files:**
- Create: `lib/adapters/tts/piper-onnx-patch.ts`
- Create: `lib/adapters/tts/piper-model-cache.ts`
- Create: `lib/adapters/tts/__tests__/piper-onnx-patch.test.ts`
- Create: `lib/adapters/tts/__tests__/piper-model-cache.test.ts`
- Modify: `lib/adapters/tts/piper-engine.ts`,
  `lib/adapters/tts/piper-worker-entry.ts`,
  `lib/adapters/tts/piper-worker-loader.ts` (drop the `modelBase`
  "patched models" note)

**Interfaces:**
- Produces: `exposePiperDurations(model: Uint8Array): { model: Uint8Array; durations: string | null }`.
  `createPiperEngine({ ort, session, config, espeak, durations: string | null })`.
  `cachedModelBytes(cache: CacheLike, url: string, fetchImpl: typeof fetch, onProgress: (f: number) => void): Promise<Uint8Array>`.
  `PIPER_CACHE = 'piper-voices'`. `piperVoiceCached(voiceId: string): Promise<boolean>`.

- [ ] **Step 1: Write the failing patch test.** The test builds a tiny
  ONNX model by hand, `X -> Ceil(name '/Ceil') -> C -> Identity -> output`,
  patches it, runs it in onnxruntime-web, and asserts the exposed output
  holds the ceil values.

```ts
// lib/adapters/tts/__tests__/piper-onnx-patch.test.ts
import { describe, expect, it } from 'vitest'
import * as ort from 'onnxruntime-web'
import { exposePiperDurations } from '../piper-onnx-patch'

// Protobuf by hand: just enough of onnx.proto for a two-node graph.
const enc = new TextEncoder()
function varint(n: number): number[] { const o: number[] = []; while (n > 0x7f) { o.push((n & 0x7f) | 0x80); n = Math.floor(n / 128) } o.push(n); return o }
const ld = (field: number, bytes: number[]) => [...varint(field * 8 + 2), ...varint(bytes.length), ...bytes]
const vi = (field: number, n: number) => [...varint(field * 8), ...varint(n)]
const s = (t: string) => [...enc.encode(t)]
const node = (input: string, output: string, name: string, op: string) => [...ld(1, s(input)), ...ld(2, s(output)), ...ld(3, s(name)), ...ld(4, s(op))]
// ValueInfo: name, type { tensor_type { elem_type FLOAT, shape { dim { dim_value 3 } } } }
const valueInfo = (name: string) => [...ld(1, s(name)), ...ld(2, ld(1, [...vi(1, 1), ...ld(2, ld(1, vi(1, 3)))]))]
function tinyModel(firstOp = 'Ceil'): Uint8Array {
  const graph = [
    ...ld(1, node('X', 'C', '/Ceil', firstOp)),
    ...ld(1, node('C', 'output', '/Out', 'Identity')),
    ...ld(2, s('g')),
    ...ld(11, valueInfo('X')),
    ...ld(12, valueInfo('output')),
  ]
  // ir_version 8, graph, opset_import { version 13 }
  return Uint8Array.from([...vi(1, 8), ...ld(7, graph), ...ld(8, vi(2, 13))])
}

describe('exposePiperDurations', () => {
  it('makes the /Ceil node’s output a graph output the runtime returns', async () => {
    const { model, durations } = exposePiperDurations(tinyModel())
    expect(durations).toBe('C')
    const session = await ort.InferenceSession.create(model, { executionProviders: ['wasm'] })
    const out = await session.run({ X: new ort.Tensor('float32', Float32Array.of(0.2, 1.5, 2), [3]) })
    expect(Array.from(out[durations!].data)).toEqual([1, 2, 2])
  })

  it('leaves a model with no Ceil node untouched, so the voice still speaks without timings', () => {
    const plain = tinyModel('Floor')
    const result = exposePiperDurations(plain)
    expect(result.durations).toBeNull()
    expect(result.model).toBe(plain)
  })
})
```

  If `onnxruntime-web` does not resolve under vitest, import
  `onnxruntime-web/dist/ort.node.min.mjs` (the build the spike's Node bench
  used) and add a one-line comment saying why.

- [ ] **Step 2:** `npx vitest run lib/adapters/tts/__tests__/piper-onnx-patch.test.ts`
  should FAIL with "Cannot find module '../piper-onnx-patch'".

- [ ] **Step 3: Implement the patch.**

```ts
// lib/adapters/tts/piper-onnx-patch.ts
/**
 * Exposes a stock Piper voice's phoneme durations, in the browser, so
 * read-along works without hosting patched models.
 *
 * Piper's VITS export computes each phoneme's length (the `/Ceil` node:
 * frames of 256 samples) but does not output it. Making that tensor a graph
 * output is one appended field in the protobuf: a ValueInfoProto in
 * GraphProto.output (field 12), with the graph's length prefix rewritten.
 * Nothing is renamed and no weights move. Measured 4-12 ms per 63 MB model;
 * on 8 voices sum(durations) * 256 equalled the waveform length exactly.
 *
 * Any surprise (no graph, no /Ceil node, a wire type this does not read)
 * returns the model untouched and `durations: null`: the voice speaks, it
 * just has no word timings.
 */
type Field = { field: number; wire: number; start: number; end: number; headerStart: number }

function readVarint(b: Uint8Array, p: number): [number, number] {
  let v = 0
  let shift = 0
  for (;;) {
    if (p >= b.length) throw new Error('truncated varint')
    const x = b[p++]
    v += (x & 0x7f) * 2 ** shift
    if (!(x & 0x80)) return [v, p]
    shift += 7
  }
}

function varint(v: number): number[] {
  const out: number[] = []
  while (v > 0x7f) {
    out.push((v & 0x7f) | 0x80)
    v = Math.floor(v / 128)
  }
  out.push(v)
  return out
}

function* fields(b: Uint8Array, start: number, end: number): Generator<Field> {
  let p = start
  while (p < end) {
    const headerStart = p
    let key: number
    ;[key, p] = readVarint(b, p)
    const field = Math.floor(key / 8)
    const wire = key & 7
    if (wire === 0) {
      const s = p
      ;[, p] = readVarint(b, p)
      yield { field, wire, start: s, end: p, headerStart }
    } else if (wire === 2) {
      let len: number
      ;[len, p] = readVarint(b, p)
      yield { field, wire, start: p, end: p + len, headerStart }
      p += len
    } else if (wire === 5) {
      yield { field, wire, start: p, end: p + 4, headerStart }
      p += 4
    } else if (wire === 1) {
      yield { field, wire, start: p, end: p + 8, headerStart }
      p += 8
    } else {
      throw new Error(`wire type ${wire}`)
    }
  }
}

const decoder = new TextDecoder()
const encoder = new TextEncoder()
const lengthDelimited = (field: number, bytes: number[]) => [...varint(field * 8 + 2), ...varint(bytes.length), ...bytes]

export function exposePiperDurations(model: Uint8Array): { model: Uint8Array; durations: string | null } {
  try {
    let graph: Field | undefined
    for (const f of fields(model, 0, model.length)) if (f.field === 7 && f.wire === 2) graph = f
    if (!graph) return { model, durations: null }

    let durations: string | null = null
    for (const n of fields(model, graph.start, graph.end)) {
      if (n.field !== 1 || n.wire !== 2) continue
      let name = ''
      let op = ''
      let firstOutput: string | null = null
      for (const x of fields(model, n.start, n.end)) {
        const text = () => decoder.decode(model.subarray(x.start, x.end))
        if (x.field === 3) name = text()
        else if (x.field === 4) op = text()
        else if (x.field === 2 && firstOutput === null) firstOutput = text()
      }
      if (op === 'Ceil' && name === '/Ceil' && firstOutput) durations = firstOutput
    }
    if (!durations) return { model, durations: null }

    // GraphProto.output += ValueInfoProto { name, type { tensor_type { elem_type: FLOAT } } }
    const extra = lengthDelimited(12, [...lengthDelimited(1, [...encoder.encode(durations)]), ...lengthDelimited(2, lengthDelimited(1, [8, 1]))])
    const header = [...varint(7 * 8 + 2), ...varint(graph.end - graph.start + extra.length)]
    const out = new Uint8Array(model.length - (graph.start - graph.headerStart) + header.length + extra.length)
    let o = 0
    out.set(model.subarray(0, graph.headerStart), o)
    o += graph.headerStart
    out.set(header, o)
    o += header.length
    out.set(model.subarray(graph.start, graph.end), o)
    o += graph.end - graph.start
    out.set(extra, o)
    o += extra.length
    out.set(model.subarray(graph.end), o)
    return { model: out, durations }
  } catch {
    return { model, durations: null }
  }
}
```

- [ ] **Step 4:** Run the patch test and expect PASS. **Mutation:** change
  the header length to `graph.end - graph.start` (dropping `+ extra.length`)
  and confirm the first test FAILS. Revert.

- [ ] **Step 5: Write the failing cache test** (Review Focus 1).

```ts
// lib/adapters/tts/__tests__/piper-model-cache.test.ts
import { describe, expect, it } from 'vitest'
import { cachedModelBytes, type CacheLike } from '../piper-model-cache'

function memoryCache(): CacheLike & { stored: Map<string, Uint8Array> } {
  const stored = new Map<string, Uint8Array>()
  return {
    stored,
    async match(url) { const b = stored.get(url); return b ? new Response(b) : undefined },
    async put(url, res) { stored.set(url, new Uint8Array(await res.arrayBuffer())) },
  }
}

describe('cachedModelBytes', () => {
  it('caches nothing when the download dies partway, so the next Generate fetches it whole', async () => {
    const cache = memoryCache()
    const dying = (async () => new Response(new ReadableStream({
      start(c) { c.enqueue(new Uint8Array(10)); c.error(new Error('network gone')) },
    }), { headers: { 'content-length': '100' } })) as unknown as typeof fetch
    await expect(cachedModelBytes(cache, 'https://x/v.onnx', dying, () => {})).rejects.toThrow('network gone')
    expect(cache.stored.size).toBe(0)

    const whole = (async () => new Response(new Uint8Array(100), { headers: { 'content-length': '100' } })) as unknown as typeof fetch
    expect((await cachedModelBytes(cache, 'https://x/v.onnx', whole, () => {})).length).toBe(100)
    expect(cache.stored.get('https://x/v.onnx')?.length).toBe(100)
  })
})
```

- [ ] **Step 6:** Run it and expect FAIL (module missing).

- [ ] **Step 7: Implement the cache.**

```ts
// lib/adapters/tts/piper-model-cache.ts
import { PIPER_HF_BASE, piperVoicePath } from './piper-voices'

/** The Cache API bucket Piper voices live in, one entry per model URL. */
export const PIPER_CACHE = 'piper-voices'

export type CacheLike = {
  match(url: string): Promise<Response | undefined>
  put(url: string, response: Response): Promise<void>
}

export function piperModelUrl(voiceId: string): string {
  return `${PIPER_HF_BASE}/${piperVoicePath(voiceId)}.onnx`
}

/**
 * A voice model's bytes: from the cache when it is there, else downloaded
 * with progress and THEN cached. Written only after the last byte arrives,
 * so a Stop or a dropped connection mid-download leaves nothing behind
 * that a later run would mistake for the whole model.
 */
export async function cachedModelBytes(
  cache: CacheLike,
  url: string,
  fetchImpl: typeof fetch,
  onProgress: (fraction: number) => void,
): Promise<Uint8Array> {
  const hit = await cache.match(url)
  if (hit) {
    onProgress(1)
    return new Uint8Array(await hit.arrayBuffer())
  }
  const res = await fetchImpl(url, { mode: 'cors' })
  if (!res.ok || !res.body) throw new Error(`${url}: ${res.status}`)
  const total = Number(res.headers.get('content-length') ?? 0)
  const reader = res.body.getReader()
  const parts: Uint8Array[] = []
  let got = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    parts.push(value)
    got += value.length
    if (total > 0) onProgress(got / total)
  }
  const bytes = new Uint8Array(got)
  let at = 0
  for (const p of parts) {
    bytes.set(p, at)
    at += p.length
  }
  await cache.put(url, new Response(bytes))
  return bytes
}

/** Whether this browser already holds a voice, so the download notice can say "Downloaded". */
export async function piperVoiceCached(voiceId: string): Promise<boolean> {
  try {
    if (typeof caches === 'undefined') return false
    return Boolean(await (await caches.open(PIPER_CACHE)).match(piperModelUrl(voiceId)))
  } catch {
    return false
  }
}
```

- [ ] **Step 8:** Run the cache test and expect PASS. **Mutation:** move
  `cache.put` above the read loop (put the response before reading) and
  confirm it FAILS. Revert.

- [ ] **Step 9: Wire both into the worker and the engine.**
  - `piper-engine.ts`: add `durations: string | null` to the deps, then use
    `const hasDurations = deps.durations !== null` and
    `out[deps.durations]` in place of `out.w_ceil`. Update the doc comment:
    "durations are the patched-in `/Ceil` output, named by the patch".
  - `piper-worker-entry.ts` load branch:

```ts
      const cache = await caches.open(PIPER_CACHE)
      const raw = await cachedModelBytes(cache, msg.payload.modelUrl, fetch, (fraction) => self.postMessage({ type: 'progress', fraction }))
      const { model, durations } = exposePiperDurations(raw)
      const session = await ort.InferenceSession.create(model, { executionProviders: ['wasm'] })
      engine = createPiperEngine({ ort, session, config, espeak: phonemize, durations })
```

    Delete the local `fetchBytes`. The loader keeps sending `modelUrl`,
    built with `piperModelUrl(voiceId)`, and `configUrl`. The config JSON is
    small (about 5 KB), so it is fetched each time.
  - In `piper.test.ts`, pass `durations: 'w_ceil'` (or whatever name its
    fake session uses) to `createPiperEngine`.

- [ ] **Step 10:** Run
  `npx vitest run lib/adapters/tts/__tests__/piper*.test.ts` (PASS),
  `npm run vendor:piper` (exit 0), then commit with
  `feat: time piper words from stock models, cache voices whole`.

### Task B3: The full catalogue and voice-to-engine routing

**Files:**
- Modify: `lib/adapters/tts/piper-voices.ts`
- Create: `lib/adapters/tts/engines.ts`
- Modify: `lib/adapters/tts/voices.ts`

**Interfaces:**
- Produces:
  - `type PiperVoice = Voice & { accent: 'American' | 'British'; quality: 'x_low' | 'low' | 'medium' | 'high'; sizeMb: number; speakers: number; licence: string }`
  - `PIPER_VOICES: PiperVoice[]` (38), `DEFAULT_PIPER_VOICE = 'en_US-ljspeech-medium'`
  - `isPiperVoice(voiceId: string): boolean`
  - `type LocalEngine = 'kokoro' | 'piper'`, `engineForVoice(voiceId: string): LocalEngine`
  - `renditionProviderId(deploymentId: string, voiceId: string | null | undefined): string`
  - `BROWSER_VOICES: Voice[]` (`[...KOKORO_VOICES, ...PIPER_VOICES]`)

- [ ] **Step 1: Catalogue.** Replace `PIPER_VOICES` in `piper-voices.ts`
  with rows built from this table. Sizes and speaker counts are from
  `voices.json` (2026-10-13). Licences come from the spike README;
  `unknown` means the model card names none.

```ts
type Row = [id: string, name: string, who: string, sizeMb: number, speakers: number, licence: string]
const ROWS: Row[] = [
  ['en_GB-alan-low', 'Alan', 'male', 63, 1, 'unknown'],
  ['en_GB-alan-medium', 'Alan', 'male', 63, 1, 'unknown'],
  ['en_GB-alba-medium', 'Alba', 'female', 63, 1, 'CC BY 4.0'],
  ['en_GB-aru-medium', 'Aru', 'several speakers', 77, 12, 'unknown'],
  ['en_GB-cori-high', 'Cori', 'female', 114, 1, 'public domain'],
  ['en_GB-cori-medium', 'Cori', 'female', 64, 1, 'public domain'],
  ['en_GB-jenny_dioco-medium', 'Jenny', 'female', 63, 1, 'unknown'],
  ['en_GB-northern_english_male-medium', 'Northern', 'male', 63, 1, 'CC BY-SA 4.0'],
  ['en_GB-semaine-medium', 'Semaine', 'several speakers', 77, 4, 'CC BY-NC-SA 4.0'],
  ['en_GB-southern_english_female-low', 'Southern', 'female', 63, 1, 'CC BY-SA 4.0'],
  ['en_GB-vctk-medium', 'VCTK', 'several speakers', 77, 109, 'CC BY 4.0'],
  ['en_US-amy-low', 'Amy', 'female', 63, 1, 'unknown'],
  ['en_US-amy-medium', 'Amy', 'female', 63, 1, 'unknown'],
  ['en_US-arctic-medium', 'Arctic', 'several speakers', 77, 18, 'CMU Arctic'],
  ['en_US-bryce-medium', 'Bryce', 'male', 64, 1, 'public domain'],
  ['en_US-danny-low', 'Danny', 'male', 63, 1, 'unknown'],
  ['en_US-hfc_female-medium', 'HFC', 'female', 63, 1, 'CC BY-NC-SA 4.0'],
  ['en_US-hfc_male-medium', 'HFC', 'male', 63, 1, 'CC BY-NC-SA 4.0'],
  ['en_US-joe-medium', 'Joe', 'male', 63, 1, 'CC0'],
  ['en_US-john-medium', 'John', 'male', 64, 1, 'public domain'],
  ['en_US-kathleen-low', 'Kathleen', 'female', 63, 1, 'CC0'],
  ['en_US-kristin-medium', 'Kristin', 'female', 64, 1, 'public domain'],
  ['en_US-kusal-medium', 'Kusal', 'male', 63, 1, 'unknown'],
  ['en_US-l2arctic-medium', 'L2 Arctic', 'several speakers', 77, 24, 'CC BY-NC 4.0'],
  ['en_US-lessac-high', 'Lessac', 'female', 114, 1, 'Blizzard 2013 research'],
  ['en_US-lessac-low', 'Lessac', 'female', 63, 1, 'Blizzard 2013 research'],
  ['en_US-lessac-medium', 'Lessac', 'female', 63, 1, 'Blizzard 2013 research'],
  ['en_US-libritts-high', 'LibriTTS', 'several speakers', 137, 904, 'CC BY 4.0'],
  ['en_US-libritts_r-medium', 'LibriTTS-R', 'several speakers', 79, 904, 'CC BY 4.0'],
  ['en_US-ljspeech-high', 'Linda', 'female', 114, 1, 'public domain'],
  ['en_US-ljspeech-medium', 'Linda', 'female', 64, 1, 'public domain'],
  ['en_US-mike-medium', 'Mike', 'male', 63, 1, 'CC0'],
  ['en_US-norman-medium', 'Norman', 'male', 64, 1, 'public domain'],
  ['en_US-reza_ibrahim-medium', 'Reza', 'male', 64, 1, 'CC0'],
  ['en_US-ryan-high', 'Ryan', 'male', 121, 1, 'CC BY-NC-SA 4.0'],
  ['en_US-ryan-low', 'Ryan', 'male', 63, 1, 'CC BY-NC-SA 4.0'],
  ['en_US-ryan-medium', 'Ryan', 'male', 63, 1, 'CC BY-NC-SA 4.0'],
  ['en_US-sam-medium', 'Sam', 'voice', 63, 1, 'Apache-2.0'],
]

const QUALITY_WORD = { x_low: 'lowest quality', low: 'low quality', medium: 'medium quality', high: 'high quality' } as const

export const PIPER_VOICES: PiperVoice[] = ROWS.map(([id, name, who, sizeMb, speakers, licence]) => {
  const quality = id.split('-')[2] as PiperVoice['quality']
  const accent = id.startsWith('en_GB') ? 'British' : 'American'
  const several = ROWS.filter((r) => r[1] === name && r[2] === who).length > 1
  return {
    id,
    // "Ryan (high)" only where Ryan comes in more than one quality.
    name: several ? `${name} (${quality.replace('_', ' ')})` : name,
    description: `${accent} ${who}, ${QUALITY_WORD[quality]} · ${sizeMb} MB`,
    accent,
    quality,
    sizeMb,
    speakers,
    licence,
  }
})

const PIPER_IDS = new Set(PIPER_VOICES.map((v) => v.id))
export function isPiperVoice(voiceId: string): boolean {
  return PIPER_IDS.has(voiceId)
}
```

  Rewrite the catalogue's doc comment:

  > Every English voice in rhasspy/piper-voices. Ids are verbatim and are
  > persisted in the rendition key, so they are never renamed. The licence
  > is the training dataset's and is the owner's to clear before charging
  > (several are non-commercial); it is recorded here, not enforced.
  > Multi-speaker voices speak as speaker 0.

  The previous four-voice comment is deleted.

- [ ] **Step 2: engines.ts.**

```ts
// lib/adapters/tts/engines.ts
import type { Voice } from './types'
import { KOKORO_VOICES } from './kokoro-voices'
import { PIPER_VOICES, isPiperVoice } from './piper-voices'

/**
 * Which in-browser engine speaks a voice. Plain data, so server routes can
 * import it without pulling kokoro-js or onnxruntime into their bundle.
 * Piper ids (`en_US-ljspeech-medium`) and Kokoro ids (`af_heart`) cannot
 * collide.
 */
export type LocalEngine = 'kokoro' | 'piper'

export function engineForVoice(voiceId: string): LocalEngine {
  return isPiperVoice(voiceId) ? 'piper' : 'kokoro'
}

/**
 * The provider id a rendition is keyed by. A browser deployment
 * (TTS_PROVIDER=kokoro) has two engines, and the voice says which one made
 * the audio; any other deployment is its own single provider. Kokoro
 * renditions made before Piper existed keep their 'kokoro' key, because
 * every Kokoro voice still maps there.
 */
export function renditionProviderId(deploymentId: string, voiceId: string | null | undefined): string {
  if (deploymentId !== 'kokoro' || !voiceId) return deploymentId
  return engineForVoice(voiceId)
}

/** Every voice a browser deployment offers, Kokoro first. */
export const BROWSER_VOICES: Voice[] = [...KOKORO_VOICES, ...PIPER_VOICES]
```

- [ ] **Step 3:** `npm run typecheck` should exit 0. Commit with
  `feat: offer all 38 english piper voices, routed by voice`.

### Task B4: Server keys renditions by the voice's engine

**Files:**
- Modify: `lib/adapters/index.ts` (`ttsProviderId`)
- Modify: `app/api/books/[id]/progress/route.ts`, `manifest/route.ts`,
  `reservation/route.ts`, `audio/route.ts`, `voice/route.ts`,
  `app/api/chunks/[id]/rendition/route.ts` (two calls),
  `timings/route.ts`, `prepare/route.ts`, `app/books/[id]/page.tsx`
- Test: `app/api/__tests__/rendition-route.test.ts` (add one test)

**Interfaces:**
- Consumes: `renditionProviderId` (B3).
- Produces: `ttsProviderId(env?: StorageEnv, voiceId?: string | null): string`.

- [ ] **Step 1: Write the failing routing test** in
  `rendition-route.test.ts`. Use that file's existing helpers for creating
  a user, book and chunk and for calling the route. Read the top of the
  file first and use its names. Then add:

```ts
  it('keys a piper voice’s audio under piper and a kokoro voice’s under kokoro', async () => {
    // TTS_PROVIDER=kokoro is "voices that run in the browser": two engines,
    // and the voice says which made the audio. Keyed by the deployment
    // instead, Piper audio would be stored as Kokoro's and a reader switching
    // engines would hear the wrong one.
    vi.stubEnv('TTS_PROVIDER', 'kokoro')
    // ...upload a rendition for the same chunk with voiceId 'en_US-ljspeech-medium',
    // then with 'af_heart', through the route as the existing tests do...
    const rows = await db.select().from(renditions).where(eq(renditions.chunkId, chunkId))
    expect(rows.map((r) => [r.providerId, r.voiceId]).sort()).toEqual([
      ['kokoro', 'af_heart'],
      ['piper', 'en_US-ljspeech-medium'],
    ])
  })
```

  Fill the upload calls from the file's own existing upload test; that
  test is the template. The assertion above is the part that matters.

- [ ] **Step 2:** `npx vitest run app/api/__tests__/rendition-route.test.ts`
  should FAIL, with Piper stored as `kokoro`.

- [ ] **Step 3: Implement.** In `lib/adapters/index.ts`:

```ts
import { renditionProviderId } from './tts/engines'
// ...
export function ttsProviderId(env: StorageEnv = process.env, voiceId?: string | null): string {
  return renditionProviderId(selectTtsKind(env), voiceId)
}
```

  At every call site, pass the voice the call already has. Each one reads
  `ttsProviderId(process.env, <voice>)`:
  - progress, manifest: the resolved `voiceId` local. Compute the voice
    first with `defaultVoiceForProvider(ttsProviderId())`, then the
    provider with the voice.
  - reservation: `body.voiceId`.
  - audio: `voiceId`.
  - voice route: `voiceId`.
  - rendition: the `voiceId` in scope at both lines 107 and 197.
  - timings, prepare: `voiceId`.
  - `app/books/[id]/page.tsx`: keep `const deployment = ttsProviderId()`
    for the UI's "is this a browser deployment" checks (pass `deployment` as
    the `providerId` prop as today), and use
    `ttsProviderId(process.env, bookVoiceId)` for `bookProgress` and
    `bookManifest`. Line 135's catalogue becomes
    `deployment === 'kokoro' ? BROWSER_VOICES : GEMINI_VOICES`.
  - `synthesize/route.ts` is server-only Gemini and is unchanged.

- [ ] **Step 4:** Run the routing test (PASS). **Mutation:** make
  `renditionProviderId` return `deploymentId` always, confirm the test
  FAILS, then revert. Run `npx vitest run app/api` (PASS).
- [ ] **Step 5:** Commit with `feat: key renditions by the engine that made them`.

### Task B5: Browser side: run, local store, picker, phones

**Files:**
- Modify: `lib/synthesis/run-controller.ts`
- Modify: `components/player/LocalAudio.tsx`
- Modify: `components/player/VoiceSelector.tsx`
- Modify: `components/player/PlayerBar.tsx:491`,
  `components/synthesis/SynthesisPanel.tsx`,
  `components/synthesis/AudioStudioDrawer.tsx`,
  `components/synthesis/DeviceSpecs.tsx`
- Modify: `lib/adapters/tts/kokoro-backend.ts` (`HANDHELD_NEEDS_GPU`
  becomes `localGenerateBlock`)
- Modify: `lib/synthesis/recommend.ts`
- Test: `lib/adapters/tts/__tests__/kokoro-backend.test.ts` (one test),
  `lib/synthesis/__tests__/recommend.test.ts` (update)

**Interfaces:**
- Consumes: `engineForVoice`, `renditionProviderId`, `BROWSER_VOICES`,
  `PIPER_VOICES`, `piperVoiceCached` (B2/B3); `PiperTtsProvider` (B1).
- Produces: `localGenerateBlock({ handheld, engine }): string | null`.
  `voiceDownload(voiceId): { label: string; cached: () => Promise<boolean> }`.

- [ ] **Step 1: Write the failing phone test** (Review Focus 3) in
  `kokoro-backend.test.ts`:

```ts
describe('localGenerateBlock', () => {
  it('lets a phone generate with Piper but not with Kokoro', () => {
    // Kokoro on a phone's processor takes days for a book; Piper runs
    // 7-18x real time on a laptop CPU and is the way to generate on a phone.
    expect(localGenerateBlock({ handheld: true, engine: 'piper' })).toBeNull()
    expect(localGenerateBlock({ handheld: true, engine: 'kokoro' })).toMatch(/Piper/)
    expect(localGenerateBlock({ handheld: false, engine: 'kokoro' })).toBeNull()
  })
})
```

- [ ] **Step 2:** Run it and expect FAIL (not exported).
- [ ] **Step 3: Implement** in `kokoro-backend.ts`, replacing
  `HANDHELD_NEEDS_GPU`:

```ts
/** Why Generate is refused on this device for this engine, or null when it is offered. */
export function localGenerateBlock({ handheld, engine }: { handheld: boolean; engine: 'kokoro' | 'piper' }): string | null {
  if (handheld && engine === 'kokoro') {
    return 'Kokoro voices are too slow to generate on a phone. Choose a Piper voice to generate here, or generate on a computer — listening works either way.'
  }
  return null
}
```

  Run it (PASS). Then fix the `HANDHELD_NEEDS_GPU` imports (`grep -rn HANDHELD_NEEDS_GPU`):
  - SynthesisPanel:
    `deviceBlockedReason = isBrowserProvider ? localGenerateBlock({ handheld, engine: engineForVoice(voiceId) }) : null`.
  - AudioStudioDrawer: step 2's paragraph uses the same value, passed in as
    a prop `deviceBlockedReason`, and `blocked={deviceBlockedReason !== null}`.
- [ ] **Step 4: recommend.ts.** Delete `if (handheld) return null` and
  restore the phone sentence branch (`'Phones heat up and may pause when you leave the page, so start with one chapter.'`).
  The Studio only shows a recommendation when `deviceBlockedReason` is
  null: in AudioStudioDrawer,
  `const rec = isKokoro && device && ready === 0 && !running && !deviceBlockedReason ? recommend(...) : null`.
  Update `recommend.test.ts` so a handheld gets a recommendation with
  `scope: 'chapter-first'`.
- [ ] **Step 5: run-controller.ts.** In the `if (browser)` branch:

```ts
      // Imported dynamically so neither engine's runtime lands in the server
      // bundle. Each engine loads differently (Kokoro has one model for every
      // voice, Piper one per voice), so each branch makes its own provider
      // and the load call that goes with it.
      let provider: TtsProvider & { dispose(): void }
      let load: (onProgress: (f: number) => void, signal: AbortSignal) => Promise<unknown>
      if (engineForVoice(request.voiceId) === 'piper') {
        const { PiperTtsProvider } = await import('@/lib/adapters/tts/piper')
        const piper = new PiperTtsProvider()
        provider = piper
        load = (onProgress, signal) => piper.load(request.voiceId, onProgress, signal)
      } else {
        const { KokoroTtsProvider } = await import('@/lib/adapters/tts/kokoro')
        const kokoro = new KokoroTtsProvider()
        provider = kokoro
        load = (onProgress, signal) => kokoro.load(onProgress, signal)
      }
```

  Then `await load((fraction) => push(token, { modelProgress: fraction }), controller.signal)`
  replaces `provider.load(...)`. The existing
  `controller.signal.addEventListener('abort', () => provider.dispose())`
  and `synthesizeBookInBrowser({ provider, ... })` are unchanged. `browser-runner.ts` keys the local store by `provider.id`,
  which is now `piper` or `kokoro`. Update the comment at
  `browser-runner.ts:241-245` to say the id is the engine's and matches
  `renditionProviderId`.
- [ ] **Step 6: LocalAudio.tsx.** The store and context key by the
  engine. After `const voiceId = ...` (line 100), add
  `const keyProvider = renditionProviderId(providerId, voiceId)`, and use
  `keyProvider` in `useHeldChunkIds(store, bookId, keyProvider, voiceId)`,
  `heldKey(bookId, keyProvider, voiceId)` and the context value's
  `providerId` (with the memo deps). Everything downstream
  (`useBlobUrls`, `ExportControls`, `PlayerBar`'s `local.providerId`) then
  reads the engine id. Check that nothing reads `local.providerId === 'kokoro'`
  as "browser deployment": `grep -rn "local.providerId" components hooks`.
  It is only used as a key today.
- [ ] **Step 7: VoiceAudition.** It is passed the deployment id by the
  selector. Change `VoiceSelector` to pass
  `providerId={renditionProviderId(providerId, value)}` to `VoiceAudition`,
  so a Piper voice looks for `/voices/piper/<id>.mp3`.
- [ ] **Step 8: VoiceSelector groups.** Replace the `providerId === 'kokoro'`
  branch:

```ts
    if (providerId === 'kokoro') {
      const groups: { label: string; voices: Voice[] }[] = []
      const add = (label: string, v: Voice) => {
        const g = groups.find((x) => x.label === label)
        if (g) g.voices.push(v)
        else groups.push({ label, voices: [v] })
      }
      for (const v of voices) {
        if (isPiperVoice(v.id)) {
          const pv = v as PiperVoice
          add(`Piper — fast · ${pv.accent}`, v)
        } else {
          const accent = v.id.startsWith('a') ? 'American' : 'British'
          const who = v.id[1] === 'f' ? 'female' : 'male'
          add(`Kokoro — natural · ${accent} ${who}`, v)
        }
      }
      return groups
    }
```

  `withoutGroup` strips the part of the label after the last ` · `, so
  "American female, warm" under "Kokoro — natural · American female" shows
  "warm":

```ts
function withoutGroup(description: string, group: string): string {
  const tail = group.split(' · ').pop() ?? group
  const prefix = `${tail.toLowerCase()}, `
  return description.toLowerCase().startsWith(prefix) ? description.slice(prefix.length) : description
}
```

  Piper descriptions ("American female, medium quality · 63 MB") under
  "Piper — fast · American" keep their full text, which is right because
  the gender is not in the label.
- [ ] **Step 9: Catalogues.** `PlayerBar.tsx:491` and
  `SynthesisPanel.tsx:127` become
  `providerId === 'kokoro' ? BROWSER_VOICES : GEMINI_VOICES`.
- [ ] **Step 10: Download size and cached state per voice.** Add to
  `engines.ts` (it imports nothing heavy):

```ts
import { KOKORO_MODEL_SIZE_LABEL } from './kokoro-backend'
/** The download a voice costs on first use, as a label. Kokoro is one model for all its voices; Piper is one per voice. */
export function voiceDownloadLabel(voiceId: string): string {
  const piper = PIPER_VOICES.find((v) => v.id === voiceId)
  return piper ? `${piper.sizeMb}MB` : KOKORO_MODEL_SIZE_LABEL
}
```

  `kokoro-backend.ts` must stay free of kokoro-js imports. It is already
  plain constants, and the spec's server-safe requirement holds.
  - SynthesisPanel's `modelHere` effect becomes:
    `engineForVoice(voiceId) === 'piper' ? piperVoiceCached(voiceId) : modelCached()`,
    with dependencies `[isBrowserProvider, voiceId]`.
  - The Studio and DeviceSpecs get `modelSizeLabel={voiceDownloadLabel(voiceId)}`
    back as a prop. This undoes A3's constant read, now that it varies.
  - DeviceSpecs' "Generates on" for a Piper voice is still
    `KOKORO_BACKEND_LABEL` ("Processor (WASM)"), so rename the constant
    `LOCAL_BACKEND_LABEL`.
- [ ] **Step 11: Funnel events.** In `PiperTtsProvider.load`, mirror
  Kokoro's `funnel('funnel.model_download_started' | 'completed', ...)`
  calls, gated on `!(await piperVoiceCached(voiceId))`, with
  `{ engine: 'piper', voiceId }`. Add `engine: 'kokoro'` to Kokoro's two
  calls.
- [ ] **Step 12: Run.** `npm run typecheck` (exit 0), then
  `npx vitest run components/synthesis components/player lib/synthesis lib/adapters`
  (exit 0). Commit with
  `feat: generate with piper voices, and on phones`.

### Task B6: Piper audition clips

**Files:**
- Create: `scripts/make-piper-voice-samples.mts`
- Create: `public/voices/piper/*.mp3` (38)
- Modify: `docs/voice-samples.md`

- [ ] **Step 1:** Write the script. It uses the app's own engine and
  provider in Node, runs onnxruntime-web on its Node WASM build,
  `phonemize` from `phonemizer`, `exposePiperDurations` and `encodeMp3`,
  and uses the same `SENTENCE` as the Kokoro script. For each voice it
  downloads the model and config from `piperModelUrl(id)` into
  `/private/tmp/piper-samples-cache/` (skipped when present), builds
  `createPiperEngine` with a loader that returns it, synthesizes through
  `PiperTtsProvider`, and writes
  `public/voices/piper/<id>.mp3`. Copy the lamejs `require.cache` shim from
  `make-voice-samples.mts` verbatim, with its comment.
- [ ] **Step 2:** `npx tsx scripts/make-piper-voice-samples.mts` should
  produce 38 clips and exit 0. Expect 25–45 KB each, and check with
  `du -sh public/voices/piper`.
- [ ] **Step 3:** Add a Piper section to `docs/voice-samples.md` (how to
  regenerate). Commit with `feat: audition clips for every piper voice`.

### Task B7: Verify, PR, merge

- [ ] **Step 1:** Run the full suite with `npm test` (exit 0) and then
  `npm run build:verify` (exit 0). `package.json` scripts changed, so both
  are required.
- [ ] **Step 2:** In the owner's Chrome on localhost:3000:
  - The picker shows the Kokoro groups, then "Piper — fast · American" and
    "· British".
  - Audition a Piper voice and hear it.
  - Pick `en_US-ljspeech-medium` and generate one chapter. The 64 MB
    download progresses, generation is clearly faster than Kokoro, it plays,
    and words highlight.
  - Switch back to a Kokoro voice: its earlier audio is still there.
  - Resize to mobile (`resize_window` preset mobile). With a Kokoro voice,
    Generate is refused with the Piper sentence. With a Piper voice it is
    offered. Reset to desktop.
- [ ] **Step 3:** Push and open a PR titled
  `feat: piper voices beside kokoro, chosen by voice`. Its body covers the
  problem (Kokoro on the processor is about 2× real time), the in-browser
  patch, the routing, and the verification. Watch CI, wait 4 minutes,
  merge with `--merge` if green, and keep the branch.
- [ ] **Step 4:** Merge the docs branch `docs/local-voices-spec` (spec and
  this plan) the same way, as its own PR, before or with PR A.
