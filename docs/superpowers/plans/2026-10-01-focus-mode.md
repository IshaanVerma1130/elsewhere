# Focus mode — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One control and one keyboard shortcut hide every piece of chrome on the reading page — header, contents, player bar, rails — leaving only the text, the narration highlight, the reader's highlights and note markers. Esc or a small corner control brings the chrome back; moving the pointer does not.

**Architecture:** A `focus` flag in `stores/readerStore.ts`, mirrored onto `<html data-focus>` by a small client component so plain CSS can act on it. Every chrome element is tagged `data-chrome`; CSS fades those out and makes them `visibility: hidden` (which also removes them from the tab order and the accessibility tree) while `html[data-focus]` is set. Nothing unmounts, so audio keeps playing and the player's state is untouched. Hidden chrome keeps its layout space, so the reading measure never moves.

**Spec:** owner brief item 7 (1 day).

**Revised 2026-10-12 (owner request):** focus mode now also changes the page, not just hides chrome. The studio block and the contents column are taken out of the layout (`display: none` via `data-focus-collapse` and the grid's `[data-contents-scroll]`), the column is centred and widened from 68ch to 76ch, and `main` gets padding that grows with the viewport (`clamp`) on the sides, top and bottom. So the measure DOES move now; `keepPlace` in `FocusMode.tsx` re-anchors the scroll on the narrated line (if in view) or the first block starting below the top 12% of the screen, so the reader's line stays put across the reflow.

## Facts

- Book page: `app/books/[id]/page.tsx` renders `TopBand` (sticky `<header>`), a `SynthesisPanel` block above the text, the contents `<aside data-contents-scroll>`, `#reading-root` with `FrontMatter` + `ReaderWithHighlight`, then `PlayerBar` and `FinishPanel`.
- In `components/reader/ReaderWithHighlight.tsx`: `NarrationRail` (right-margin current line), the "Back to the narration" pill, the "No audio for this passage yet" note, `NarrationCursor` (the bar beside the narrated line — this IS narration highlight: keep it), note markers (`NoteMarkers`, keep), the mark popover (transient, keep).
- Passage bars in the left margin (`ChunkBar` in `components/reader/ReaderPane.tsx`, the "listen from this passage" rails) are rails: hide.
- Keyboard: `hooks/useTransportKeys.ts` owns Space/←/→/J/K on window keydown and skips modifier keys, inputs and focused buttons — follow its guards exactly for the new key.

## Global Constraints

- Branch `feat/focus-mode` off `main`. Never commit to `main`; `.env` never staged.
- Shortcut: `F` (either case, no modifiers), ignored when typing in an input/textarea/select/contenteditable or when a dialog/popover is open. Esc exits — but only if nothing else handled it first (`e.defaultPrevented`) and no `<dialog open>` exists (Esc closes the sheet first).
- Pointer movement never exits.
- Enter control: a header button (lucide `Maximize2`, `aria-label` "Focus mode", `data-tip` "Focus mode (F)"), 32×32 like its neighbours, shown from `sm` up; below `sm` a "Focus mode" row in the header's More menu (TopBand `menu` prop) instead.
- Exit control: fixed top-right corner, small (32×32, `Minimize2`, `aria-label` "Leave focus mode", `data-tip` "Leave focus mode (Esc)"), visible only in focus mode, `text-ink-faint` until hover/focus. On entering focus mode move keyboard focus to it if focus was inside now-hidden chrome, so focus is never lost into an invisible element.
- Transition: opacity only, 200 ms, the app's `--ease-out`; `visibility` switches at the end of the fade-out and at the start of the fade-in. Under `prefers-reduced-motion: reduce` no transition at all.
- Not persisted across reloads (a fresh page shows the chrome).
- Commit style: lowercase imperative subject under ~60 chars, why-body, trailer exactly `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Test budget (HARD RULE, verbatim from the owner):
  1. Run a test ONLY right after a code change that alters the app's behaviour. Never re-run a test on code that hasn't changed since it last passed — not to "confirm", not after a revert.
  2. TDD/mutation checks: RED run (new test, before the fix), GREEN run (after the fix), one run with the mutation applied. After reverting the mutation, do NOT re-run — confirm the revert with `git diff` instead.
  3. Comment-, copy-, docs- or type-only edits: `npm run typecheck` at most, no vitest.
  4. The full `npm test` + `npm run build:verify` run ONCE, after the whole set of changes for a branch is done, right before pushing. CI reruns everything on the PR.
  5. Reviewers and re-reviewers never run tests or builds.

---

### Task 1: Focus mode

**Files:**
- Modify: `stores/readerStore.ts` (`focus: boolean`, `setFocus(on: boolean)`)
- Create: `components/reader/FocusMode.tsx` — exports `FocusModeButton` (header control; also a `row` variant for the More menu, like `HeadGenerate row`) and `FocusModeHost` (mounted once on the book page: mirrors the flag to `document.documentElement.dataset.focus`, owns the keydown listener for F/Esc, renders the exit control, clears the attribute on unmount so leaving the book never leaves the next page chromeless)
- Modify: `app/books/[id]/page.tsx` (mount `FocusModeHost`; add `FocusModeButton` to the TopBand children and its `row` variant to `menu`; add `data-chrome` to the SynthesisPanel wrapper and the contents `<aside>`), `components/chrome/TopBand.tsx` (`data-chrome` on the `<header>`), `components/player/PlayerBar.tsx` and `components/player/FinishPanel.tsx` (`data-chrome` on their outermost elements), `components/reader/ReaderWithHighlight.tsx` (`data-chrome` on NarrationRail's wrapper, the back pill, the unvoiced note), `components/reader/ReaderPane.tsx` (`data-chrome` on `ChunkBar`), `app/globals.css` (the rules)
- Test: `components/reader/__tests__/FocusMode.test.tsx`

CSS:
```css
html[data-focus] [data-chrome] {
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
  transition: opacity 200ms var(--ease-out), visibility 0s linear 200ms;
}
[data-chrome] { transition: opacity 200ms var(--ease-out), visibility 0s; }
@media (prefers-reduced-motion: reduce) {
  html[data-focus] [data-chrome], [data-chrome] { transition: none; }
}
```
(Check `[data-chrome]` does not fight an element's own `transition` utility — if one of the tagged elements already has a Tailwind `transition-*`, wrap it in a plain `<div data-chrome>` instead of tagging it directly.)

- [ ] One test for the decision (F toggles on, not while typing, Esc exits): mount `FocusModeHost`; press `f` → `html` has `data-focus` and the exit control is visible; press `f` inside a `<textarea>` → no change; press Escape → attribute gone. RED, GREEN, mutation (drop the typing guard) → fails; revert, `git diff`.
- [ ] Run once: `npx vitest run components/reader components/chrome components/player hooks; echo "exit=$?"`; typecheck once.
- [ ] Commit `feat: a focus mode that leaves only the text`.

### Task 2 (controller): verify and PR
- [ ] Full suite (`LIMIT_DISK_FLOOR_BYTES=1`) + `build:verify` once.
- [ ] Chrome: press F while listening → header, contents, player bar, Audio Studio block, passage bars, rail all fade out; the text does not move; narration highlight and word underline continue; audio keeps playing; Space still toggles play. Move the mouse → chrome stays hidden. Esc → back. Corner control works by click and keyboard. Narrow width: the More-menu row enters focus mode. Reduced motion: no fade.
- [ ] Push, PR, wait, merge on green.
