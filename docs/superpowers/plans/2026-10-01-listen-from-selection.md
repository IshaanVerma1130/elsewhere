# Listen from here, for any selection — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Selecting text in the reader offers "Listen from here" in the selection popover, which starts playback at the first selected word (exact where the passage has word timings).

**Architecture:** `components/reader/MarkPopover.tsx` already renders a "Listen from here" button when given `onListen`. Today `components/reader/ReaderWithHighlight.tsx` only builds `onListen` for an existing mark (`listenFromMark`, from `target.mark`). A fresh selection's ranges live in `hooks/useMarks.ts` as `pending.current` (`{ chunkId, start, end }[]`, in document order). Expose the first range's start from `useMarks` and build `onListen` for fresh selections from it, through the same `onJumpToChunk` (`useListenFrom`) the mark path uses — which already resolves the character to the exact word with stored timings (PR #125).

**Spec:** owner brief item 5. "Do NOT use double-click: it selects a word in every browser and zooms on iPad. Keep the existing margin rail click."

## Global Constraints

- Branch `feat/listen-from-selection` off `main`. Never commit to `main`; `.env` never staged.
- No double-click or dblclick handler anywhere. The margin rail click (`NarrationRail`) and the passage click are unchanged.
- Offered only when this device can play that passage (`playableChunkIndexes.has(chunk.index)`), exactly like `listenFromMark`.
- After "Listen from here", the popover closes and the selection is cleared (use the existing `dismiss()`; also `window.getSelection()?.removeAllRanges()` if dismiss does not already).
- Commit style: lowercase imperative subject under ~60 chars, why-body, trailer exactly `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Test budget (HARD RULE, verbatim from the owner):
  1. Run a test ONLY right after a code change that alters the app's behaviour. Never re-run a test on code that hasn't changed since it last passed — not to "confirm", not after a revert.
  2. TDD/mutation checks: RED run (new test, before the fix), GREEN run (after the fix), one run with the mutation applied. After reverting the mutation, do NOT re-run — confirm the revert with `git diff` instead.
  3. Comment-, copy-, docs- or type-only edits: `npm run typecheck` at most, no vitest.
  4. The full `npm test` + `npm run build:verify` run ONCE, after the whole set of changes for a branch is done, right before pushing. CI reruns everything on the PR.
  5. Reviewers and re-reviewers never run tests or builds.

---

### Task 1: Offer it for a fresh selection

**Files:**
- Modify: `hooks/useMarks.ts` (return `selectionStart: { chunkId: string; start: number } | null` — the first pending range while a fresh selection's popover is open; null otherwise), `components/reader/ReaderWithHighlight.tsx` (build `listenFrom` for either a mark or a fresh selection; pass as `onListen`)
- Test: extend the existing ReaderWithHighlight or useMarks test file that covers the mark popover (find it under `components/reader/__tests__/` or `hooks/__tests__/`); one test

**Behaviour:** `onListen` = mark present → `mark.chunkId/mark.start` (as today); else `selectionStart` → its `chunkId/start`; either way only if the chunk is playable; on click `dismiss()`, clear the selection, then `onJumpToChunk(chunk.index, start)`.

- [ ] One test: a fresh selection inside a playable passage offers "Listen from here", and clicking it calls the listen path with that chunk's index and the selection's start offset (spy on the store's `setPosition`/`play` or mock `useListenFrom` the way the file already mocks things). RED, GREEN, mutation (drop the fresh-selection branch) → fails; revert, `git diff`.
- [ ] Run once: `npx vitest run components/reader hooks; echo "exit=$?"`; typecheck once.
- [ ] Commit `feat: listen from any selected words`.

### Task 2 (controller): verify and PR
- [ ] Full suite (`LIMIT_DISK_FLOOR_BYTES=1`) + `build:verify` once.
- [ ] Chrome: select a few words mid-paragraph in a voiced passage → popover shows "Listen from here" → click → playback starts on the first selected word (word underline confirms), popover and selection gone. In an unvoiced passage the button is absent. Rail click still seeks.
- [ ] Push, PR, 4-minute wait, merge on green.
