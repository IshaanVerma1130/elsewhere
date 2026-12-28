# Read-along 1b: map word timings onto the raw text and store them — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every newly generated Kokoro rendition carries per-word timings `[charStart, charEnd, startMs]` in RAW chunk characters and in the playback clock of its encoded MP3, stored on `audio_renditions` and beside device-held audio in IndexedDB.

**Architecture:** Four pure pieces joined in two places. (1) The rules normalizer records which normalized characters came from which raw characters (`TextEdit[]`). (2) `alignSegment` turns 1a's `PhonemeSpan[]` into word times over the segment's normalized text, exact where words match 1:1 and interpolated within a clause where they do not. (3) `KokoroTtsProvider.synthesize` applies the offsets its own audio assembly introduces (trimmed leading silence, pauses, concatenation) and returns chunk-level timings in normalized characters. (4) The browser runner maps normalized → raw with the edits from `prepare`, adds the measured MP3 decode delay, compacts, and sends the timings in the same JSON POST that carries `durationMs`.

**Tech Stack:** TypeScript, drizzle (Postgres jsonb), IndexedDB, vitest.

**Spec:** the owner's chat brief, item 1, PR 1b. Depends on PR 1a (`phonemeSpans`, `RawAudioLike.durations/phonemes`), merged.

## Measured facts (do not re-derive)

- One duration frame = 600 samples (1a spike; confirmed in Chrome on WebGPU/fp32 and wasm/q8).
- **MP3 decode delay = 1105 samples** (46.04 ms at 24 kHz). Measured 2026-09-30 in Chrome on 12 stored renditions: `decodeAudioData` returns the file untrimmed (decoded length == our frame-counted `durationMs` exactly), and speech first appears at samples 1160–1257 (median 1214). Subtracting the 120-sample (5 ms) trim buffer gives ≈1094, i.e. LAME's standard encoder delay 576 + decoder delay 529 = 1105. So a word at PCM time t plays at t + 46.04 ms.
- The reader renders `chunk.rawText`, and `sentenceOffsets` index into it — so stored char offsets must be raw-chunk-relative.
- `prepare` returns the persisted `normalized_text`, which may have been written by the rules normalizer (default, `NORMALIZER_PROVIDER` unset) or by Gemini. Only the rules normalizer can emit an exact map; for anything else `edits` is `null` and the rendition gets no timings (the estimate fallback stays in force). The one exception is text identical to the raw text (e.g. a degraded pass), which is the identity map `[]`.

## Global Constraints

- Branch `feat/read-along-map-and-store` off `main` (after #123 merged). Never commit to `main`.
- `.env` is never staged, committed or printed.
- Every book, chapter, chunk and rendition query stays scoped by `userId`; another user's row answers 404, never 403.
- A `route.ts` exports only route handlers plus Next's config exports.
- Migrations apply to BOTH `DATABASE_URL` and `DATABASE_URL_TEST` (the controller runs them).
- Timing must never fail audio: invalid or missing timings store `null` and log a warning; they never turn a chunk's upload into an error.
- Wire format of stored timings: `WordTiming = [charStart: number, charEnd: number, startMs: number]`, integers, raw-chunk-relative chars, ms from the start of the encoded MP3's playback, sorted by `startMs`.
- Commit style: lowercase imperative subject under ~60 chars, why-body wrapped at 72, trailer exactly `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Test budget (HARD RULE, verbatim from the owner):
  1. Run a test ONLY right after a code change that alters the app's behaviour. Never re-run a test on code that hasn't changed since it last passed — not to "confirm", not after a revert.
  2. TDD/mutation checks: RED run (new test, before the fix), GREEN run (after the fix), one run with the mutation applied. After reverting the mutation, do NOT re-run — confirm the revert with `git diff` instead.
  3. Comment-, copy-, docs- or type-only edits: `npm run typecheck` at most, no vitest.
  4. The full `npm test` + `npm run build:verify` run ONCE, after the whole set of changes for a branch is done, right before pushing. CI reruns everything on the PR.
  5. Reviewers and re-reviewers never run tests or builds.
- Few tests, each earning its place: one per decision; mutate to see it fail.
- Implementers never push, open PRs or merge; the controller does.

---

### Task 1: The rules normalizer records where each normalized character came from

**Files:**
- Create: `lib/adapters/normalizer/mapped-text.ts`
- Modify: `lib/adapters/normalizer/rules.ts` (each rule rewritten on `MappedText`; exported string functions keep their exact signatures and output)
- Test: `lib/adapters/normalizer/__tests__/mapped-text.test.ts`

**Interfaces — Produces:**
```ts
/** [normStart, normEnd, rawStart, rawEnd]: a normalized range produced by rewriting a raw range. Everything outside the listed ranges is copied 1:1. Sorted, non-overlapping. */
export type TextEdit = [number, number, number, number]

export class MappedText {
  constructor(raw: string)
  get text(): string
  /** Same contract as String.prototype.replace with a global RegExp and a replacer function. */
  replace(pattern: RegExp, replacer: (match: string, ...args: any[]) => string): this
  edits(): TextEdit[]
}

/** Raw range covering normalized [start, end). Inside an edit, the whole edit's raw range. */
export function toRawRange(edits: TextEdit[], start: number, end: number): [number, number]

/** The rules pipeline, with its map. `.text` is byte-identical to `new RulesNormalizer().normalize(raw)`. */
export function normalizeRulesWithMap(raw: string): { text: string; edits: TextEdit[] }
```

**Design:** `MappedText` holds an ordered list of pieces `{ text, rawStart, rawEnd, copied: boolean }` (initially one copied piece). `replace` runs the regex over the joined text; for each match it computes the raw range covered by the matched normalized range (union of the pieces it overlaps, clipped for copied pieces, whole for rewritten ones) and replaces those characters with one rewritten piece `{ text: replacement, rawStart, rawEnd, copied: false }`. A replacement equal to the match leaves the pieces untouched. Offsets inside a copied piece map by `rawStart + (i - pieceNormStart)`. `edits()` emits one `TextEdit` per non-copied piece. The replacer must receive the same `(match, ...groups, offset, full)` arguments `String.replace` passes, with `offset`/`full` referring to the current normalized text — several rules (`expandAbbreviations`, `expandRomanNumerals`) read them.

Rewrite `RulesNormalizer.normalize` to `return { text: normalizeRulesWithMap(text).text, degraded: false }`, and keep each exported function (`expandAbbreviations`, etc.) as a thin wrapper `(s) => apply<Rule>(new MappedText(s)).text` so their existing tests keep passing unchanged. **The existing `rules.test.ts` and `web-addresses.test.ts` are the proof that output did not change — do not edit them.**

- [ ] **Step 1: Write the failing test** — one test for the decision "unchanged words map exactly; a rewrite maps as a whole to what it replaced":
```ts
import { describe, it, expect } from 'vitest'
import { normalizeRulesWithMap, toRawRange } from '../mapped-text'

describe('normalizeRulesWithMap', () => {
  it('maps untouched words exactly and a rewrite back to the whole raw span it replaced', () => {
    const raw = 'Dr. Smith paid $5 (approx.) on the 3rd.'
    const { text, edits } = normalizeRulesWithMap(raw)
    const back = (word: string) => {
      const i = text.indexOf(word)
      const [s, e] = toRawRange(edits, i, i + word.length)
      return raw.slice(s, e)
    }
    expect(back('Smith')).toBe('Smith')
    expect(back('3rd')).toBe('3rd')
    expect(back('Doctor')).toBe('Dr.')
    expect(back('dollars')).toBe('$5')
  })
})
```
(Adjust only the expected normalized words if the real rules produce different wording — read `rules.ts` first; e.g. confirm "approx." becomes "approximately" and the parenthesis becomes commas.)
- [ ] **Step 2:** run it, see it fail (module missing).
- [ ] **Step 3:** implement `mapped-text.ts` and move each rule onto it in `rules.ts`.
- [ ] **Step 4:** run `npx vitest run lib/adapters/normalizer; echo "exit=$?"` — the new test AND every existing normalizer test pass.
- [ ] **Step 5: Mutation:** make `toRawRange` return the normalized range unchanged; run the new test once, see it fail; revert; confirm with `git diff`.
- [ ] **Step 6:** `npm run typecheck`; commit `feat: record where each normalized character came from`.

---

### Task 2: `prepare` hands the browser the map

**Files:**
- Modify: `lib/pipeline/synthesize.ts` (`PrepareResult`, `prepareChunk`)
- Test: `lib/pipeline/__tests__/synthesize.test.ts` (extend the existing prepareChunk describe)

**Interfaces:**
- Consumes: `normalizeRulesWithMap`, `TextEdit` (Task 1).
- Produces: `PrepareResult` uncached branch becomes `{ cached: false; text: string; edits: TextEdit[] | null }`.

**Decision (the one test):** `edits` is
- `[]` when the text sent equals `chunk.rawText`;
- `normalizeRulesWithMap(rawText).edits` when `normalizeRulesWithMap(rawText).text === text` (covers both a fresh rules pass and a persisted rules pass — recomputing is cheap and proves the map belongs to exactly this text);
- `null` otherwise (Gemini, or rules text from an older rule set that no longer reproduces).

- [ ] Write one DB-backed test in the existing prepareChunk block: a chunk whose `normalizedText` was persisted by something other than the rules pipeline (e.g. set it to `'Doctor Smith, with feeling.'` for raw `'Dr. Smith.'`) returns `edits: null`, and a fresh chunk prepared with `RulesNormalizer` returns an array whose `toRawRange` maps `Doctor` back to `Dr.`. RED, implement, GREEN, mutation (always return `[]`), revert, commit `feat: send the normalization map with prepared text`.

---

### Task 3: Align phoneme spans with the segment's words

**Files:**
- Create: `lib/adapters/tts/kokoro-align.ts`
- Test: `lib/adapters/tts/__tests__/kokoro-align.test.ts`

**Interfaces:**
- Consumes: `PhonemeSpan`, `KOKORO_PUNCTUATION` from `kokoro-timings.ts` (1a).
- Produces:
```ts
/** A word of the segment text and when it is spoken. Chars are offsets into that segment text; ms from the start of the untrimmed segment audio. */
export type SegmentWord = { start: number; end: number; startMs: number; endMs: number }
export function alignSegment(text: string, spans: PhonemeSpan[]): SegmentWord[]
```

**Algorithm:**
1. Text tokens: words = maximal runs of chars that are neither whitespace nor in `KOKORO_PUNCTUATION`; a *boundary* = a maximal run of punctuation chars and whitespace containing at least one punctuation char. (That is kokoro-js's own `PUNCTUATION_PATTERN`, so text and phonemes split at the same places.)
2. Phoneme tokens: `'word'` spans; consecutive `'punct'` spans with only whitespace between form one boundary.
3. Split both into clauses at boundaries. Leading/trailing empty clauses are dropped on both sides.
4. If the clause counts match, align clause by clause; otherwise treat the whole segment as one clause (kokoro's own text normalization added or removed punctuation — e.g. `3.5` → `3 point 5`).
5. Within a clause: equal word counts → word i gets phoneme word i's `startMs`/`endMs` exactly. Unequal → spread the clause's time range `[first phoneme word startMs, last phoneme word endMs]` over the text words in proportion to character position: a word covering clause-relative chars `[a, b)` of a clause spanning `L` chars (first word start to last word end) gets `startMs = t0 + (a / L)·(t1 − t0)`, `endMs = t0 + (b / L)·(t1 − t0)`.
6. A clause with text words but no phoneme words (the phonemizer dropped it) inherits a zero-length time at the previous clause's end. Return words in text order.

- [ ] Two tests (two decisions): (a) matching words are timed exactly and punctuation anchors each clause — `"Hello, big world."` against spans `hə'loʊ | , | bˈɪɡ | wˈɜːld | .` returns each word's span times; (b) a clause whose word count differs is interpolated inside that clause only while the neighbouring clause stays exact — `"It cost 1987, then less."` against spans where `1987` became four phoneme words; assert `then` and `less` keep their exact span times and `1987` gets `[start of "nˈaɪn", end of the fourth]`. RED, implement, GREEN, one mutation per test (e.g. ignore boundaries; use equal-count path always), revert, commit `feat: align kokoro phoneme spans with segment words`.

---

### Task 4: The provider returns chunk-level timings in its own audio clock

**Files:**
- Modify: `lib/adapters/tts/kokoro.ts` (`trimSilence` gains a range-returning sibling; `synthesize` tracks offsets), `lib/adapters/tts/types.ts` (optional `timings` on the synthesize result)
- Test: `lib/adapters/tts/__tests__/kokoro.test.ts` (one new test in the existing file)

**Interfaces:**
- Consumes: `phonemeSpans`, `SAMPLES_PER_FRAME` (1a), `alignSegment` (Task 3).
- Produces:
```ts
/** Chars are offsets into the text passed to synthesize(); ms from the start of the returned PCM. */
export type ChunkWordTiming = { start: number; end: number; startMs: number; endMs: number }
// TtsProvider.synthesize resolves { pcm, sampleRate, timings?: ChunkWordTiming[] }
export function trimSilenceRange(samples: Float32Array, sampleRate: number, threshold?: number): { start: number; end: number }
```
`trimSilence` becomes `samples.slice(range.start, range.end)` of `trimSilenceRange` (same behaviour, including returning the input untouched when silent throughout — range `{0, length}`).

**Offsets inside `synthesize`:**
- Track `textStart` for every spoken piece: segments from `planSegments` tile the text, so a running sum of `segment.text.length`; re-split halves tile their parent, so pass `textStart` down through `speak(text, depth, textStart)`.
- Track `outSamples`: the total length of everything already pushed to `parts` (speech and pauses).
- For each generated piece: `spans = phonemeSpans(audio.phonemes, audio.durations, rate)`; valid only if non-null AND `sum(max(1, roundHalfEven(d))) * SAMPLES_PER_FRAME === audio.audio.length` (export the frame-count helper from `kokoro-timings.ts` rather than duplicating the rounding). If valid, `alignSegment(pieceText, spans)`, then each word maps to `{ start: textStart + w.start, end: textStart + w.end, startMs: offMs + w.startMs − trimStartMs, endMs: offMs + w.endMs − trimStartMs }` where `offMs = outSamples / rate * 1000` BEFORE pushing this piece and `trimStartMs = range.start / rate * 1000`. Clamp to `[offMs, offMs + trimmedLengthMs]`.
- If a piece has no usable durations, interpolate its words over its trimmed audio span by character position (same formula as Task 3 step 5, whole piece as one clause). If NO piece had durations (mock providers, the non-timestamped model), return `timings: undefined`.

- [ ] One test with a fake `KokoroLike` whose `generate` returns hand-built audio (leading silence of known length, then non-silent samples), durations and phonemes, for text `"One two.\n\nThree four."` (two segments, a paragraph pause between). Assert `Three`'s `startMs` equals: segment 1's trimmed length + `PARAGRAPH_PAUSE_MS` + (its span start − its trim start). That one assertion fails if any of trim, pause or concatenation is ignored — the drift this PR exists to prevent. Name it `'offsets word times by trimmed silence, pauses and concatenation (the drift bug)'`. RED, implement, GREEN, mutations: drop the `− trimStartMs`, drop the pause from `outSamples` — each fails; revert; commit `feat: time words in the chunk's own audio clock`.

---

### Task 5: Raw offsets, decode delay, storage

**Files:**
- Create: `lib/read-along/word-timing.ts` (shared type + pure helpers; no `db` import so the browser can use it)
- Modify: `lib/synthesis/browser-runner.ts`, `lib/audio/browser-store.ts` (`HeldRendition.timings?`), `app/api/chunks/[id]/rendition/route.ts` (JSON branch parses `timings`), `lib/pipeline/synthesize.ts` (`storeRendition` persists), `lib/db/schema.ts` (`audio_renditions.word_timings jsonb`, nullable), new drizzle migration
- Tests: `lib/synthesis/__tests__/browser-runner.test.ts` (one), `lib/pipeline/__tests__/synthesize.test.ts` (one)

**Interfaces — Produces:**
```ts
export type WordTiming = [charStart: number, charEnd: number, startMs: number]
/** LAME encoder delay (576) + decoder delay (529). Measured in Chrome on stored renditions — see the plan. */
export const MP3_DECODE_DELAY_SAMPLES = 1105
/** Normalized-char timings -> raw-chunk WordTiming[], shifted by the decode delay, merged where several normalized words map to one raw range (keep the earliest start), sorted, integer ms. Null in -> null out. */
export function toStoredTimings(words: ChunkWordTiming[] | undefined, edits: TextEdit[] | null, sampleRate: number): WordTiming[] | null
/** Server-side check: array of [int, int, int], 0 <= charStart < charEnd <= rawLength, 0 <= startMs <= durationMs + 1000, length <= 20000. */
export function validTimings(value: unknown, rawLength: number, durationMs: number): value is WordTiming[]
```
- Runner: `const timings = toStoredTimings(result.timings, prepared.edits, sampleRate)`; POST body `{ durationMs: ms, timings }`; `HeldRendition` gets `timings`. `null` when `edits` is `null`. Also log once per chunk at `debug`: `readalong.timings` with `chunkId`, `words` (count or null), `lastEndMs` (last word's `endMs` + decode delay, rounded) and `durationMs` — the stored triples drop end times, and this is what the real-book check in Task 6 reads.
- Route: parse `timings` from the same JSON body and pass through; `storeRendition(..., opts)` gains `timings?: unknown`; inside, after the chunk is loaded, `validTimings(t, chunk.rawText.length, durationMs) ? t : null`, logging `warn` `rendition.timings.rejected` when a non-null value fails. Upsert writes `wordTimings` on insert AND on conflict (a regenerated voice must not keep the old words' times).
- Schema: `wordTimings: jsonb('word_timings').$type<WordTiming[]>()`. Generate the migration with `npx drizzle-kit generate` (pure add, no rename prompt). Do NOT run `db:migrate` — the controller applies it to both databases.

- [ ] Test A (runner): a fake provider returning `timings` for normalized `"Doctor Smith."` with edits mapping `Doctor`→`Dr.`; assert the POSTed body's `timings` are `[[0,3,s1+46],[4,9,s2+46]]` (46 = round(1105/24000·1000)). Fails if edits or delay are ignored.
- [ ] Test B (DB): storing with valid timings persists them; storing again for the same voice with `timings` absent writes `null` (the regenerate case). Plus: another user's chunk still 404s — covered by existing tests, do not duplicate.
- [ ] RED/GREEN/mutation per test; `npm run typecheck`; commit `feat: store word timings with each rendition`.

---

### Task 6 (controller): migrate, verify on a real book, PR

- [ ] Apply the migration to BOTH databases: `npm run db:migrate`, then the same with `DATABASE_URL` set to the value of `DATABASE_URL_TEST` read from `.env` without echoing it.
- [ ] Full `npm test` and `npm run build:verify` once.
- [ ] In the owner's Chrome, generate a few passages of a real book (Kokoro). Read back from IndexedDB `audiobook-audio/renditions` and from `/api` the stored `timings`. For each: last word's start + its duration (from a debug log, or compute from the provider timings) lands within 100 ms of `durationMs`; spot-check that `rawText.slice(charStart, charEnd)` for a number/abbreviation entry is the raw form (e.g. `Dr.`, `$5`).
- [ ] Push, PR (problem, cause, verification), merge on green, keep the branch.
