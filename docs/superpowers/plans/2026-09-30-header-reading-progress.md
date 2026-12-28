# Header line shows reading position — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The thin line in the chapter band (beside e.g. "22. MOVING AVERAGES") shows where the reader is in the whole book, not what audio has been generated, and disappears when the book has no audio.

**Architecture:** `components/chrome/HeadChunkRow.tsx` today draws one mark per chunk coloured by generation state (`timeMarks`), which reads as reading progress. Replace its body with a single filled track whose fill is the player's global position over the timeline's total: `(slot.startMs + offsetMs) / timeline.totalMs`, from the same `useLocalTimeline` the scrubber uses. Generation progress already lives in the contents list (`components/reader/ChapterNav.tsx` rings with "Voiced / Partly voiced / Not voiced"), so nothing else needs to carry it.

**Spec:** the owner's brief, item 2 (0.5 day).

## Global Constraints

- Branch `feat/header-reading-position` off `main` (after #125). Never commit to `main`; `.env` never staged.
- The line must not re-render the book: it may subscribe to `offsetMs` itself (it is a tiny leaf), but nothing above it may.
- Decorative (`aria-hidden`): the scrubber below carries the position accessibly — keep that comment true.
- Respect `prefers-reduced-motion` for any width transition (`motion-reduce:transition-none`).
- Hidden entirely (render nothing) when no slot is `generated`.
- Commit style: lowercase imperative subject under ~60 chars, why-body, trailer exactly `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Test budget (HARD RULE, verbatim from the owner):
  1. Run a test ONLY right after a code change that alters the app's behaviour. Never re-run a test on code that hasn't changed since it last passed — not to "confirm", not after a revert.
  2. TDD/mutation checks: RED run (new test, before the fix), GREEN run (after the fix), one run with the mutation applied. After reverting the mutation, do NOT re-run — confirm the revert with `git diff` instead.
  3. Comment-, copy-, docs- or type-only edits: `npm run typecheck` at most, no vitest.
  4. The full `npm test` + `npm run build:verify` run ONCE, after the whole set of changes for a branch is done, right before pushing. CI reruns everything on the PR.
  5. Reviewers and re-reviewers never run tests or builds.

---

### Task 1: The band's line follows the reader

**Files:**
- Modify: `components/chrome/HeadChunkRow.tsx` (rename the component to `HeadReadingPosition` and the file to match; update its one import in `app/books/[id]/page.tsx`), `lib/player/timeline.ts` (add the pure helper), comments in `app/books/[id]/page.tsx` (~line 180) and `components/chrome/HeadGenerate.tsx` (~line 14) that say the head reports what audio exists
- Test: `lib/player/__tests__/timeline.test.ts` (extend) — or the existing HeadChunkRow test if one exists (check `components/chrome/__tests__`); delete tests that asserted the old generation marks

**Interfaces — Produces:**
```ts
// lib/player/timeline.ts
/** Where the listener is in the whole book, 0..1, or null when nothing in it has audio. */
export function bookPosition(timeline: Timeline, chunkIndex: number, offsetMs: number): number | null
```
- null when `!timeline.slots.some((s) => s.generated)` or `timeline.totalMs <= 0`.
- Else `(slot.startMs + clamp(offsetMs, 0, slot.durationMs)) / timeline.totalMs` for the slot with that `chunkIndex`; 0 if the chunk is not on the timeline. Clamp the result to [0, 1].

**Component:** `HeadReadingPosition({ fallback })` — same props as before; `entries = useBookEntriesValue(fallback)`, `timeline = useLocalTimeline(entries)`, `chunkIndex` and `offsetMs` from `usePlayerStore`; `p = bookPosition(...)`; render `null` when `p === null`; else an `aria-hidden` track `h-[3px] w-full rounded-full bg-on-series/30` containing a fill `h-full bg-on-series` whose `width` (or `transform: scaleX(p)` with `origin-left`, preferred — no layout per update) is `p`, with `transition-transform duration-300 ease-[var(--ease-out)] motion-reduce:transition-none`. Vertically centred in the band's row as the old row was (`flex items-center` or equivalent) — keep the band's height unchanged.

- [ ] One test for the decision (pure helper): a timeline with a generated and an ungenerated slot → position at chunk 1, offset 500 equals `(slot1.startMs + 500) / totalMs`; a timeline with no generated slot → null. RED, implement, GREEN, mutation (drop the no-audio null) → fails, revert, `git diff`.
- [ ] `npx vitest run lib/player components/chrome; echo "exit=$?"` once; `npm run typecheck` once.
- [ ] Commit `feat: the head line shows where you are in the book`.

### Task 2 (controller): verify and PR
- [ ] Full suite (with `LIMIT_DISK_FLOOR_BYTES=1`) + `build:verify` once.
- [ ] Chrome: on a book with audio the line fills to the current position and advances while playing; on a book with no audio the band shows only the chapter; the contents list still shows voiced rings. Screenshot.
- [ ] Push, PR, merge on green.
