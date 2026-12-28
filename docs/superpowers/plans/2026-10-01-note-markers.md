# Note markers in the margin — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A mark that carries a note is visibly annotated where it sits: a small marker in the right margin beside its line on wide screens (preview on hover/focus, full note on click), and a small glyph at the end of the mark on narrow screens that opens the note in the existing Sheet. Keyboard reachable, with an accessible name that includes the note.

**Architecture:** One inline anchor per noted mark, rendered inside the passage right after the mark's last character — a `<button data-note-anchor data-mark-id>` containing only an icon (NO text nodes: the word underline, click-to-word and selection code in `lib/reader/chunk-range.ts` and `lib/reader/selection.ts` count text nodes and assume a piece's `textContent` is an exact slice of the chunk's raw text). On narrow screens that anchor IS the control. On wide screens `ReaderWithHighlight` marks the reader root `data-notes-in-margin`, CSS hides the inline anchors (`display:none`, so they leave the tab order), and a `NoteMarkers` layer measures each anchor's line and draws the margin markers, absolutely positioned inside the reader root so they scroll with the text.

**Spec:** owner brief item 6 (1–2 days).

## Facts

- Marks (`ReaderMark` in `components/reader/ReaderPane.tsx`) carry `note?: string | null`; they are rendered as runs by `PieceText` (`markRuns`), keyed per mark as `mark:<style>:<colour>:<id>:<fresh>`.
- A click anywhere in a voiced piece seeks (`jump.onJump` in the piece's onClick) unless `isPlainClick` rejects it; a click on a `[data-mark]` run opens the mark popover (`useMarks`).
- Margin room: `lib/reader/rail-placement.ts` `railPlacement()` returns null below 640px viewport or when the margin is narrower than 168px; `hooks/useRailPlacement.ts` measures it for the reader root. The NarrationRail uses that margin only while the narrated line is off screen, at a fixed top (128px) — markers live beside their own lines, scrolling with the text.
- `components/chrome/Sheet.tsx` is the existing sheet (`open`, `onClose`, `title`, `children`).

## Global Constraints

- Branch `feat/note-markers` off `main`. Never commit to `main`; `.env` never staged.
- Anchors contain no text nodes — icon only (lucide `StickyNote`, `aria-hidden`), label via `aria-label`. `chunkRange`/`chunkOffsetAt`/`rangesFromSelection` behaviour must be unchanged; their existing tests must still pass untouched.
- Accessible name: `` `Note: ${preview}` `` where preview is the note collapsed to one line and cut at 120 chars with an ellipsis.
- A click on a marker or anchor never seeks and never opens the mark popover (`stopPropagation`; make `isPlainClick` or the mark handler ignore `[data-note-anchor]`/`[data-note-marker]` if propagation alone is not enough).
- Exactly one focusable control per note at any width.
- Motion: preview/panel fade with the app's existing presence/`m-fade` classes; nothing moves under `prefers-reduced-motion` beyond opacity.
- Marker look: 20×20 hit area minimum 24×24 (WCAG 2.5.8), the sticky-note glyph in `text-ink-faint`, `hover:text-ink`; the mark's colour is NOT the only signal (the glyph is).
- Commit style: lowercase imperative subject under ~60 chars, why-body, trailer exactly `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Test budget (HARD RULE, verbatim from the owner):
  1. Run a test ONLY right after a code change that alters the app's behaviour. Never re-run a test on code that hasn't changed since it last passed — not to "confirm", not after a revert.
  2. TDD/mutation checks: RED run (new test, before the fix), GREEN run (after the fix), one run with the mutation applied. After reverting the mutation, do NOT re-run — confirm the revert with `git diff` instead.
  3. Comment-, copy-, docs- or type-only edits: `npm run typecheck` at most, no vitest.
  4. The full `npm test` + `npm run build:verify` run ONCE, after the whole set of changes for a branch is done, right before pushing. CI reruns everything on the PR.
  5. Reviewers and re-reviewers never run tests or builds.

---

### Task 1: Inline anchors, and the Sheet on narrow screens

**Files:**
- Create: `components/reader/NoteAnchor.tsx`, `lib/reader/note-preview.ts` (`notePreview(note: string, max = 120): string`)
- Modify: `components/reader/ReaderPane.tsx` (`PieceText`: after the run in which a noted mark ENDS, render `<NoteAnchor markId note />` — once per mark, only in the piece where the mark ends), `components/reader/ReaderWithHighlight.tsx` (owns `openNote: { markId } | null` state and renders the `Sheet` titled "Note" with the full note text — whitespace preserved, `whitespace-pre-wrap` — and the marked words above it in quotes, sliced from the chunk's rawText; pass an `onOpenNote` down through ReaderPane to the anchors)
- Test: `components/reader/__tests__/NoteAnchor.test.tsx` (or extend the ReaderPane/ReaderWithHighlight test that renders marks)

**Anchor:** `<button type="button" data-note-anchor data-mark-id={id} aria-label={`Note: ${notePreview(note)}`} className="…inline-grid align-baseline…">` with the icon; `onClick`: `stopPropagation()`, `onOpenNote(id)`.

- [ ] One test (decision: a noted mark gets exactly one anchor at its end and it opens the full note; the piece's text is unchanged): render a piece with one mark with a note and one without; assert one anchor, its accessible name starts with "Note: ", the piece's `textContent` equals the raw slice (no glyph text), and clicking it shows the full note in a dialog. RED, GREEN, mutation (render the anchor for every mark) → fails; revert.
- [ ] Run once: `npx vitest run components/reader lib/reader; echo "exit=$?"` (chunk-range/selection tests included); typecheck once.
- [ ] Commit `feat: a note glyph at the end of a noted mark`.

### Task 2: Margin markers on wide screens

**Files:**
- Create: `components/reader/NoteMarkers.tsx`, `lib/reader/marker-layout.ts` (pure)
- Modify: `components/reader/ReaderWithHighlight.tsx` (when `railPlacement !== null`: set `data-notes-in-margin` on the reader root and render `<NoteMarkers root={readerRef} marks={notedMarks} onOpenNote … />`), `app/globals.css` (`[data-notes-in-margin] [data-note-anchor] { display: none }`)

**Interfaces:**
```ts
// lib/reader/marker-layout.ts
/** Given each anchor's line top (px, relative to the reader root) in document order, returns a top per marker such that markers never overlap: a marker closer than `size + gap` to the previous one is pushed down. */
export function layoutMarkers(tops: number[], size: number, gap: number): number[]
```

**NoteMarkers:** measures every `[data-note-anchor]` inside the root — even though hidden, measure the anchor's position by temporarily reading the preceding text's rect: use a `Range` spanning the last character before the anchor (`range.getClientRects()` last rect) to get the line box; top relative to the root's `getBoundingClientRect().top`. Left = the article's right edge relative to the root + 12px. Re-measure on marks change, `ResizeObserver` on the article (catches type-size and width changes), and fonts loading (`document.fonts.ready`). Each marker is a `<button data-note-marker aria-label="Note: …">` with the glyph; hover or focus shows a preview card (the note preview, max ~3 lines, beside the marker in the margin, `role="tooltip"` linked by `aria-describedby`); click opens the same full-note view as Task 1 (reuse the Sheet — one full-note view for both widths).

- [ ] One test for the pure layout (overlap resolution): `layoutMarkers([100, 105, 300], 24, 4)` → `[100, 128, 300]`; and a no-overlap input returns unchanged. RED, GREEN, mutation (return input unchanged) → fails.
- [ ] Run once: `npx vitest run components/reader lib/reader; echo "exit=$?"`; typecheck once.
- [ ] Commit `feat: note markers in the margin beside their lines`.

### Task 3 (controller): verify and PR
- [ ] Full suite (`LIMIT_DISK_FLOOR_BYTES=1`) + `build:verify` once.
- [ ] Chrome: add a note to a mark; wide window → a marker beside the right line; hover and Tab-focus show the preview; click opens the full note; the mark's words and clicking the passage behave as before; the word underline still lands on the right words. Narrow (≤ 600 px) → the glyph after the mark, opening the Sheet. Two notes on one line don't overlap. Delete the test note afterwards.
- [ ] Push, PR, wait, merge on green.
