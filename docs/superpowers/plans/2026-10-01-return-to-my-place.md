# Return to my place — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A bookmark button in the reader header takes the reader back to where they left off — the narrated line, which is also the saved position — and says so with a short toast when they are already there.

**Scope decision (owner, 2026-10-01):** no saved-passage bookmarks. "Leave bookmark in the conventional sense, doesn't make sense in an app where it has infinite scroll to the end of the book. Instead, have bookmark as a physical button where users can click to continue where they left off." So: no new table, no marks-index entries, no migration.

**Architecture:** "Your place" is the player position (`playerStore.chunkIndex` / `offsetMs`), which is restored from `playback_positions` on load and saved as you listen; the page renders it as the narrated element. `hooks/useFollowScroll.ts` already knows how to bring that element to the reading line (`resume()`, used by the "Back to the narration" pill). The header button lives in a different tree (TopBand children, rendered by the server page), so it asks for a return through `readerStore` (a nonce), and `ReaderWithHighlight` answers by calling its `resume()`. Whether the reader is already there is a pure DOM check exported from `useFollowScroll.ts`, using the same comfortable zone the follow logic uses.

**Spec:** owner brief item 4, as amended above.

## Global Constraints

- Branch `feat/return-to-my-place` off `main`. Never commit to `main`; `.env` never staged.
- No autoplay: the button moves the page, it does not start the audio.
- Toast copy: "You're at your place". Plain `role="status"`, fades out after ~2.4 s like the existing "No audio for this passage yet" note in `components/reader/ReaderWithHighlight.tsx`; reuse that look (and `usePresence`), respecting reduced motion as that note does.
- Button: `lucide-react` `Bookmark` icon, accessible name "Back to where you left off", `data-tip` with the same words; 32×32 round target matching NotesButton/TypeSize at every width (header is tight on a phone — do not add a text label below sm).
- Keep the existing "Back to the narration" pill and margin rail unchanged.
- Commit style: lowercase imperative subject under ~60 chars, why-body, trailer exactly `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Test budget (HARD RULE, verbatim from the owner):
  1. Run a test ONLY right after a code change that alters the app's behaviour. Never re-run a test on code that hasn't changed since it last passed — not to "confirm", not after a revert.
  2. TDD/mutation checks: RED run (new test, before the fix), GREEN run (after the fix), one run with the mutation applied. After reverting the mutation, do NOT re-run — confirm the revert with `git diff` instead.
  3. Comment-, copy-, docs- or type-only edits: `npm run typecheck` at most, no vitest.
  4. The full `npm test` + `npm run build:verify` run ONCE, after the whole set of changes for a branch is done, right before pushing. CI reruns everything on the PR.
  5. Reviewers and re-reviewers never run tests or builds.

---

### Task 1: The header button

**Files:**
- Modify: `hooks/useFollowScroll.ts` (export `narrationAtReadingLine(): boolean` — true when `narratedElement()` exists and its top sits inside `[ZONE_TOP, ZONE_BOTTOM]` of `readingArea()`, the exact test `follow()` uses; refactor `follow` to call it so the rule exists once)
- Modify: `stores/readerStore.ts` (`returnRequest: number` + `requestReturn()` that increments it)
- Modify: `components/reader/ReaderWithHighlight.tsx` (an effect on `returnRequest` changes → `resume()`; skip the initial value)
- Create: `components/reader/ReturnToPlace.tsx` (the button + its toast)
- Modify: `app/books/[id]/page.tsx` (render `<ReturnToPlace />` among the TopBand children, before `ContentsButton`)
- Test: `components/reader/__tests__/ReturnToPlace.test.tsx`

**Behaviour:** click → if `narrationAtReadingLine()` show the toast (and do not scroll); else `requestReturn()`. Disabled (with the same accessible name, and `data-tip` "Nothing to return to yet") only if `narratedElement()` finds nothing — check at click time rather than rendering disabled, to avoid a server/client mismatch: if nothing is found, show the toast "Start reading and your place is kept here" instead.

- [ ] One test for the decision (already there → toast, no return request; elsewhere → return requested, no toast). Mock `narrationAtReadingLine` via `vi.mock('@/hooks/useFollowScroll', …)` returning true then false; assert `useReaderStore.getState().returnRequest` changed only in the second case and the status text appears only in the first. RED, GREEN, mutation (always request return) → fails; revert, `git diff`.
- [ ] Run once: `npx vitest run components/reader hooks stores; echo "exit=$?"`; typecheck once.
- [ ] Commit `feat: a bookmark button that takes you back to your place`.

### Task 2 (controller): verify and PR
- [ ] Full suite (`LIMIT_DISK_FLOOR_BYTES=1`) + `build:verify` once.
- [ ] Chrome: open a book, scroll far away, click the button → the page glides back to the narrated line; click again → "You're at your place"; no audio starts. Check at phone width (resize) that the header still fits.
- [ ] Push, PR, wait 4 min, merge on green (memory rule).
