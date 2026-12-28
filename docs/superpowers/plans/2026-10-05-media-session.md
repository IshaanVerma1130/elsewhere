# Media Session Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Publish what the player is playing to the OS: title, author, chapter
and cover, plus play/pause/skip/chapter controls. Lock screens, Bluetooth
headsets and car screens then show the book and can drive it.

**Architecture:** A pure module (`lib/player/media-session.ts`) builds the
metadata, the position state and the chapter jump targets. A hook
(`hooks/useMediaSession.ts`) applies them to `navigator.mediaSession` and
no-ops where it is absent. `PlayerBar` calls the hook with a new optional
`media` prop; `GlobalPlayer` and `SampleReader` pass it.

**Tech Stack:** React 19, zustand store `stores/playerStore.ts`, Vitest +
Testing Library.

**Spec:** `docs/superpowers/specs/2026-10-05-landing-film-design.md` §4a

## Global Constraints

- Feature-detect: `'mediaSession' in navigator`. Otherwise do nothing and never throw.
- Nudge interval is 15 seconds, the same as `useTransportKeys` in `components/player/PlayerBar.tsx`.
- Chapter jumps move to the first *generated* chunk at or after the chapter start (`nextGeneratedIndex` from `lib/player/timeline.ts`).
- "Previous" goes to the start of the current chapter, unless the listener is within 3 seconds of that start, in which case it goes to the previous chapter (the convention every player uses).
- Clear every action handler (set it to `null`) on unmount.
- No new dependencies.
- Tests: few, and each one must be able to fail (CLAUDE.md). Verification budget: RED, GREEN, one mutation run per test; `npm run typecheck`; one full `npm test` + `npm run build:verify` before pushing.

---

### Task 1: Pure media-session helpers

**Files:**
- Create: `lib/player/media-session.ts`
- Test: `lib/player/__tests__/media-session.test.ts`

**Interfaces:**
- Consumes: `ChapterStart` from `lib/reader/chapter-position.ts`, `Timeline` and `nextGeneratedIndex` from `lib/player/timeline.ts`
- Produces:
  - `type MediaInfo = { title: string; author: string | null; artworkUrl: string | null }`
  - `metadataInit(media: MediaInfo, chapterTitle: string | null): MediaMetadataInit`
  - `positionState(globalMs: number, totalMs: number, speed: number): MediaPositionState`
  - `chapterTarget(starts: ChapterStart[], timeline: Timeline, chunkIndex: number, msIntoChapter: number, dir: 1 | -1): number | null`, which returns the chunk index to `setPosition(i, 0)` to, or null to do nothing

- [ ] **Step 1: Write the failing test**

```ts
// lib/player/__tests__/media-session.test.ts
import { describe, it, expect } from 'vitest'
import { chapterTarget } from '../media-session'
import type { Timeline } from '../timeline'

// Three chapters starting at chunks 10, 20 and 30; every chunk 10-39 generated.
const starts = [
  { startIndex: 10, chapterId: 'a', title: 'One' },
  { startIndex: 20, chapterId: 'b', title: 'Two' },
  { startIndex: 30, chapterId: 'c', title: 'Three' },
]
const timeline = {
  slots: Array.from({ length: 30 }, (_, k) => ({
    chunkIndex: 10 + k,
    generated: true,
    startMs: k * 1000,
    durationMs: 1000,
  })),
  totalMs: 30_000,
} as unknown as Timeline

describe('chapterTarget', () => {
  it('restarts the chapter, or goes back one when already at its start', () => {
    // Players restart the track on "previous" unless you're at its very start.
    expect(chapterTarget(starts, timeline, 25, 5_000, -1)).toBe(20)
    expect(chapterTarget(starts, timeline, 20, 1_000, -1)).toBe(10)
    expect(chapterTarget(starts, timeline, 25, 0, 1)).toBe(30)
    expect(chapterTarget(starts, timeline, 35, 0, 1)).toBeNull()
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run lib/player/__tests__/media-session.test.ts`
Expected: FAIL with "Failed to resolve import ../media-session"

- [ ] **Step 3: Implement**

```ts
// lib/player/media-session.ts
import type { ChapterStart } from '@/lib/reader/chapter-position'
import { chapterAt } from '@/lib/reader/chapter-position'
import { nextGeneratedIndex, type Timeline } from '@/lib/player/timeline'

/**
 * What the OS is told is playing. Lock screens, Bluetooth headsets and car
 * screens read this through the Media Session API; without it they show the
 * browser's name, or nothing.
 */
export type MediaInfo = { title: string; author: string | null; artworkUrl: string | null }

/** The sizes are a hint to the OS; one image at every size is allowed. */
const ARTWORK_SIZES = ['96x96', '256x256', '512x512']

export function metadataInit(media: MediaInfo, chapterTitle: string | null): MediaMetadataInit {
  return {
    title: media.title,
    artist: media.author ?? '',
    album: chapterTitle ?? '',
    artwork: media.artworkUrl ? ARTWORK_SIZES.map((sizes) => ({ src: media.artworkUrl!, sizes })) : [],
  }
}

/** Seconds, clamped: setPositionState throws if position exceeds duration. */
export function positionState(globalMs: number, totalMs: number, speed: number): MediaPositionState {
  const duration = Math.max(0, totalMs / 1000)
  return { duration, position: Math.min(Math.max(0, globalMs / 1000), duration), playbackRate: speed }
}

/** Within this long of a chapter's start, "previous" means the chapter before. */
const RESTART_WINDOW_MS = 3_000

/**
 * The chunk a chapter jump lands on: the first generated chunk at or after
 * the target chapter's start, or null when there is nowhere to go.
 */
export function chapterTarget(
  starts: ChapterStart[],
  timeline: Timeline,
  chunkIndex: number,
  msIntoChapter: number,
  dir: 1 | -1,
): number | null {
  if (starts.length === 0) return null
  const current = chapterAt(starts, chunkIndex)
  const at = current ? starts.indexOf(current) : 0
  let target: ChapterStart | undefined
  if (dir === 1) target = starts[at + 1]
  else target = msIntoChapter > RESTART_WINDOW_MS ? starts[at] : starts[at - 1] ?? starts[at]
  if (!target) return null
  return nextGeneratedIndex(timeline, target.startIndex)
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run lib/player/__tests__/media-session.test.ts`
Expected: PASS. Then mutate `RESTART_WINDOW_MS` to `0`, confirm the test fails, revert, and confirm the revert with `git diff` (do not re-run).

- [ ] **Step 5: Commit**

```bash
git add lib/player/media-session.ts lib/player/__tests__/media-session.test.ts
git commit -m "feat(player): add media session helpers"
```

(Use the repo's commit style: a why-body wrapped at 72, ending with the Co-Authored-By line.)

---

### Task 2: `useMediaSession` hook, wired into the players

**Files:**
- Create: `hooks/useMediaSession.ts`
- Test: `hooks/__tests__/useMediaSession.test.tsx`
- Modify: `components/player/PlayerBar.tsx` (new optional prop `media`; call the hook after `useTransportKeys`, around line 541)
- Modify: `components/player/GlobalPlayer.tsx:104-116` (pass `media`)
- Modify: `components/sample/SampleReader.tsx:52-60` (pass `media`)

**Interfaces:**
- Consumes: Task 1's `MediaInfo`, `metadataInit`, `positionState`, `chapterTarget`
- Produces: `useMediaSession(input: MediaSessionInput): void`, where

```ts
export type MediaSessionInput = {
  media: MediaInfo | null
  chapterTitle: string | null
  isPlaying: boolean
  globalMs: number
  totalMs: number
  speed: number
  /** Bumped on every deliberate seek; position state is re-sent on it. */
  seekId: number
  actions: {
    play: () => void
    pause: () => void
    seekTo: (ms: number) => void
    previousChapter: () => void
    nextChapter: () => void
  }
}
```

- [ ] **Step 1: Write the failing test**

```tsx
// hooks/__tests__/useMediaSession.test.tsx
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import { useMediaSession, type MediaSessionInput } from '../useMediaSession'

const handlers = new Map<string, ((d?: unknown) => void) | null>()
const session = {
  metadata: null as unknown,
  playbackState: 'none',
  setActionHandler: (a: string, h: ((d?: unknown) => void) | null) => handlers.set(a, h),
  setPositionState: vi.fn(),
}

beforeEach(() => {
  handlers.clear()
  Object.defineProperty(navigator, 'mediaSession', { value: session, configurable: true })
  vi.stubGlobal('MediaMetadata', class { constructor(init: object) { Object.assign(this, init) } })
})
afterEach(() => {
  // @ts-expect-error test cleanup of a stubbed property
  delete navigator.mediaSession
  vi.unstubAllGlobals()
})

function input(over: Partial<MediaSessionInput> = {}): MediaSessionInput {
  return {
    media: { title: 'Two Fairy Tales', author: 'Hans Christian Andersen', artworkUrl: null },
    chapterTitle: 'The Real Princess',
    isPlaying: true,
    globalMs: 0,
    totalMs: 60_000,
    speed: 1,
    seekId: 0,
    actions: { play: vi.fn(), pause: vi.fn(), seekTo: vi.fn(), previousChapter: vi.fn(), nextChapter: vi.fn() },
    ...over,
  }
}

describe('useMediaSession', () => {
  it('names the book and chapter to the OS, and its next-track button jumps a chapter', () => {
    const i = input()
    const { unmount } = renderHook(() => useMediaSession(i))
    expect(session.metadata).toMatchObject({ title: 'Two Fairy Tales', album: 'The Real Princess' })
    handlers.get('nexttrack')?.()
    expect(i.actions.nextChapter).toHaveBeenCalledOnce()
    unmount()
    // Left behind, a handler would drive a player that no longer exists.
    expect(handlers.get('nexttrack')).toBeNull()
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run hooks/__tests__/useMediaSession.test.tsx`
Expected: FAIL with "Failed to resolve import ../useMediaSession"

- [ ] **Step 3: Implement the hook**

```ts
// hooks/useMediaSession.ts
'use client'

import { useEffect, useRef } from 'react'
import { metadataInit, positionState, type MediaInfo } from '@/lib/player/media-session'

export type MediaSessionInput = {
  media: MediaInfo | null
  chapterTitle: string | null
  isPlaying: boolean
  globalMs: number
  totalMs: number
  speed: number
  seekId: number
  actions: {
    play: () => void
    pause: () => void
    seekTo: (ms: number) => void
    previousChapter: () => void
    nextChapter: () => void
  }
}

/** The nudge every player uses; the same as the transport's own keys. */
const NUDGE_MS = 15_000

function session(): MediaSession | null {
  return typeof navigator !== 'undefined' && 'mediaSession' in navigator ? navigator.mediaSession : null
}

/**
 * Tells the OS what is playing and lets it drive the transport: lock
 * screens, headset buttons, car screens. A browser without the API simply
 * gets nothing.
 */
export function useMediaSession(input: MediaSessionInput): void {
  const { media, chapterTitle, isPlaying, globalMs, totalMs, speed, seekId } = input
  // Handlers are registered once; they read the latest closure through this.
  const latest = useRef(input)
  latest.current = input

  const title = media?.title
  const author = media?.author ?? null
  const artworkUrl = media?.artworkUrl ?? null
  useEffect(() => {
    const s = session()
    if (!s || !title) return
    s.metadata = new MediaMetadata(metadataInit({ title, author, artworkUrl }, chapterTitle))
  }, [title, author, artworkUrl, chapterTitle])

  useEffect(() => {
    const s = session()
    if (s) s.playbackState = isPlaying ? 'playing' : 'paused'
  }, [isPlaying])

  // Re-sent on play/pause, speed and deliberate seeks only: between those the
  // OS extrapolates from playbackRate, so per-timeupdate calls are waste.
  useEffect(() => {
    const s = session()
    if (!s || totalMs <= 0) return
    try {
      s.setPositionState(positionState(latest.current.globalMs, totalMs, speed))
    } catch {
      // Some browsers reject a state they consider inconsistent; the
      // metadata and controls still work without a position.
    }
  }, [isPlaying, speed, seekId, totalMs])

  useEffect(() => {
    const s = session()
    if (!s) return
    const a = () => latest.current.actions
    const set: [MediaSessionAction, MediaSessionActionHandler][] = [
      ['play', () => a().play()],
      ['pause', () => a().pause()],
      ['seekbackward', () => a().seekTo(Math.max(0, latest.current.globalMs - NUDGE_MS))],
      ['seekforward', () => a().seekTo(latest.current.globalMs + NUDGE_MS)],
      ['seekto', (d) => { if (d.seekTime != null) a().seekTo(d.seekTime * 1000) }],
      ['previoustrack', () => a().previousChapter()],
      ['nexttrack', () => a().nextChapter()],
    ]
    for (const [action, handler] of set) {
      try { s.setActionHandler(action, handler) } catch { /* action unsupported here */ }
    }
    return () => {
      for (const [action] of set) {
        try { s.setActionHandler(action, null) } catch { /* unsupported */ }
      }
    }
  }, [])

  // globalMs is read through `latest`; referenced here so lint sees it used.
  void globalMs
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run hooks/__tests__/useMediaSession.test.tsx`
Expected: PASS. Mutate the cleanup loop to do nothing, confirm the test fails, revert, and confirm with `git diff`.

- [ ] **Step 5: Wire into PlayerBar**

In `components/player/PlayerBar.tsx`:

1. Import: `import { useMediaSession } from '@/hooks/useMediaSession'`, and `import { chapterTarget, type MediaInfo } from '@/lib/player/media-session'`.
2. Add a prop to the destructuring and its type:

```ts
  /**
   * What to tell the OS is playing (lock screen, headset, car). Absent, the
   * Media Session is left alone.
   */
  media?: MediaInfo
```

3. Read `seekId` from the store beside the other selectors: `const seekId = usePlayerStore((s) => s.seekId)`, and `const play = usePlayerStore((s) => s.play)` and `const pause = usePlayerStore((s) => s.pause)` if not already read.
4. Directly after the `useTransportKeys(...)` call, add:

```ts
  // The chapter's own start, for "previous restarts the chapter".
  const chapterStartMs = (() => {
    const c = chapterAt(chapterStarts, chunkIndex)
    if (!c) return 0
    const at = nextGeneratedIndex(timeline, c.startIndex)
    return at === null ? 0 : positionToTime(timeline, at, 0)
  })()
  const jumpChapter = (dir: 1 | -1) => {
    const to = chapterTarget(chapterStarts, timeline, chunkIndex, globalMs - chapterStartMs, dir)
    if (to !== null) setPosition(to, 0)
    else step(dir)
  }
  useMediaSession({
    media: media ?? null,
    chapterTitle: chapterAt(chapterStarts, chunkIndex)?.title ?? null,
    isPlaying,
    globalMs,
    totalMs: timeline.totalMs,
    speed,
    seekId,
    actions: { play, pause, seekTo, previousChapter: () => jumpChapter(-1), nextChapter: () => jumpChapter(1) },
  })
```

Import `positionToTime` from `@/lib/player/timeline` if it is not already imported. `step` is declared below with `const`; move the `useMediaSession` block below the `step` declaration so `jumpChapter` never reads it before initialisation. Hooks must still run unconditionally, so it must stay above any early return.

5. In `GlobalPlayer.tsx`, pass:

```tsx
        media={{
          title: book.title,
          author: book.author,
          artworkUrl: book.coverId ? `/api/images/${book.coverId}` : null,
        }}
```

6. In `SampleReader.tsx`, pass `media={{ title: sample.title, author: sample.author, artworkUrl: null }}`.

- [ ] **Step 6: Typecheck and run the player tests that cover the changed files**

Run: `npm run typecheck` (check the exit code; do not pipe it)
Run: `npx vitest run components/player hooks/__tests__/useMediaSession.test.tsx lib/player`
Expected: all pass. (`navigator.mediaSession` is absent in jsdom, so the existing PlayerBar tests exercise the no-op path.)

- [ ] **Step 7: Commit**

```bash
git add hooks/useMediaSession.ts hooks/__tests__/useMediaSession.test.tsx components/player/PlayerBar.tsx components/player/GlobalPlayer.tsx components/sample/SampleReader.tsx
git commit -m "feat(player): publish now-playing to lock screens and cars"
```

---

### Task 3: FAQ line and verification

**Files:**
- Modify: `components/landing/faq-content.ts` (the "Can I listen on my phone or in the car?" answer)

- [ ] **Step 1: Append one sentence** to that answer: "On phones and in cars that show media info, the lock screen and dashboard show the book and chapter, and their play, skip and chapter buttons work." This is a copy-only change, so it needs typecheck only, no vitest.

- [ ] **Step 2: Full gate, once**

Run: `npm run verify`
Expected: exit 0.

- [ ] **Step 3: Browser check (controller)**

On a phone (or Chrome DevTools' Media panel on desktop), sign in at localhost:3000, play a book, and confirm that:
- the media notification shows the title, chapter and cover;
- pause, 15 s skip and next chapter work from it.

- [ ] **Step 4: Commit, then push and open the PR**

```bash
git add components/landing/faq-content.ts
git commit -m "docs(faq): mention lock screen and car controls"
```
