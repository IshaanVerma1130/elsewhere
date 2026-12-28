# Read-along 1a: capture word timings in the worker — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Kokoro generation returns the model's per-token durations and the phoneme string alongside the audio, and a pure function turns them into per-word times.

**Architecture:** Replace the minified `kokoro-js` 1.2.1 browser bundle with its vendored Apache-2.0 source (`vendor/kokoro-js/`), patched so `generate()` keeps the `durations` output that `generate_from_ids` used to throw away. `scripts/vendor-kokoro.mjs` bundles that source with esbuild into the same served path (`public/vendor/kokoro/kokoro.web.js`), so the worker's import is unchanged. The model switches to `onnx-community/Kokoro-82M-v1.0-ONNX-timestamped`, the only export that has a `durations` output. A new pure module converts durations + phonemes into word/punctuation times in phoneme space. Nothing consumes those times yet — 1b maps them onto the text and stores them.

**Tech Stack:** `@huggingface/transformers` 3.8.1 (web build), `onnxruntime-web` 1.22.0-dev, esbuild (already in node_modules), vitest.

**Spec:** the user's brief (item 1, PR 1a), plus the spike findings below.

## Spike findings (done, 2026-09-30 — build on these, do not re-derive)

Run in Node against the timestamped model, q8 and fp32, 5 sentences × voices `af_heart` and `bm_george`:

- Outputs: `waveform` float32 `[1, samples]` and `durations` float32 `[1, tokens]`.
- `durations.length === phonemes.length + 2` — one token per phoneme character, plus one pad token at each end.
- Durations are **floats** (the pre-rounding prediction). The raw ratio `waveform.length / sum(durations)` wanders 590–612 and is NOT usable.
- The model rounds internally: with `frames = max(1, round(d))`, `waveform.length / sum(frames)` is **exactly 600.0000** in all 10 cases. So one frame is 600 samples = 25 ms at 24 kHz.
- kokoro-js phonemizes by splitting on `;:,.!?¡¿—…"«»“”(){}[]` (with surrounding whitespace) and passing those runs through verbatim; everything else goes through eSpeak. Its own `normalize_text` rewrites `“”`→`"`, `(`→`«`, `)`→`»` and a few others before that, so the punctuation in the phoneme string is a normalized form of the text's.

## Global Constraints

- Never commit to `main`. Branch: `feat/read-along-capture-timings`.
- `.env` is never staged, committed or printed.
- Commit style: lowercase imperative subject under ~60 chars, body says why, wrapped at 72, ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Test budget (HARD RULE, verbatim from the owner):
  1. Run a test ONLY right after a code change that alters the app's behaviour. Never re-run a test on code that hasn't changed since it last passed — not to "confirm", not after a revert.
  2. TDD/mutation checks: RED run (new test, before the fix), GREEN run (after the fix), one run with the mutation applied. After reverting the mutation, do NOT re-run — confirm the revert with `git diff` instead.
  3. Comment-, copy-, docs- or type-only edits: `npm run typecheck` at most, no vitest.
  4. The full `npm test` + `npm run build:verify` run ONCE, after the whole set of changes for a branch is done, right before pushing. CI reruns everything on the PR.
  5. Reviewers and re-reviewers never run tests or builds.
- Check exit codes; never pipe a command whose status matters.
- `build:verify`, never bare `build`.
- Few tests, each earning its place: one per decision the code makes; mutate the code and see it fail before keeping a test.
- Implementers do NOT push, open PRs, or merge. The controller does.

---

### Task 1: Vendor kokoro-js source and return durations from the worker

**Files:**
- Create: `vendor/kokoro-js/LICENSE` (Apache-2.0 text, copied from `node_modules/kokoro-js/LICENSE`)
- Create: `vendor/kokoro-js/README.md` (origin, version, what we patched and why)
- Create: `vendor/kokoro-js/src/kokoro.js`, `phonemize.js`, `splitter.js`, `voices.js` — copy from `<scratch>` (fetched from `github.com/hexgrad/kokoro/tree/main/kokoro.js/src`, package.json there says 1.2.1). If that path is gone, re-fetch with `curl -sfL https://raw.githubusercontent.com/hexgrad/kokoro/main/kokoro.js/src/<file>`.
- Modify: `scripts/vendor-kokoro.mjs`
- Modify: `public/workers/kokoro-worker.js`
- Modify: `lib/adapters/tts/kokoro-backend.ts:1` (model id)
- Modify: `lib/adapters/tts/kokoro-worker-loader.ts` (`Reply` type, resolve value)
- Modify: `lib/adapters/tts/kokoro.ts:299-313` (`RawAudioLike`)
- Modify: `lib/adapters/tts/__tests__/kokoro-worker-source.test.ts` (only if an existing assertion breaks; see Step 5)

**Interfaces:**
- Produces: `RawAudioLike` gains two optional fields —
  ```ts
  /** The model's per-token durations, in frames, pads included (length = phonemes.length + 2). */
  durations?: Float32Array | null
  /** The phoneme string the model was fed, one token per character. */
  phonemes?: string | null
  ```
  Optional because test mocks and a failed alignment omit them. Task 2 consumes exactly these names.
- Produces: vendored `KokoroTTS.generate(text, { voice, speed })` resolves `{ audio: Float32Array, samplingRate: number, durations: Float32Array, phonemes: string }`.

- [ ] **Step 1: Copy the source in and patch `kokoro.js`**

Copy the four files and LICENSE. In `vendor/kokoro-js/src/kokoro.js`:

`generate()` currently returns `this.generate_from_ids(...)`. Change it to keep the phonemes and return the new shape:

```js
  async generate(text, { voice = "af_heart", speed = 1 } = {}) {
    const language = this._validate_voice(voice);

    const phonemes = await phonemize(text, language);
    const { input_ids } = this.tokenizer(phonemes, {
      truncation: true,
    });

    const { waveform, durations } = await this._infer(input_ids, { voice, speed });
    return { audio: waveform, samplingRate: SAMPLE_RATE, durations, phonemes };
  }
```

Split the old `generate_from_ids` body into `_infer` (returns `{ waveform: Float32Array, durations: Float32Array | null }` from `await this.model(inputs)` — `durations` is `outputs.durations?.data ?? null`, so the non-timestamped model still works), and keep `generate_from_ids` returning `new RawAudio(waveform, SAMPLE_RATE)` via `_infer` so `stream()` is untouched.

Also at the top of the file, after the imports, point ONNX Runtime at our own origin instead of the CDN that transformers.web.js defaults to when `wasmPaths` is unset:

```js
// transformers.web.js sets wasmPaths to cdn.jsdelivr.net at import time when
// nothing else has. Served from /vendor/kokoro/, the runtime files sit beside
// this bundle, so resolve them from here: no CDN, and it works offline.
if (hf?.backends?.onnx?.wasm) {
  hf.backends.onnx.wasm.wasmPaths = new URL("./", import.meta.url).href;
}
```

In `voices.js`, the Node branch reads `fs`/`path`. They are bundled as empty modules (Step 2), so `fs && Object.hasOwn(fs, 'readFile')` is false in the browser and it fetches — leave it.

Write `vendor/kokoro-js/README.md`: source URL, version 1.2.1, license, and a "Local changes" list (the `generate()` return shape and `_infer`, the `wasmPaths` line), each with one sentence of why.

- [ ] **Step 2: Bundle it from the vendor script**

In `scripts/vendor-kokoro.mjs`: remove the `kokoro.web.js` entry from `FILES` (the ORT runtime files stay), and before the copy loop, build the bundle with esbuild:

```js
import { build } from 'esbuild'

const bundleOut = path.join(dest, 'kokoro.web.js')
const bundleSrc = path.join(root, 'vendor', 'kokoro-js', 'src', 'kokoro.js')
await build({
  entryPoints: [bundleSrc],
  outfile: bundleOut,
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  // kokoro-js's package.json maps these to false for browsers; voices.js
  // falls back to fetch() when fs has no readFile.
  alias: {},
  external: [],
  plugins: [emptyNodeBuiltins(['fs/promises', 'path', 'fs', 'url', 'node:fs', 'node:path', 'node:url'])],
  logLevel: 'warning',
})
```

with a small plugin that resolves those ids to an empty module (`export default {}` plus no named exports). Keep the "up to date" skip: rebuild only when any file in `vendor/kokoro-js/src` or `node_modules/@huggingface/transformers/package.json` is newer than the output. Update the header comment: it now builds from vendored source, and why (the published bundle discards `durations`). `import.meta.url` survives because the output is ESM — say so in the comment, since that is what the old comment warned about.

Run: `npm run vendor:kokoro; echo "exit=$?"`
Expected: exit=0, `public/vendor/kokoro/kokoro.web.js` exists. Then:
`grep -c "cdn.jsdelivr" public/vendor/kokoro/kokoro.web.js` — the string may remain (it is transformers' default), that is fine because our assignment overrides it; confirm `grep -c 'new URL("./",import.meta.url)' public/vendor/kokoro/kokoro.web.js` is ≥ 1.

- [ ] **Step 3: Switch the model id**

`lib/adapters/tts/kokoro-backend.ts:1`:
```ts
/**
 * The timestamped export: the same weights as Kokoro-82M-v1.0-ONNX, plus a
 * `durations` output giving each phoneme token's length. That output is
 * what read-along timing is built from; the plain export does not have it.
 * File sizes match the plain export to within 61 bytes, so the size labels
 * below still hold.
 */
export const KOKORO_MODEL_ID = 'onnx-community/Kokoro-82M-v1.0-ONNX-timestamped'
```
`lib/model-cache.ts` matches cached URLs with `includes(KOKORO_MODEL_ID)`; the old URLs do not contain `-timestamped`, so an old cache correctly reads as "not downloaded". No change there.

- [ ] **Step 4: Carry durations and phonemes through the worker and loader**

`public/workers/kokoro-worker.js`, in the `generate` branch — the result is now `{ audio, samplingRate, durations, phonemes }`:

```js
      const transfer = [audio.audio.buffer]
      if (audio.durations) transfer.push(audio.durations.buffer)
      self.postMessage(
        {
          id,
          type: 'generated',
          audio: audio.audio,
          samplingRate: audio.samplingRate,
          durations: audio.durations ?? null,
          phonemes: audio.phonemes ?? null,
          tokens,
        },
        transfer,
      )
```
Keep the literal `[audio.audio.buffer]` text present (the source test matches it) — writing `const transfer = [audio.audio.buffer]` satisfies it.

Also log the model's output shape once per worker, at `debug`, the first time a generation succeeds (the spike asked for this to be observable in the real worker):
```js
      if (!loggedOutputs) {
        loggedOutputs = true
        log('debug', 'tts.worker.outputs', {
          samples: audio.audio.length,
          durationTokens: audio.durations ? audio.durations.length : null,
          phonemeChars: audio.phonemes ? audio.phonemes.length : null,
        })
      }
```
Check `lib/log/types.ts` accepts these field names (it may have a denylist that redacts anything containing `token` — `durationTokens` contains it. If so, name it `durationCount`). Declare `let loggedOutputs = false` at module top.

`lib/adapters/tts/kokoro-worker-loader.ts`: add `durations?: Float32Array | null` and `phonemes?: string | null` to `Reply`, and include them in the object the `generated` reply resolves (find where `audio`, `sampling_rate` and `tokens` are mapped into a `RawAudioLike`).

`lib/adapters/tts/kokoro.ts`: add the two optional fields to `RawAudioLike` exactly as in **Interfaces**.

- [ ] **Step 5: Typecheck and run the affected existing tests**

Run: `npm run typecheck; echo "exit=$?"` — Expected: exit=0.
Run: `npx vitest run lib/adapters/tts; echo "exit=$?"` — Expected: exit=0. If `kokoro-worker-source.test.ts` fails because of the new transfer list, adjust the assertion to the new shape rather than weakening it (it must still prove the samples are transferred).

- [ ] **Step 6: Commit**

```bash
git add vendor/kokoro-js scripts/vendor-kokoro.mjs public/workers/kokoro-worker.js lib/adapters/tts/kokoro-backend.ts lib/adapters/tts/kokoro-worker-loader.ts lib/adapters/tts/kokoro.ts lib/adapters/tts/__tests__/kokoro-worker-source.test.ts
git commit
```
Subject: `feat: vendor kokoro-js and keep the model's durations`.

---

### Task 2: Turn durations into per-word times

**Files:**
- Create: `lib/adapters/tts/kokoro-timings.ts`
- Test: `lib/adapters/tts/__tests__/kokoro-timings.test.ts`

**Interfaces:**
- Consumes: `RawAudioLike.durations` / `.phonemes` from Task 1.
- Produces (1b consumes these names exactly):
  ```ts
  /** A run of the phoneme string: a spoken word, or punctuation passed through verbatim. */
  export type PhonemeSpan = {
    kind: 'word' | 'punct'
    /** The phoneme characters (for 'punct', the punctuation itself, spaces trimmed). */
    text: string
    /** Milliseconds from the start of the untrimmed segment audio. */
    startMs: number
    endMs: number
  }
  /** Samples per duration frame, measured: exactly 600 across voices and dtypes. */
  export const SAMPLES_PER_FRAME = 600
  export const KOKORO_PUNCTUATION = ';:,.!?¡¿—…"«»“”(){}[]'
  export function phonemeSpans(
    phonemes: string,
    durations: ArrayLike<number>,
    sampleRate: number,
  ): PhonemeSpan[] | null
  ```

**Behaviour:**
- Returns `null` when `durations.length !== phonemes.length + 2` (the tokenizer dropped or truncated something, so nothing can be aligned — the caller falls back to the estimate).
- `frames(i) = Math.max(1, Math.round(durations[i]))`; `ms(frames) = frames * SAMPLES_PER_FRAME / sampleRate * 1000`.
- A cursor starts at `ms(frames(0))` (the leading pad). Walk `phonemes[k]` with duration index `k + 1`:
  - a space advances the cursor and closes any open span;
  - a character in `KOKORO_PUNCTUATION` belongs to a `'punct'` span (consecutive punctuation merges into one span);
  - anything else belongs to a `'word'` span (consecutive non-space, non-punct characters).
- A span's `startMs` is the cursor when its first character begins; `endMs` is the cursor after its last character.
- The trailing pad is not part of any span.

- [ ] **Step 1: Write the failing tests**

Two decisions worth a test each: the timing arithmetic (pads excluded, rounding, 600 samples/frame), and the refusal to align a mismatched length.

```ts
import { describe, it, expect } from 'vitest'
import { phonemeSpans } from '../kokoro-timings'

describe('phonemeSpans', () => {
  it('times each word from rounded frames, skipping the pad at each end', () => {
    // "hˈɛ ju." -> tokens: pad, h,ˈ,ɛ, space, j,u, ., pad
    // Raw floats as the model emits them; each rounds to the frames noted.
    const phonemes = 'hˈɛ ju.'
    const durations = [4.4 /*4*/, 2.6 /*3*/, 0.2 /*1 (floor of 1)*/, 3.5 /*4*/, 1.1 /*1*/, 2.4 /*2*/, 5.0 /*5*/, 3.0 /*3*/, 7.7 /*8*/]
    const spans = phonemeSpans(phonemes, durations, 24_000)
    // 25 ms per frame at 24 kHz. Leading pad: 4 frames = 100 ms.
    expect(spans).toEqual([
      { kind: 'word', text: 'hˈɛ', startMs: 100, endMs: 300 }, // 3+1+4 = 8 frames
      // space: 1 frame -> 325
      { kind: 'word', text: 'ju', startMs: 325, endMs: 500 }, // 2+5 = 7 frames
      { kind: 'punct', text: '.', startMs: 500, endMs: 575 }, // 3 frames
    ])
  })

  it('refuses to align when the token count does not match the phonemes', () => {
    // The tokenizer truncates past 510 phonemes; a durations array that is
    // not phonemes + 2 long cannot be attributed to characters at all.
    expect(phonemeSpans('abc', [1, 1, 1, 1], 24_000)).toBeNull()
  })
})
```

- [ ] **Step 2: Run to see it fail**

Run: `npx vitest run lib/adapters/tts/__tests__/kokoro-timings.test.ts; echo "exit=$?"`
Expected: FAIL — cannot resolve `../kokoro-timings`.

- [ ] **Step 3: Implement `lib/adapters/tts/kokoro-timings.ts`**

```ts
/** Samples per duration frame. Measured, not documented: waveform.length / sum(max(1, round(d))) was exactly 600 for 5 sentences x 2 voices on both the q8 and fp32 exports. */
export const SAMPLES_PER_FRAME = 600

/** kokoro-js's phonemizer passes exactly these through untouched, which is what makes them fixed points. */
export const KOKORO_PUNCTUATION = ';:,.!?¡¿—…"«»“”(){}[]'

export type PhonemeSpan = {
  kind: 'word' | 'punct'
  text: string
  startMs: number
  endMs: number
}

export function phonemeSpans(
  phonemes: string,
  durations: ArrayLike<number>,
  sampleRate: number,
): PhonemeSpan[] | null {
  if (durations.length !== phonemes.length + 2) return null
  const msPerFrame = (SAMPLES_PER_FRAME / sampleRate) * 1000
  // The model rounds each prediction to whole frames, never below one. The
  // raw floats summed to within 2% of the audio; the rounded ones are exact.
  const ms = (i: number) => Math.max(1, Math.round(durations[i])) * msPerFrame

  const spans: PhonemeSpan[] = []
  let cursor = ms(0)
  let open: PhonemeSpan | null = null
  for (let k = 0; k < phonemes.length; k += 1) {
    const ch = phonemes[k]
    const kind = ch === ' ' ? null : KOKORO_PUNCTUATION.includes(ch) ? 'punct' : 'word'
    if (!kind || (open && open.kind !== kind)) open = null
    if (kind && !open) {
      open = { kind, text: '', startMs: cursor, endMs: cursor }
      spans.push(open)
    }
    cursor += ms(k + 1)
    if (open) {
      open.text += ch
      open.endMs = cursor
    }
  }
  return spans
}
```

(Floating-point: 25 ms is exact for 24 kHz, but round `startMs`/`endMs` to 0.001 if a test shows drift — do not round to whole ms here; 1b applies offsets and rounds once at the end.)

- [ ] **Step 4: Run to see it pass**

Run: `npx vitest run lib/adapters/tts/__tests__/kokoro-timings.test.ts; echo "exit=$?"`
Expected: PASS.

- [ ] **Step 5: Mutation check**

Temporarily change `cursor = ms(0)` to `cursor = 0`, run the file once, confirm the first test FAILS, revert, confirm with `git diff` (do not re-run).

- [ ] **Step 6: Commit**

```bash
git add lib/adapters/tts/kokoro-timings.ts lib/adapters/tts/__tests__/kokoro-timings.test.ts
git commit
```
Subject: `feat: turn kokoro durations into per-word times`.

---

### Task 3 (controller): verify in the real app, then PR

Not for a subagent — the controller does this.

- [ ] `npm test; echo "exit=$?"` and `npm run build:verify; echo "exit=$?"` once. Both exit 0.
- [ ] Dev server on :3000 (only port). In the owner's Chrome (claude-in-chrome tools), open a book and generate one passage. Confirm: the new model downloads from huggingface.co (`-timestamped` in the URL), no request goes to `cdn.jsdelivr.net`, generation completes and the audio plays, and `/logs` shows `tts.worker.outputs` with `durationCount === phonemeChars + 2` and `samples === 600 × sum(rounded durations)` (samples divisible by 600).
- [ ] Push, open the PR (problem, cause, verification), wait for `verify` to pass by parsing `gh pr checks`, merge with `--merge`, keep the branch, confirm the deploy run.
