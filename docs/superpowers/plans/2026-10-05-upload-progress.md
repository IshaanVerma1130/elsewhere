# Upload progress — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** While a book is added, the drop zone shows a radial progress ring for the bytes going up, and names each stage in words: Reading, Finding chapters, Sending the text, Images, Ready. A failure is shown as the word "Failed" (plus the reason), never by colour alone.

**Architecture:** This app parses the EPUB in the browser (`lib/epub/parse.ts`, called from `lib/upload/client.ts` `uploadBook`), then posts chapter batches (`/api/books/[id]/chapters`, ≤1 MB JSON each), then images one by one (`/api/books/[id]/images`, raw bytes), then `/finalize`. So the "server stages" of the brief map onto `uploadBook`'s own steps, which it reports through `onStage`. After parsing, the total bytes to send are known exactly (UTF-8 length of each batch's JSON body + each image's byteLength), so the ring is real byte progress, advanced after each request completes. Per-request granularity is deliberate: batches are ≤1 MB, and swapping `fetch` for XHR upload events would change the error paths that the duplicate/limit handling depends on.

**Spec:** owner brief item 9 (1 day): "a radial progress for the byte upload, then named server stages (reading, recovering chapters, images, ready); failure shown as a word."

## Facts

- `UploadStage` (`lib/upload/client.ts`) is `{ phase: 'parsing' | 'uploading' | 'done', done, total }`; only `components/library/UploadDropzone.tsx` consumes it (plus its tests in `components/library/__tests__/UploadDropzone.test.tsx` and `lib/upload/__tests__/client.test.ts`).
- The dropzone today shows a `Loader2` spinner, a label ("Reading the book… / Adding it to your library…", with " (book n of m)" for a multi-file selection) and a 3px bar along its foot. Failures land in `notices` (kind `error`, a crimson 3px rule + the message).
- `parseEpub(buffer, onProgress(done, total))` reports per spine item.
- Radial precedent: `components/reader/ChapterNav.tsx` `AudioMark` (shape + word, never colour alone).
- Colours: work in progress is `--series-cut` (`text-cut`/`bg-cut`), complete is `--series-ready`, failed is `--series-failed` (`text-failed`); track is `--ground-sunk`. See DESIGN.md "Colour codes state and is never the sole carrier of it".
- Motion tokens: `var(--ease-out)`, `--dur-state`; reduced motion must not animate the ring (no stroke transition, no spin).

## Global Constraints

- Branch `feat/upload-progress` off `main`. Never commit to `main`; `.env` never staged.
- No server or schema changes. No new dependency.
- Stage words, exactly: `Reading` (file read + hash), `Finding chapters` (parse), `Sending the text` (chapter batches), `Images` (cover + images; skipped from view when the book has none), `Ready` (after finalize). Failure: `Failed`. Keep the " (book n of m)" suffix for multi-file selections.
- The ring: an SVG circle track (`--ground-sunk`) + arc (`--series-cut`, `--series-ready` at Ready, `--series-failed` on failure), ~40px, `stroke-linecap: round` not required. It shows byte progress `sent / total` during Sending the text and Images; during Reading/Finding chapters it shows the parse fraction (done/total) so it is never a fake spinner. One `role="progressbar"` with `aria-valuemin=0 aria-valuemax=100 aria-valuenow` and `aria-valuetext` = the stage word + percent (e.g. "Sending the text, 42%"); the stage word is also visible text.
- Ready is shown for ~1.2 s after the last book of a selection, then the zone returns to idle. Failed stays until the next drop/choose (the notice below carries the reason, as today).
- Duplicate (409) is not a failure: it keeps today's "Already on your shelf" notice and the ring does not turn crimson.
- Reduced motion (`prefers-reduced-motion: reduce`): the arc jumps, no transition. Otherwise `stroke-dashoffset` transitions over 300ms `var(--ease-out)`.
- Commit style: lowercase imperative subject under ~60 chars, why-body wrapped at 72, trailer exactly `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Test budget (HARD RULE, verbatim from the owner):
  1. Run a test ONLY right after a code change that alters the app's behaviour. Never re-run a test on code that hasn't changed since it last passed — not to "confirm", not after a revert.
  2. TDD/mutation checks: RED run (new test, before the fix), GREEN run (after the fix), one run with the mutation applied. After reverting the mutation, do NOT re-run — confirm the revert with `git diff` instead.
  3. Comment-, copy-, docs- or type-only edits: `npm run typecheck` at most, no vitest.
  4. The full `npm test` + `npm run build:verify` run ONCE, after the whole set of changes for a branch is done, right before pushing. CI reruns everything on the PR.
  5. Reviewers and re-reviewers never run tests or builds.
- Never pipe a command whose exit status matters; use `; echo "exit=$?"`.

---

### Task 1: Stages and byte counts from `uploadBook`

**Files:** `lib/upload/client.ts`, `lib/upload/__tests__/client.test.ts`

**Interface:**
```ts
export type UploadPhase = 'reading' | 'chapters' | 'text' | 'images' | 'ready'
export type UploadStage = { phase: UploadPhase; fraction: number } // 0..1, what the ring shows
```
- `reading`: fraction 0, emitted before `file.arrayBuffer()`.
- `chapters`: parse `done/total`.
- After parse: `total = Σ batch body bytes + Σ image bytes (cover included)`; `sent` starts at 0. `text`: emitted before the first batch and after each batch with `sent/total`. `images`: same for images (emit only if there is at least one image). `ready`: fraction 1, after finalize.
- Body bytes are measured on the exact string sent (`JSON.stringify({ chapters: batch })`) — make `postJson` accept a pre-serialised body or measure inside, without serialising twice per request if avoidable.

- [ ] One test (decision: the ring is byte-weighted and monotonic across text then images): mock fetch to answer the create/chapters/images/finalize calls; feed `uploadBook` a parsed book stub (mock `@/lib/epub/parse` the way the file already mocks things) with two text batches of very different sizes and one image; assert the recorded stages are phases in order `reading, chapters…, text…, images…, ready`, fractions non-decreasing, ending at 1, and that after the small batch the fraction reflects bytes (not 1/2 of requests). RED, GREEN, mutation (advance by request count instead of bytes) → fails; revert, `git diff`.
- [ ] Update the existing dropzone test's mocks for the new stage shape only as far as needed to compile/pass (no new assertions there in this task).
- [ ] Run once: `LIMIT_DISK_FLOOR_BYTES=1 npx vitest run lib/upload components/library; echo "exit=$?"`; typecheck once.
- [ ] Commit `feat: report upload stages and bytes sent`.

### Task 2: The ring and the words

**Files:** create `components/library/UploadRing.tsx`; modify `components/library/UploadDropzone.tsx`; `components/library/__tests__/UploadDropzone.test.tsx`

- `UploadRing({ fraction, tone: 'work' | 'ready' | 'failed', label })` — the SVG and the progressbar semantics above.
- Dropzone: while busy, the ring replaces the spinner and the bottom bar; the label is the stage word (+ " (book n of m)"). On the last book's `ready`, show Ready (ready tone) for ~1.2 s then idle. If a book fails (non-duplicate) and it was the last in the selection, the zone shows the ring in failed tone with the word `Failed` until the next drop/choose; earlier books' failures stay as notices (as today) and the queue carries on.
- Remove the now-unused `Loader2` import and the foot bar.

- [ ] One test (decision: failure is said in words, not only colour): drop one file whose `uploadBook` rejects with a plain Error; assert the zone shows the visible text "Failed" and the progressbar's `aria-valuetext` starts with "Failed", and the reason appears in the notice. And for a duplicate rejection, "Failed" does not appear. RED, GREEN, mutation (show the ring's failed tone but keep the last stage word) → fails; revert, `git diff`.
- [ ] Run once: `LIMIT_DISK_FLOOR_BYTES=1 npx vitest run components/library; echo "exit=$?"`; typecheck once.
- [ ] Commit `feat: a radial upload ring with the stage in words`.

### Task 3 (controller): verify and PR
- [ ] Full suite (`LIMIT_DISK_FLOOR_BYTES=1`) + `build:verify` once.
- [ ] Chrome: upload a real EPUB → see Reading, Finding chapters, Sending the text, Images, Ready, ring filling; a non-EPUB / broken file → Failed + reason; a duplicate → "Already on your shelf", no Failed. Delete the test upload afterwards.
- [ ] Push, PR, wait for CI, merge on green.
