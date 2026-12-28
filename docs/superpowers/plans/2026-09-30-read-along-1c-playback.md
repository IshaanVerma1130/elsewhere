# Read-along 1c: drive the highlight from real word timings — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Where a rendition has stored word timings, the sentence halo and a new spoken-word underline follow the real audio, and seeking to a clicked word lands on that word; older renditions keep today's estimate, and the product copy says exactly that.

**Architecture:** The manifest already reads `audio_renditions`; it now also returns `word_timings`, which the timeline carries per slot. Pure functions in `lib/player/highlight.ts` answer "which word / which sentence at this time" (binary search over timings, estimate as fallback) and "what time for this character". A `requestAnimationFrame` loop reads the playing `<audio>` element's `currentTime` directly (via a tiny clock registry the player hook fills) and paints the current word with the CSS Custom Highlight API — no React re-render per word. A new reading setting turns the underline off.

**Tech Stack:** React 19 / Next, zustand, CSS Custom Highlight API (`CSS.highlights`, `::highlight()`), drizzle, vitest + jsdom.

**Spec:** the owner's chat brief, item 1, PR 1c. Builds on #123 (durations) and #124 (`audio_renditions.word_timings` = `[charStart, charEnd, startMs][]`, raw-chunk chars, MP3 playback clock, sorted, non-overlapping).

## Facts

- Stored `startMs` is already in the element's playback clock (MP3 decode delay included), so `audio.currentTime * 1000` compares against it directly. Measured on a real book: stored word starts land 7–83 ms (mean ~40 ms) AFTER the audible onset — the vocoder begins a phoneme slightly before its frames.
- `timeupdate` fires ~4×/s (too coarse for words). `ReaderWithHighlight` deliberately selects `activeSentence` from the store so the book (≈10,000 spans) re-renders only when the sentence changes — keep that property.
- Reader DOM: each rendered piece of a chunk is an element with `data-chunk-id` and `data-chunk-offset` (the piece's start offset inside the chunk's raw text), rendered from `components/reader/ReaderPane.tsx` (~line 408). Inside, text is split into run spans (marks, sentence halo, emphasis).
- Reading settings are stored per field in `user_settings` columns (`reading_size`, `reading_face`, `reading_leading`) via `lib/reading-settings.ts` + `lib/reading-settings-db.ts` + `app/api/settings/reading/route.ts`, edited in `components/reader/TypeSize.tsx`.
- Copy that is false today: `PRODUCT.md` ~line 32 ("driven by real measured audio durations per sentence, not an estimate") and `components/landing/LandingPitch.tsx` line 17 ("timed from the real audio rather than an estimate").

## Global Constraints

- Branch `feat/read-along-playback` off `main` (after #124). Never commit to `main`. `.env` never staged or printed.
- The new setting's migration applies to BOTH `DATABASE_URL` and `DATABASE_URL_TEST` (the controller applies it; implementers only generate it).
- Every query stays userId-scoped; `route.ts` exports only handlers.
- The underline never relies on colour alone: it is an underline (shape) drawn in the reading accent `var(--reading)`.
- The loop runs only while audio is playing AND `document.visibilityState === 'visible'` AND the setting is on AND the current slot has timings; it cancels its frame otherwise.
- Browsers without `CSS.highlights` get no word underline and everything else unchanged.
- Respect `prefers-reduced-motion`: the underline appears/moves without transitions (it has none — keep it that way).
- Commit style: lowercase imperative subject under ~60 chars, why-body wrapped at 72, trailer exactly `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Test budget (HARD RULE, verbatim from the owner):
  1. Run a test ONLY right after a code change that alters the app's behaviour. Never re-run a test on code that hasn't changed since it last passed — not to "confirm", not after a revert.
  2. TDD/mutation checks: RED run (new test, before the fix), GREEN run (after the fix), one run with the mutation applied. After reverting the mutation, do NOT re-run — confirm the revert with `git diff` instead.
  3. Comment-, copy-, docs- or type-only edits: `npm run typecheck` at most, no vitest.
  4. The full `npm test` + `npm run build:verify` run ONCE, after the whole set of changes for a branch is done, right before pushing. CI reruns everything on the PR.
  5. Reviewers and re-reviewers never run tests or builds.
- Local DB-backed test runs need `LIMIT_DISK_FLOOR_BYTES=1` (this Mac has 3.5 GB free, below the 10 GB floor).
- Implementers never push, open PRs or merge.

---

### Task 1: Timings reach the timeline; highlight and seek use them

**Files:**
- Modify: `lib/player/manifest.ts` (`ManifestEntry.wordTimings`), `lib/player/timeline.ts` (`TimelineSlot.wordTimings`), `lib/player/highlight.ts`, `components/reader/ReaderWithHighlight.tsx` (pass timings to the selector), `hooks/useListenFrom.ts` (pass timings)
- Test: `lib/player/__tests__/highlight.test.ts` (create if absent; else extend)

**Interfaces — Produces:**
```ts
// manifest.ts — optional so hand-built fixtures elsewhere keep compiling; bookManifest always sets it.
wordTimings?: WordTiming[] | null
// timeline.ts
wordTimings: WordTiming[] | null   // from entry.wordTimings ?? null
// highlight.ts
/** Index of the word being spoken at `ms` (last word with startMs <= ms), or -1 before the first. Binary search. */
export function wordIndexAt(timings: WordTiming[], ms: number): number
/** Existing signature plus optional timings; with non-empty timings the answer comes from them. */
export function activeSentenceIndex(offsets: SentenceOffset[], elapsedMs: number, durationMs: number, timings?: WordTiming[] | null): number
export function elapsedMsForChar(offsets: SentenceOffset[], targetChar: number, durationMs: number, timings?: WordTiming[] | null): number
/** How far before a word's stored start a seek lands, so its onset is not clipped (measured onset lead ~40 ms). */
export const SEEK_LEAD_MS = 60
```
(`WordTiming` from `lib/read-along/word-timing.ts`.)

**Behaviour with timings:**
- `activeSentenceIndex`: `i = wordIndexAt(timings, elapsedMs)`; if `i < 0` return 0 when `offsets` non-empty (matches today's "show the first sentence" behaviour); else the index of the sentence whose `[start, end)` contains `timings[i][0]` (the last sentence whose `start <= charStart` if none contains it exactly). No sentence offsets → -1 as today.
- `elapsedMsForChar`: the word whose `[charStart, charEnd)` contains `targetChar`, else the first word with `charStart >= targetChar`, else the last word; return `max(0, startMs - SEEK_LEAD_MS)`.
- Empty or null timings → exactly today's estimate code path (unchanged).

- [ ] **Tests (two, as the owner specified):**
  - `'follows the stored word timings, not the estimate, when a rendition has them'`: a chunk of two sentences where the first is short in characters but long in time (e.g. sentence 0 = chars 0–10 spoken 0–6000 ms; sentence 1 = chars 11–100 spoken 6000–8000 ms, durationMs 8000). At 5000 ms the estimate says sentence 1 (5000/8000 of the span is past char 10); timings say sentence 0. Assert 0. Also assert `elapsedMsForChar(offsets, 50, 8000, timings)` equals the stored start of the word containing char 50 minus 60 (clamped). Fails if timings are ignored.
  - `'the drift bug: the estimated highlight fell behind the voice in a long passage'`: a comment saying what went wrong (character-proportional time assumed a constant speaking rate; pauses and slow numbers made the highlight lag or lead by a sentence or more across a 60-second chunk). Build a 5-sentence chunk with realistic uneven timings (a 600 ms paragraph pause after sentence 2, a number-heavy sentence 3 spoken slowly); for each sentence assert that a time 100 ms after its first word starts maps to that sentence — and in the comment note at which of those times the estimate would have chosen a different sentence (assert that too, via the no-timings call, so the test documents the drift it prevents).
- [ ] RED, implement, GREEN, mutation (ignore the timings argument) → both fail, revert, `git diff` confirms; `npm run typecheck`; commit `feat: follow stored word timings in the highlight and seek`.

---

### Task 2: Paint the spoken word; a setting to turn it off

**Files:**
- Create: `lib/player/clock.ts`, `lib/reader/chunk-range.ts`, `hooks/useWordHighlight.ts`
- Modify: `hooks/useAudiobookPlayer.ts` (register the clock), `components/reader/ReaderWithHighlight.tsx` (mount the hook), `app/globals.css` (`::highlight(narration-word)`), `lib/reading-settings.ts` + `lib/reading-settings-db.ts` + `lib/db/schema.ts` (`reading_word_highlight boolean not null default true`) + new drizzle migration, `app/api/settings/reading/route.ts` (only if it needs changes to pass the new field through), `components/reader/TypeSize.tsx` (a toggle), `stores/readerStore.ts` (`wordHighlight` + setter, initialised from the page's settings)
- Test: `lib/reader/__tests__/chunk-range.test.ts`

**Interfaces — Produces:**
```ts
// lib/player/clock.ts — the one place the playing element's time can be read without React.
export function setNarrationClock(read: (() => number | null) | null): void
/** Current playback position in ms of the active element, or null when nothing is registered. */
export function narrationNowMs(): number | null

// lib/reader/chunk-range.ts
/** A DOM Range covering raw chunk chars [start, end) of `chunkId`, found through the piece elements' data-chunk-offset, or null if the characters are not rendered. */
export function chunkRange(root: ParentNode, chunkId: string, start: number, end: number): Range | null

// hooks/useWordHighlight.ts
export function useWordHighlight(opts: { chunkId: string | null; timings: WordTiming[] | null; playing: boolean; enabled: boolean }): void

// lib/reading-settings.ts
ReadingSettings.wordHighlight: boolean   // DEFAULT_READING.wordHighlight = true; parse accepts a boolean, defaults to true when absent (old clients)
```

**Design:**
- `useAudiobookPlayer` calls `setNarrationClock(() => activeElement ? activeElement.currentTime * 1000 : null)` on mount (reading whichever element is currently `currentRef`) and `setNarrationClock(null)` on unmount.
- `chunkRange`: select `[data-chunk-id="<id>"]` pieces; the piece with `offset <= start < offset + textContent.length` hosts the start; walk its text nodes with a `TreeWalker(SHOW_TEXT)` accumulating lengths to the exact node/offset; same for `end` (which may fall in a later piece — then end the range at the end of the start piece; words never cross pieces in practice, but must not throw). Return null if not found. **Verify first** that each piece's `textContent` equals `rawText.slice(offset, offset + length)` — no injected glyphs (figure-ref markers, note markers). If anything is injected, skip elements marked `aria-hidden` or with a `data-no-text` attribute and document what you found.
- `useWordHighlight`: if `!('highlights' in CSS)` do nothing. While `playing && enabled && timings?.length && chunkId && document.visibilityState === 'visible'`, run a rAF loop: `ms = narrationNowMs()`; `i = wordIndexAt(timings, ms)`; when `i` changes, `CSS.highlights.set('narration-word', new Highlight(range))` (or delete when `i < 0` / no range). Listen to `visibilitychange` to stop/start. On pause, cancel the loop but keep the last word painted. On disable, chunk change or unmount, `CSS.highlights.delete('narration-word')`.
- CSS (globals.css, beside the other reader rules):
  ```css
  ::highlight(narration-word) {
    text-decoration-line: underline;
    text-decoration-color: var(--reading);
    text-decoration-thickness: 2px;
    text-underline-offset: 0.22em;
  }
  ```
- Setting: a labelled switch in `TypeSize.tsx` ("Underline the spoken word"), saved through the existing reading-settings route with the other three fields, mirrored into `readerStore.wordHighlight` so the hook reacts without a reload. The page passes the loaded settings' `wordHighlight` into the store on mount (follow how `initial` reaches `TypeSize`).
- Migration: `npx drizzle-kit generate` → pure `ADD COLUMN "reading_word_highlight" boolean DEFAULT true NOT NULL`. If it prompts for a rename, stop and report. Do not run it; report NEEDS_CONTEXT when a DB-backed test needs the column, and the controller applies it to both databases.

- [ ] **Test (one decision):** `chunkRange` maps chunk characters across pieces and nested run spans — build (jsdom) two pieces of one chunk, the second at `data-chunk-offset="40"`, with the text split across three nested spans; assert `chunkRange(root, id, 45, 52)!.toString()` equals `rawText.slice(45, 52)`, and that a range for chars not rendered returns null. RED, implement, GREEN, mutation (ignore `data-chunk-offset`) → fails, revert.
- [ ] Existing reading-settings tests (`lib/__tests__/reading-settings.test.ts`) must pass with the new field; extend a fixture there only if the parse contract requires it (absent → true).
- [ ] `npm run typecheck`; commit `feat: underline the spoken word, with a setting to turn it off`.

---

### Task 3: Say what the code now does

**Files:** `PRODUCT.md` (~lines 32–34 and any other claim about highlight timing), `components/landing/LandingPitch.tsx` (line 17 and any other such claim; grep for "estimate", "real audio", "drift", "in step").

Copy must be true and include the fallback. Suggested substance (match each file's voice and length; the landing line is one short sentence pair):
- PRODUCT.md: the highlight follows the narration using the per-word durations the voice model itself produces, mapped back onto the book's text; the spoken word is underlined and the sentence is lit; audio generated before this change, or text rewritten by an AI normalizer, falls back to an estimate that spreads each passage's measured length across its characters until that passage is regenerated.
- Landing: "The highlight follows the narration word by word, timed from the voice's own output rather than an estimate, so it stays in step over a nine-hour book." — nothing about older audio on the landing page is needed if the landing only describes new books, BUT do not claim more than that.

- [ ] Typecheck only (copy). Commit `docs: describe the read-along as it now works`.

---

### Task 4 (controller): migrate, verify, PR

- [ ] Apply Task 2's migration to both databases.
- [ ] Full `npm test` (with `LIMIT_DISK_FLOOR_BYTES=1`) and `npm run build:verify` once.
- [ ] In the owner's Chrome, on the passages generated with timings in 1b ("A Complete Guide To Volume Price Analysis"): play; the sentence halo and word underline follow the voice; the loop stops when paused (no highlight updates) and when the tab is hidden; clicking a word seeks to it; turning the setting off removes the underline immediately and survives a reload; an old passage without timings still highlights by estimate with no underline. Check in dark mode too (underline contrast).
- [ ] Push, PR, merge on green, confirm deploy.
