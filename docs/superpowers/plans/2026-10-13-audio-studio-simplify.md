# Audio Studio Simplification Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task (owner chose native execution). Steps use checkbox (`- [ ]`) syntax.

**Goal:** Rebuild the inside of the Audio Studio sheet so it shows only the state the book is in (Set up, Making, Paused, Ready), with one primary button, More options folded away, and Delete book always at the foot.

**Architecture:**
- **Two new pure helpers:** `studioState` decides which state to show, and `startOrder` rotates the chunk list to begin at the chapter being read.
- **A small pace tracker** gives "about N min left".
- **`AudioStudioDrawer`'s body is replaced** by four state views plus a More options disclosure and a delete foot.
- **Reused unchanged inside:** `WhereItLives`, `ManageAudio`, `DeleteBook`, `VoiceAudition` and the export.
- **`SynthesisPanel`** keeps owning the run and passes the rotated order.

**Tech Stack:** Next.js, React 19, Zustand, Tailwind v4 tokens, Vitest.

**Spec:** `docs/superpowers/specs/2026-10-13-audio-studio-simplify-design.md`

## Global Constraints

- Branch `feat/audio-studio-simplify` off the latest `main` (it carries the spec commit). One PR at the end.
- **Tests: few** (owner, 2026-10-13: "dont run tests for every small thing").
  - Only the four tests the spec names, each RED→GREEN once.
  - No mutation runs.
  - Typecheck once per task.
  - CSS and copy get no tests.
  - The full suite and `build:verify` run once, before the push.
- Rendition keys and storage are untouched. No migration.
- Copy says "audio" and "make", never "passage" or "generate".
- One divider between sections, never two (spec D8).
- `gh` is at `/opt/homebrew/bin/gh`. Never pipe a command whose exit status matters.

## Review Focus

1. **Continue after a stop.** It must resume the rotated order and skip what is made: start chapter 10, stop, Continue resumes at chapter 10's next unmade chunk.
2. **A cloud start refused for space.** It must leave the reader on Set up with the reason, not close the sheet.
3. **Changing voice while Making.** It must be disabled with the reason.
4. **Delete book armed, then the sheet closed and reopened.** It must not reopen armed. Keep today's `visit` remount.
5. **A state with no voice data yet** (presence unsettled) must not flash Set up for a book that has audio. The Studio keeps today's rule: nothing is claimed until this browser has said what it holds.

---

### Task 1: `studioState` and `startOrder` (pure)

**Files:**
- Create: `lib/synthesis/studio-state.ts`
- Create: `lib/synthesis/start-order.ts`
- Test: `lib/synthesis/__tests__/studio-state.test.ts`

**Produces:**
- `type StudioState = 'setup' | 'making' | 'paused' | 'ready'`
- `studioState({ ready, total, running }): StudioState`
- `startOrder(chunkIds: string[], starts: ChapterStart[], pivotChapterId: string | null, indexOf: (id: string) => number): string[]`
  - `starts` carry `startIndex` and `chunkIndex` positions.
  - `chunkIds` are in reading order.
  - The pivot is the first id whose chunk index is ≥ the pivot chapter's `startIndex`.

- [ ] Write the two tests:
  - The state table: `0/551 idle → setup`, `running → making`, `10/551 idle → paused`, `551/551 → ready`.
  - Rotation: with chapters at 0, 3 and 6 over ids `a`…`h` and the pivot on the chapter at 3, the order is `d e f g h a b c`. With a null pivot the order is unchanged.
- [ ] Run RED, implement both, run GREEN, typecheck, commit:
  `feat: decide the studio's state, and start a run where the reader is`.

### Task 2: Pace, so Making can say how long is left

**Files:**
- Create: `hooks/useRunPace.ts`

**Produces:** `useRunPace(bookId): { leftMs: number | null }`.
- It reads `useRunStore` (`ready`, `total`, `phase`, `bookId`).
- When this book's phase becomes `generating`, it records `{ at: Date.now(), ready }`.
- `leftMs = (total − ready) × (elapsed ÷ (ready − readyAtStart))` once `ready − readyAtStart ≥ 3`, else null.

No test: the arithmetic is one line, and it is display only. Typecheck and commit:
`feat: estimate how long a run has left from its own pace`.

### Task 3: The four state views and the foot

**Files:**
- Create: `components/synthesis/studio/StudioHeader.tsx`. Title in the reading face, and the one line under it.
- Create: `components/synthesis/studio/SetUpView.tsx`. Suggested voice rows with `VoiceAudition`, More voices, the "Where should it live?" rows, Start, and the note.
- Create: `components/synthesis/studio/ProgressView.tsx`. Making and Paused share it: a big percentage, a bar, a time line, and Stop or Continue making.
- Create: `components/synthesis/studio/ReadyView.tsx`. Ready, then Download MP3 and Download my notes.
- Create: `components/synthesis/studio/StudioFacts.tsx`. Voice and Kept rows.
- Create: `components/synthesis/studio/MoreOptions.tsx`. A disclosure holding the move, the different voice, export, and deleting the audio.
- Modify: `components/export/ExportSection.tsx` and `components/export/ExportControls.tsx`. Add `layout?: 'picker' | 'buttons'` (default `'picker'`).
  - `'buttons'` renders **Download MP3** and **Download my notes** as two buttons on the same `useMp3Export` and notes paths, with the existing progress, cancel and failure copy.
  - `emphasis?: 'primary' | 'secondary'` styles the MP3 button.

Rules:
- Voice rows are `role="radio"` inside a `radiogroup` named "Voice". Selecting one calls `onVoiceChange`.
- Suggested voices are the current voice plus the first two non-listen-only voices after it in `voices`. "More voices (N)" reveals the rest in the same style.
- Storage rows show only when `storageVisible` (today's rule). The account row is disabled, with the reason, when `generateFitError` or the estimate exceeds free space.
- Each section after the first carries `border-t border-rule pt-5 mt-5`. No section has a bottom border. Fact rows use `divide-y divide-rule`.

- [ ] Build the views. Typecheck. Commit:
  `feat: the studio's set up, progress and ready views`.

### Task 4: Wire the drawer and the panel

**Files:**
- Modify: `components/synthesis/AudioStudioDrawer.tsx`
  - Replace the body between the Sheet's open tag and the delete zone with: notices, then the view for `studioState`, then `MoreOptions`, then the delete foot.
  - The delete foot is `deleteBookNode`, always rendered, under one `border-t`. Keep the `visit` key so it remounts unarmed (Review Focus 4).
  - The Sheet title becomes "Make an audiobook" in Set up, "Audiobook" otherwise.
  - Remove the `currentChapter` and `onStartChapter` props, `SelectButton`, the `StudioStep` usage, `useStudioSteps`, and the always-on `DeviceSpecs`. `DeviceSpecs` stays behind "Why?" when `deviceBlockedReason`.
  - Keep "nothing claimed until settled": while `!presenceSettled`, render the header and a quiet "Checking this browser…" line, no state view (Review Focus 5).
- Modify: `components/synthesis/SynthesisPanel.tsx`
  - `beginRun` passes `startOrder(...)` over its ids, with the pivot from `useReaderStore.viewChapterId`, else `chapterAt(chapterStarts, playerChunkIndex)`.
  - Continue uses the same order (Review Focus 1).
  - Remove the chapter-only path and its props.
  - Rewrite the strip and presence notice copy to "audio" and "make".
- Modify: `app/books/[id]/page.tsx`. Pass `layout="buttons"` to `ExportControls`.
- Delete: `components/synthesis/StudioStep.tsx`, `components/synthesis/useStudioSteps.ts`, and their tests.

- [ ] Write the drawer tests, replacing `AudioStudioDrawer.test.tsx`'s step-flow tests:
  - Delete book is present in every state without opening More options.
  - Once `ready > 0` the voice is a fact: there is no Voice radiogroup outside More options.
- [ ] Run RED, wire, run GREEN. Fix or delete other `AudioStudioDrawer` and `SynthesisPanel` tests that assert removed copy or steps; delete, not stub, any that test removed behaviour. Typecheck. Commit:
  `feat: show the studio one state at a time`.

### Task 5: Verify and ship

- [ ] Run in Chrome on localhost:
  - *1984*: Set up (pick Linda, play a sample, choose On this computer) → Start → Making shows the time once 3 chunks are made → Stop → Paused → Continue resumes at the chapter.
  - A Ready book: a short Gutenberg book generated whole, then Download MP3.
  - Phone width.
  - Delete book armed → close → reopen.
- [ ] Run the full suite and `build:verify` once, checking exit codes. Push, open the PR, wait for CI and read its state, merge with `--merge`, and keep the branch.
