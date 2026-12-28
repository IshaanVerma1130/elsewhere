# Landing Film Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the landing page's hero, ticker, tour and voice grid with
one pinned, scroll-driven film in 17 beats (a real CSS-3D book, then an
ink-line desk scene, then a car scene) in which every transition
demonstrates a shipped feature. It ends by dissolving into the live demo.

**Architecture:** `Film` is a client component that renders a
server-renderable first frame. After first paint it lazy-loads GSAP +
ScrollTrigger, pins the stage and builds one master timeline of 100 units.
Each beat is a builder function that adds tweens inside its window. Elements
are addressed by `data-film="…"` attributes through a scoped selector, so the
components stay static markup. Pure maths (beat windows, page-flip pose,
stroke timing) lives in small tested modules. Reduced motion and no-JS get
`FilmStill`, chosen by CSS.

**Tech Stack:** Next.js 15 App Router, React 19, Tailwind 4, GSAP 3.15 +
ScrollTrigger (new dependency), Vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-10-05-landing-film-design.md`.
Read §4 (the beats), §5 (art direction), §8 (accessibility) and §9
(budget) before any task.

**Depends on:** `docs/superpowers/plans/2026-10-05-media-session.md`, which
is merged first. Beat 16's dashboard title claim relies on it.

## Global Constraints

- Every claim must be true of the code (spec §10, "Honesty notes"). Voice count is `KOKORO_VOICES.length`, never a literal 28.
- Colours: only `app/globals.css` tokens, or the stage variables `--stage-ground`, `--stage-ground-sunk`, `--stage-ink`, `--stage-ink-soft`, `--stage-rule` and `--stage-accent`, whose values are copied from the token blocks in `app/globals.css`. Never Tailwind palette colours.
- The visitor's `document.documentElement.dataset.theme` and `localStorage` are never written by the film.
- Fonts: `font-band` (Archivo) for captions and UI, `font-text` (Literata) on book pages, and Atkinson Hyperlegible via `var(--font-hyperlegible)` for beat 11 only.
- Animate only `transform`, `opacity`, `stroke-dashoffset` and the stage colour variables. No `filter` inside any `preserve-3d` context (Safari).
- Film JS ≤ 90 KB gzipped, GSAP included, loaded after first paint. SVG scenes ≤ 40 KB each.
- Pin length: 24 viewport heights on desktop (≥ 768px), 18 on phones.
- Sound never starts from scrolling, only from a tap.
- Nobody reads while driving: the phone in the car shows the player, never the book text.
- Unlayered rules in `app/globals.css` beat Tailwind utilities, `motion-reduce:` included. Any unlayered rule that animates needs its own unlayered `@media (prefers-reduced-motion: reduce)` override beside it.
- Tests: few, and each one must be able to fail (CLAUDE.md). **Verification budget, verbatim from the owner:**
  1. Run a test ONLY right after a code change that alters the app's behaviour. Never re-run a test on code that hasn't changed since it last passed — not to "confirm", not after a revert.
  2. TDD/mutation checks: RED run (new test, before the fix), GREEN run (after the fix), one run with the mutation applied. After reverting the mutation, do NOT re-run — confirm the revert with `git diff` instead.
  3. Comment-, copy-, docs- or type-only edits: `npm run typecheck` at most, no vitest.
  4. The full `npm test` + `npm run build:verify` run ONCE, after the whole set of changes for a branch is done, right before pushing. CI reruns everything on the PR.
  5. Reviewers and re-reviewers never run tests or builds.
- Never run bare `next build` and never start a second dev server. The owner's dev server runs on :3000 and serves the checked-out branch.
- Commits: lowercase imperative subject, a why-body wrapped at 72, ending `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## File map

```
lib/sample.ts                                 + firstTale()
components/landing/film/
  timeline.ts            pure: BEATS, beatWindows, beatAt, settingStart, PIN_VH
  palettes.ts            the four grounds' stage colours, plus readCurrentPalette()
  tale.ts                the excerpt of The Real Princess the book shows
  Film.tsx               client: stage, first frame, GSAP boot, rail, tilt
  FilmStill.tsx          reduced-motion / no-JS storyboard
  ChapterRail.tsx        Book · Desk · Car rail + "Skip the film"
  book/flip.ts           pure: flipPose()
  book/Book3D.tsx        cover, spine, leaves; each leaf has front/back faces
  book/pages.tsx         page contents: title, contents, chapter text, cast
                         list, marginalia, export, typography, sleep dial
  book/CastList.tsx      client: voice lines with tap-to-hear
  scenes/inkLine.ts      draw-on / redraw helpers
  scenes/DeskScene.tsx   SVG
  scenes/CarScene.tsx    SVG + live dashboard title
  scenes/LaptopScreen.tsx live HTML
  scenes/PhoneScreen.tsx  live HTML
  beats/types.ts         BeatCtx, BeatBuilder
  beats/shared.ts        flipLeaf(), captionIn(), stageColours()
  beats/book.ts          builders for beats 1–12
  beats/desk.ts          builders for beats 13–14
  beats/car.ts           builders for beats 15–17
  beats/index.ts         BUILDERS: Record<BeatId, BeatBuilder>
hooks/useVoiceSample.ts  shared clip playback
```

## The `data-film` contract

Builders find elements only through these attributes, via
`gsap.utils.selector(stage)`. A task that creates an element must give it the
attribute listed here, and a builder must not invent new ones without adding
them to this table in the same commit.

| Attribute | Element | Created in |
|---|---|---|
| `stage` | pinned 100svh root | Task 4 |
| `camera` | transform wrapper for everything in the scene | Task 4 |
| `caption-<beatId>` | one caption per beat with a caption | Task 4 |
| `book` | Book3D root (tilt target) | Task 5 |
| `cover` | the cover leaf | Task 5 |
| `leaf-<n>` (n = 0…) | each page leaf, in reading order | Task 5 |
| `shade` (inside a leaf) | the curl shading overlay | Task 5 |
| `epub` | the .epub tile | Task 6 |
| `epub-sheet-<n>` | sheets flying out of the tile (n = 0–4) | Task 6 |
| `toc-entry` | the "The Real Princess" contents entry | Task 6 |
| `para-<n>` | chapter paragraphs that "print" | Task 7 |
| `word-<n>` | words of the read-along sentence | Task 7 |
| `underline` | the moving underline bar | Task 7 |
| `speed-dial`, `speed-needle`, `pitch-line` | beat 6 | Task 8 |
| `cast-line-<voiceId>`, `cast-tab-<all,american,british>` | beat 7 | Task 8 |
| `highlighter`, `mark-tab-<colour>`, `note` | beat 8 | Task 9 |
| `ribbon-<n>`, `mp3`, `mp3-marker-<n>` | beat 9 | Task 9 |
| `underside-<ground>` | curl underside faces | Task 10 |
| `type-literata`, `type-hyperlegible` | beat 11 type layers | Task 10 |
| `moon-dial`, `moon-needle`, `sleep-ribbon` | beat 12 | Task 10 |
| `desk`, `desk-line`, `figure-sit`, `figure-stand`, `figure-walk`, `laptop-screen`, `laptop-lid`, `window-sky` | Setting 2 | Task 11 |
| `car`, `car-line`, `phone-hand`, `phone-mount`, `phone-screen`, `dash-screen`, `dash-title`, `road-line` | Setting 3 | Task 12 |
| `laptop-final` | the laptop beside the phone in beat 17 | Task 13 |

---

### Task 0: Branch setup, GSAP, and the one-tale sample

**Files:**
- Modify: `package.json` (add `gsap`)
- Modify: `lib/sample.ts` (add `firstTale`)
- Test: `lib/__tests__/sample.test.ts` (create if absent; otherwise add to it)
- Modify: `app/page.tsx` (pass `firstTale(sample)` to `LandingDemo`)
- Modify: `components/landing/LandingDemo.tsx` (button label "Play the first tale" → "Play the tale")

**Interfaces:**
- Produces: `firstTale(sample: SampleBundle): SampleBundle`, the bundle restricted to `chapters[0]`: its chunks, its entries, and its blocks key.

- [ ] **Step 1: Install GSAP**

Run: `npm install gsap@^3.15.0` (check the exit code). GSAP's licence has been free for all use, including the formerly paid plugins, since 2025. The film uses only `gsap` and `gsap/ScrollTrigger`.

- [ ] **Step 2: Write the failing test**

```ts
// lib/__tests__/sample.test.ts
import { describe, it, expect } from 'vitest'
import { firstTale, type SampleBundle } from '../sample'

describe('firstTale', () => {
  it('keeps only the first chapter, its chunks, audio and blocks', () => {
    const s = {
      title: 'T', author: null, attribution: '',
      chapters: [{ id: 'c0', index: 0, title: 'One' }, { id: 'c1', index: 1, title: 'Two' }],
      chunks: [{ id: 'a', chapterId: 'c0', index: 0, rawText: '' }, { id: 'b', chapterId: 'c1', index: 1, rawText: '' }],
      entries: [{ chunkId: 'a', chunkIndex: 0, chapterId: 'c0' }, { chunkId: 'b', chunkIndex: 1, chapterId: 'c1' }],
      blocks: { c0: [], c1: [] },
    } as unknown as SampleBundle
    const t = firstTale(s)
    expect(t.chapters.map((c) => c.id)).toEqual(['c0'])
    expect(t.chunks.map((c) => c.id)).toEqual(['a'])
    expect(t.entries.map((e) => e.chunkId)).toEqual(['a'])
    expect(Object.keys(t.blocks)).toEqual(['c0'])
  })
})
```

- [ ] **Step 3: Run it to verify it fails**

Run: `npx vitest run lib/__tests__/sample.test.ts`. Expected: FAIL, `firstTale` is not exported.

- [ ] **Step 4: Implement** in `lib/sample.ts`:

```ts
/**
 * The sample restricted to its first chapter. The landing page shows one
 * tale, not two: one story is a demonstration, two is a reading list.
 */
export function firstTale(sample: SampleBundle): SampleBundle {
  const first = sample.chapters[0]
  if (!first) return sample
  return {
    ...sample,
    chapters: [first],
    chunks: sample.chunks.filter((c) => c.chapterId === first.id),
    entries: sample.entries.filter((e) => e.chapterId === first.id),
    blocks: first.id in sample.blocks ? { [first.id]: sample.blocks[first.id] } : {},
  }
}
```

- [ ] **Step 5: Run to verify GREEN, then one mutation** (drop the `entries` filter → FAIL), revert, and confirm with `git diff`.

- [ ] **Step 6: Wire it.** In `app/page.tsx`, import `firstTale` and render `{sample ? <LandingDemo sample={firstTale(sample)} /> : null}`. Change the LandingDemo button label to `{isPlaying ? 'Pause' : 'Play the tale'}`. Run `npm run typecheck`.

- [ ] **Step 7: Commit** `feat(landing): show one tale in the demo; add gsap`

---

### Task 1: Beat table and windows (`timeline.ts`)

**Files:**
- Create: `components/landing/film/timeline.ts`
- Test: `components/landing/film/__tests__/timeline.test.ts`

**Interfaces:**
- Produces:

```ts
export type Setting = 'book' | 'desk' | 'car'
export type BeatId =
  | 'open' | 'epub' | 'contents' | 'print' | 'readalong' | 'speed' | 'cast'
  | 'marks' | 'export' | 'grounds' | 'type' | 'sleep'
  | 'desk' | 'leave'
  | 'phone' | 'dash' | 'both'
export type Beat = { id: BeatId; n: number; setting: Setting; name: string; weight: number; caption: string | null }
export const BEATS: readonly Beat[]
export const UNITS = 100
export const PIN_VH: { desktop: number; mobile: number }
export type Window = { id: BeatId; start: number; end: number }
export function beatWindows(beats?: readonly Beat[]): Window[]   // units, contiguous 0 → 100
export function beatAt(progress: number, beats?: readonly Beat[]): BeatId   // progress 0..1
export function settingStart(setting: Setting, beats?: readonly Beat[]): number   // progress 0..1
```

- [ ] **Step 1: Write the failing test**

```ts
// components/landing/film/__tests__/timeline.test.ts
import { describe, it, expect } from 'vitest'
import { BEATS, UNITS, beatWindows, beatAt, settingStart } from '../timeline'

describe('film timeline', () => {
  it('lays the beats end to end and maps scroll progress onto them', () => {
    const w = beatWindows()
    expect(w).toHaveLength(BEATS.length)
    expect(w[0].start).toBe(0)
    expect(w.at(-1)!.end).toBeCloseTo(UNITS)
    // Contiguous: a gap would be scroll that drives nothing.
    for (let i = 1; i < w.length; i++) expect(w[i].start).toBeCloseTo(w[i - 1].end)

    expect(beatAt(0)).toBe('open')
    expect(beatAt(1)).toBe('both')
    const cast = w.find((x) => x.id === 'cast')!
    expect(beatAt(cast.start / UNITS + 1e-6)).toBe('cast')
    expect(settingStart('desk')).toBeCloseTo(w.find((x) => x.id === 'desk')!.start / UNITS)
  })
})
```

- [ ] **Step 2: Run it to verify it fails.** Run: `npx vitest run components/landing/film/__tests__/timeline.test.ts`. Expected: FAIL (module missing).

- [ ] **Step 3: Implement**

```ts
// components/landing/film/timeline.ts
/**
 * The film's beats, in order, and how much scroll each one gets. Weights are
 * relative; the master timeline is UNITS long and each beat owns a window of
 * it. Captions are the claims; they are also the screen-reader narrative and
 * the reduced-motion storyboard, so every word here must be true (spec §10).
 */
export type Setting = 'book' | 'desk' | 'car'
export type BeatId =
  | 'open' | 'epub' | 'contents' | 'print' | 'readalong' | 'speed' | 'cast'
  | 'marks' | 'export' | 'grounds' | 'type' | 'sleep'
  | 'desk' | 'leave'
  | 'phone' | 'dash' | 'both'
export type Beat = { id: BeatId; n: number; setting: Setting; name: string; weight: number; caption: string | null }

export const BEATS: readonly Beat[] = [
  { id: 'open', n: 1, setting: 'book', name: 'Open', weight: 1.2, caption: null },
  { id: 'epub', n: 2, setting: 'book', name: 'Drop in an EPUB', weight: 1.4, caption: "Drop in an EPUB. It's opened right in your browser, chapters and all." },
  { id: 'contents', n: 3, setting: 'book', name: 'Chapters', weight: 1.2, caption: 'Jump to any chapter.' },
  { id: 'print', n: 4, setting: 'book', name: 'Narrating', weight: 1.6, caption: 'Narrated on your own device, passage by passage, and you can start listening right away.' },
  { id: 'readalong', n: 5, setting: 'book', name: 'Read along', weight: 1.6, caption: "Every word underlined as it's spoken." },
  { id: 'speed', n: 6, setting: 'book', name: 'Speed', weight: 1.4, caption: 'Faster or slower, never chipmunked.' },
  { id: 'cast', n: 7, setting: 'book', name: 'Voices', weight: 2.0, caption: null /* built from KOKORO_VOICES.length in Film */ },
  { id: 'marks', n: 8, setting: 'book', name: 'Highlights', weight: 1.4, caption: 'Mark passages in five colours. Leave yourself notes.' },
  { id: 'export', n: 9, setting: 'book', name: 'Export', weight: 1.2, caption: 'Export one MP3, chapters intact.' },
  { id: 'grounds', n: 10, setting: 'book', name: 'Grounds', weight: 1.4, caption: 'Four grounds: daylight to dark.' },
  { id: 'type', n: 11, setting: 'book', name: 'Type', weight: 1.0, caption: 'A typeface built for legibility, at the size you like.' },
  { id: 'sleep', n: 12, setting: 'book', name: 'Sleep timer', weight: 1.6, caption: 'Fall asleep at the end of a chapter, not mid-sentence.' },
  { id: 'desk', n: 13, setting: 'desk', name: 'On your laptop', weight: 1.6, caption: 'Make the audiobook on your laptop.' },
  { id: 'leave', n: 14, setting: 'desk', name: 'Night', weight: 1.6, caption: null },
  { id: 'phone', n: 15, setting: 'car', name: 'On your phone', weight: 1.4, caption: "It's already on your phone." },
  { id: 'dash', n: 16, setting: 'car', name: 'In the car', weight: 1.6, caption: 'Plays through your car.' },
  { id: 'both', n: 17, setting: 'car', name: 'Everywhere', weight: 1.8, caption: 'One library, on your laptop and your phone.' },
]

export const UNITS = 100
export const PIN_VH = { desktop: 24, mobile: 18 } as const

export type Window = { id: BeatId; start: number; end: number }

export function beatWindows(beats: readonly Beat[] = BEATS): Window[] {
  const total = beats.reduce((s, b) => s + b.weight, 0)
  let at = 0
  return beats.map((b) => {
    const start = at
    at += (b.weight / total) * UNITS
    return { id: b.id, start, end: at }
  })
}

export function beatAt(progress: number, beats: readonly Beat[] = BEATS): BeatId {
  const u = Math.min(Math.max(progress, 0), 1) * UNITS
  const w = beatWindows(beats)
  return (w.find((x) => u >= x.start && u < x.end) ?? w[w.length - 1]).id
}

export function settingStart(setting: Setting, beats: readonly Beat[] = BEATS): number {
  const w = beatWindows(beats)
  const i = beats.findIndex((b) => b.setting === setting)
  return i < 0 ? 0 : w[i].start / UNITS
}
```

- [ ] **Step 4: GREEN, then one mutation** (change `at += (b.weight / total) * UNITS` to `at += b.weight` → the end-at-UNITS assertion FAILs). Revert, then confirm with `git diff`.

- [ ] **Step 5: Commit** `feat(film): add beat table and scroll windows`

---

### Task 2: Page-flip pose (`flip.ts`)

**Files:**
- Create: `components/landing/film/book/flip.ts`
- Test: `components/landing/film/book/__tests__/flip.test.ts`

**Interfaces:**
- Produces: `flipPose(p: number, index: number, count: number): { rotateY: number; z: number; shade: number }`. `p` is clamped to 0..1. `rotateY` is in degrees (0 means lying on the right, −180 on the left). `z` is in px and keeps the stacking order correct on both sides. `shade` is the curl overlay's opacity.

- [ ] **Step 1: Write the failing test**

```ts
// components/landing/film/book/__tests__/flip.test.ts
import { describe, it, expect } from 'vitest'
import { flipPose } from '../flip'

describe('flipPose', () => {
  it('turns a leaf from right to left, shading and lifting it most mid-turn', () => {
    expect(flipPose(0, 0, 4)).toMatchObject({ rotateY: 0, shade: 0 })
    expect(flipPose(1, 0, 4)).toMatchObject({ rotateY: -180, shade: 0 })
    const mid = flipPose(0.5, 0, 4)
    expect(mid.rotateY).toBe(-90)
    expect(mid.shade).toBeGreaterThan(flipPose(0.25, 0, 4).shade)
    // Stacking: unturned, the first leaf is on top of the right pile;
    // turned, it is at the bottom of the left pile.
    expect(flipPose(0, 0, 4).z).toBeGreaterThan(flipPose(0, 3, 4).z)
    expect(flipPose(1, 0, 4).z).toBeLessThan(flipPose(1, 3, 4).z)
  })
})
```

- [ ] **Step 2: Run it to verify it fails** (module missing).

- [ ] **Step 3: Implement**

```ts
// components/landing/film/book/flip.ts
/** Peak opacity of the curl shading, at mid-turn. */
const MAX_SHADE = 0.32
/** How far a leaf lifts off the pile at mid-turn, in px. */
const LIFT = 14
/** Spacing between leaves in a pile, in px; enough to avoid z-fighting. */
const GAP = 0.6

/**
 * Where a turning leaf is, given how far through its turn it is. Pure, so
 * a scrubbed timeline can set it from a proxy value in either direction.
 */
export function flipPose(p: number, index: number, count: number) {
  const t = Math.min(Math.max(p, 0), 1)
  const arc = Math.sin(Math.PI * t)
  // Right pile: earlier leaves on top. Left pile: earlier leaves at the bottom.
  const base = t < 0.5 ? (count - index) * GAP : (index + 1) * GAP
  return { rotateY: -180 * t, z: base + arc * LIFT, shade: arc * MAX_SHADE }
}
```

- [ ] **Step 4: GREEN, then one mutation** (swap the pile order: `t < 0.5 ? (index + 1) * GAP : (count - index) * GAP` → FAIL). Revert, then confirm with `git diff`.

- [ ] **Step 5: Commit** `feat(film): add page-flip pose maths`

---

### Task 3: `useVoiceSample` hook

**Files:**
- Create: `hooks/useVoiceSample.ts`
- Test: `hooks/__tests__/useVoiceSample.test.tsx`
- Modify: `components/player/VoiceAudition.tsx`, to use the hook for play/stop and the book pause, while keeping its HEAD availability check, its tooltip and its markup. Its existing tests (`components/player/__tests__/VoiceAudition.test.tsx`) must still pass unchanged.

**Interfaces:**
- Produces: `useVoiceSample(): { activeId: string | null; toggle: (id: string, src: string) => void; stop: () => void }`

Behaviour, moved verbatim from `components/landing/LandingVoiceMatrix.tsx:35-84`:
- The `Audio` element is created on press, never on render.
- Starting a clip pauses the book (`usePlayerStore.pause`).
- The book starting (`isPlaying` going true) stops the clip.
- `ended`, `error` and a rejected `play()` reset the state, but only if that element is still current.
- `release()` detaches handlers before pausing.
- The clip is released on unmount.

- [ ] **Step 1: Write the failing test**

```tsx
// hooks/__tests__/useVoiceSample.test.tsx
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useVoiceSample } from '../useVoiceSample'
import { usePlayerStore } from '@/stores/playerStore'

beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  usePlayerStore.setState({ isPlaying: true })
})

describe('useVoiceSample', () => {
  it('pauses the book to play a clip, and stops the clip when the book resumes', () => {
    const { result } = renderHook(() => useVoiceSample())
    act(() => result.current.toggle('af_heart', '/voices/kokoro/af_heart.mp3'))
    expect(result.current.activeId).toBe('af_heart')
    expect(usePlayerStore.getState().isPlaying).toBe(false)
    act(() => usePlayerStore.setState({ isPlaying: true }))
    // Two narrators at once is the failure this exists to prevent.
    expect(result.current.activeId).toBeNull()
  })
})
```

- [ ] **Step 2: Run it to verify it fails** (module missing).

- [ ] **Step 3: Implement**

```ts
// hooks/useVoiceSample.ts
'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { usePlayerStore } from '@/stores/playerStore'

/**
 * One short voice clip at a time, never over the book. Shared by the
 * landing film's cast list and VoiceAudition, so the rule "two narrators
 * never talk at once" lives in one place.
 */
export function useVoiceSample() {
  const [activeId, setActiveId] = useState<string | null>(null)
  const audio = useRef<HTMLAudioElement | null>(null)
  const pauseBook = usePlayerStore((s) => s.pause)
  const bookPlaying = usePlayerStore((s) => s.isPlaying)

  // Detach before pausing so a late `ended`/`error` from the old clip cannot
  // reset the state of the one that replaced it.
  const release = useCallback(() => {
    const el = audio.current
    if (!el) return
    el.onended = null
    el.onerror = null
    el.pause()
    audio.current = null
  }, [])

  useEffect(() => release, [release])

  // Starting a clip pauses the book first, so this fires only when the book
  // is what started.
  useEffect(() => {
    if (!bookPlaying) return
    release()
    setActiveId(null)
  }, [bookPlaying, release])

  const stop = useCallback(() => {
    release()
    setActiveId(null)
  }, [release])

  const toggle = useCallback(
    (id: string, src: string) => {
      if (audio.current && activeId === id) return stop()
      release()
      pauseBook()
      // Created on press, never on render: nothing is fetched until asked.
      const el = new Audio(src)
      audio.current = el
      const reset = () => {
        if (audio.current === el) {
          audio.current = null
          setActiveId(null)
        }
      }
      el.onended = reset
      el.onerror = reset
      setActiveId(id)
      void el.play().catch(reset)
    },
    [activeId, pauseBook, release, stop],
  )

  return { activeId, toggle, stop }
}
```

- [ ] **Step 4: GREEN, then one mutation** (delete the `bookPlaying` effect → FAIL). Revert, then confirm with `git diff`.

- [ ] **Step 5: Migrate VoiceAudition** to call `useVoiceSample()` for playback. Keep its HEAD check, its `available` state and its markup. Run `npx vitest run components/player/__tests__/VoiceAudition.test.tsx` once, since the change alters behaviour wiring. Expected: PASS unchanged. If a test fails because it asserted the old internals, stop and report rather than rewriting the test.

- [ ] **Step 6: Commit** `refactor(player): share voice clip playback in a hook`

---

### Task 4: Film shell: stage, first frame, captions, rail, still fallback

**Model hint:** standard (sonnet).

**Files:**
- Create: `components/landing/film/Film.tsx`, `FilmStill.tsx`, `ChapterRail.tsx`, `palettes.ts`, `beats/types.ts`, `beats/shared.ts`, `beats/index.ts` (an empty `BUILDERS` for now)
- Test: `components/landing/film/__tests__/FilmStill.test.tsx`
- Modify: `app/layout.tsx`, so the inline `THEME_INIT` script also runs `document.documentElement.classList.add('js')` as its first statement, inside the existing `try`.
- Modify: `app/globals.css`: add the film visibility rules (below)
- Modify: `app/page.tsx`: render `<Film />` as the first child of `<main>`, ABOVE the existing `LandingHero` (old sections stay until Task 14)

**Interfaces:**
- Consumes: `BEATS`, `beatWindows`, `UNITS`, `PIN_VH`, `settingStart` (Task 1); `KOKORO_VOICES` (`lib/adapters/tts/kokoro-voices.ts`)
- Produces:

```ts
// beats/types.ts
import type { gsap as GSAP } from 'gsap'
export type BeatCtx = {
  gsap: typeof GSAP
  q: (selector: string) => HTMLElement[]   // gsap.utils.selector(stage)
  one: (film: string) => HTMLElement | null // q(`[data-film="${film}"]`)[0] ?? null
  stage: HTMLElement
  mobile: boolean
}
/** Adds this beat's tweens to tl between `start` and `start + len` (units). */
export type BeatBuilder = (tl: gsap.core.Timeline, start: number, len: number, ctx: BeatCtx) => void

// beats/shared.ts
export function captionIn(tl: gsap.core.Timeline, ctx: BeatCtx, beatId: BeatId, start: number, len: number): void
export function flipLeaf(tl: gsap.core.Timeline, ctx: BeatCtx, leaf: HTMLElement, index: number, count: number, at: number, dur: number): void
export function stageColours(tl: gsap.core.Timeline, ctx: BeatCtx, to: StagePalette, at: number, dur: number): void

// palettes.ts
export type StagePalette = { ground: string; groundSunk: string; ink: string; inkSoft: string; rule: string; accent: string }
export const PALETTES: Record<'light' | 'newsprint' | 'warm' | 'dark', StagePalette>
export function readCurrentPalette(): StagePalette   // from getComputedStyle(documentElement)

// Film.tsx
export function Film(): JSX.Element
export function captionFor(beat: Beat): string | null   // fills 'cast' from KOKORO_VOICES.length
```

- [ ] **Step 1: Write the failing test**

```tsx
// components/landing/film/__tests__/FilmStill.test.tsx
import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { FilmStill } from '../FilmStill'
import { BEATS } from '../timeline'
import { captionFor } from '../Film'

describe('FilmStill', () => {
  it('tells the whole film as stills, every caption in beat order', () => {
    render(<FilmStill />)
    const expected = BEATS.map(captionFor).filter((c): c is string => c !== null)
    const shown = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)
    expect(shown).toEqual(expected)
  })
})
```

- [ ] **Step 2: Run it to verify it fails** (modules missing).

- [ ] **Step 3: palettes.ts.** Copy the values from the `:root` (paper), `[data-theme="newsprint"]`, `[data-theme="warm"]` and `[data-theme="dark"]` blocks in `app/globals.css` (around lines 13, 133, 176 and 226): `--ground`, `--ground-sunk`, `--ink`, `--ink-soft`, `--rule`, `--series-reading` → `accent`. `readCurrentPalette()` reads those six custom properties from `getComputedStyle(document.documentElement)` and trims them.

- [ ] **Step 4: FilmStill.tsx.** This is a server-safe component, `<div data-film-still>` with an ordered list. For each beat with a caption, render an `<li>` holding an `<h3>` of the caption (Archivo, `text-xl sm:text-2xl font-semibold text-ink`) and a `<p class="text-ink-faint">` naming the setting ("The book", "The desk", "The car"). Each still-frame illustration is added by the task that builds that beat: each later task adds a static illustration (the final state of its beat, as the same component with a `still` prop) to its `<li>`. For now there is a text-only list.

- [ ] **Step 5: Film.tsx: markup (server-renderable first frame).**

```tsx
'use client'
// Structure (classes indicative; tokens only):
<section id="film" aria-label="How it works" className="relative">
  <div data-film="stage" className="film-stage relative h-[100svh] overflow-hidden bg-[var(--stage-ground)]"
       style={{ '--stage-ground': 'var(--ground)', '--stage-ground-sunk': 'var(--ground-sunk)', '--stage-ink': 'var(--ink)',
                '--stage-ink-soft': 'var(--ink-soft)', '--stage-rule': 'var(--rule)', '--stage-accent': 'var(--series-reading)' } as React.CSSProperties}>
    <ChapterRail />                         {/* top-left; includes "Skip the film" as its first link */}
    <div data-film="camera" className="absolute inset-0 [transform-origin:50%_50%]">
      {/* Task 5 mounts <Book3D/> here; Tasks 11–13 mount the scenes here */}
    </div>
    <div className="pointer-events-none absolute inset-x-0 bottom-[8svh] mx-auto max-w-3xl px-5 text-center">
      <h1 data-film="caption-open" className="font-band text-3xl font-semibold leading-tight text-[var(--stage-ink)] sm:text-5xl">
        Turn the books you own into audiobooks you can read along with.
      </h1>
      {BEATS.filter((b) => b.id !== 'open').map((b) => {
        const c = captionFor(b)
        return c ? <p key={b.id} data-film={`caption-${b.id}`} className="film-caption absolute inset-x-5 top-0 font-band text-2xl font-semibold text-[var(--stage-ink)] opacity-0 sm:text-4xl">{c}</p> : null
      })}
    </div>
  </div>
  <FilmStill />
</section>
```

`captionFor(beat)` returns `beat.caption`, except for `cast`, which returns `` `${KOKORO_VOICES.length} voices. Hear any of them read this line.` ``.

- [ ] **Step 6: globals.css visibility rules** (unlayered, beside the other landing rules):

```css
/* The film shows only with JS and full motion; otherwise the still storyboard. */
[data-film-still] { display: block; }
.js [data-film-still] { display: none; }
html:not(.js) [data-film="stage"] { display: none; }
@media (prefers-reduced-motion: reduce) {
  .js [data-film-still] { display: block; }
  [data-film="stage"] { display: none; }
}
```

- [ ] **Step 7: Film.tsx: boot.** In a `useEffect`:
  - Return early if `matchMedia('(prefers-reduced-motion: reduce)').matches`.
  - Otherwise `await Promise.all([import('gsap'), import('gsap/ScrollTrigger')])`, call `gsap.registerPlugin(ScrollTrigger)`, and create `const mm = gsap.matchMedia()`.
  - In `mm.add({ mobile: '(max-width: 767px)', desktop: '(min-width: 768px)' }, (c) => { … })`:
    - Build `ctx`.
    - Set the stage variables from `readCurrentPalette()` with `gsap.set(stage, {'--stage-ground': p.ground, …})`.
    - Create the master timeline:

      ```ts
      const tl = gsap.timeline({ defaults: { ease: 'none' }, scrollTrigger: {
        trigger: stage, start: 'top top', pin: true, scrub: 0.6, anticipatePin: 1,
        end: () => `+=${(mobile ? PIN_VH.mobile : PIN_VH.desktop) * innerHeight}`,
        onUpdate: (self) => rail.setProgress(self.progress) } })
      ```

    - Call `tl.set({}, {}, UNITS)` so the timeline is exactly UNITS long.
    - For each window `w` of `beatWindows()`: `tl.addLabel(w.id, w.start)`, then `BUILDERS[w.id]?.(tl, w.start, w.end - w.start, ctx)`, then `captionIn(tl, ctx, w.id, w.start, w.end - w.start)`.
  - Cleanup: `mm.revert()`.
  - Also: desktop cursor tilt on `[data-film="book"]` with `gsap.quickTo(book, 'rotationY', {duration: 0.6, ease: 'power3.out'})` and the same for `rotationX`, clamped to ±4°, attached to `pointermove` on the stage and removed in cleanup.

- [ ] **Step 8: beats/shared.ts.**
  - `captionIn`: fade the beat's caption in over the first 15% of its window (`opacity 0→1`, `y 12→0`) and out over the last 15%. The `open` caption (the h1) starts visible and fades out only.
  - `flipLeaf`:

    ```ts
    const proxy = { p: 0 }
    const shade = leaf.querySelector<HTMLElement>('[data-film="shade"]')
    tl.to(proxy, { p: 1, duration: dur, ease: 'power2.inOut', onUpdate: () => {
      const f = flipPose(proxy.p, index, count)
      ctx.gsap.set(leaf, { rotationY: f.rotateY, z: f.z })
      if (shade) ctx.gsap.set(shade, { opacity: f.shade })
    } }, at)
    ```

  - `stageColours`: `tl.to(ctx.stage, { '--stage-ground': to.ground, …all six…, duration: dur, ease: 'power1.inOut' }, at)`.

- [ ] **Step 9: ChapterRail.tsx.**
  - A small fixed rail inside the stage (top-left, `font-band text-xs uppercase tracking-[0.14em]`).
  - First a link `Skip the film` (`href="#hear-it"`), then three buttons, Book · Desk · Car, each with `aria-current="step"` when active.
  - Clicking one scrolls to `trigger.start + settingStart(s) * (trigger.end - trigger.start)`. Expose `setProgress(p)` through a ref, and set the active setting by direct DOM attribute writes, not React state, so scrolling never re-renders.
  - All links and buttons get the focus ring `focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]`.

- [ ] **Step 10: GREEN, then one mutation** (render captions in reverse in FilmStill → FAIL). Revert, then confirm with `git diff`. Run `npm run typecheck`.

- [ ] **Step 11: Commit** `feat(film): add pinned stage, captions, rail and still fallback`

---

### Task 5: Book3D, the quality bar

**Model hint:** most capable (opus). This sets the visual standard the whole film is judged by.

**Files:**
- Create: `components/landing/film/book/Book3D.tsx`, `components/landing/film/book/pages.tsx`, `components/landing/film/tale.ts`
- Modify: `components/landing/film/Film.tsx` (mount `<Book3D />` in the camera)
- Modify: `components/landing/film/beats/book.ts` (create) + `beats/index.ts` (register `open`)

**Interfaces:**
- Consumes: `flipLeaf` (Task 4), `flipPose` (Task 2)
- Produces:
  - `<Book3D still?: BeatId />`. With `still`, it renders the static final state of that beat (used by FilmStill).
  - `LEAF_COUNT` is exported from Book3D.
  - `tale.ts` exports `TALE = { title: 'The Real Princess', author: 'Hans Christian Andersen', paragraphs: string[] /* the first five paragraphs of chunk 1 of public/sample/sample.json, from "There was once a Prince…" through "…she was a real Princess." */, readAlong: string /* "He traveled all over the world to find a real one." */, passages: 4 /* the first chapter's chunk count in public/sample/sample.json */ }`

**Requirements:**

- **Construction.**
  - `[data-film="book"]` is centred in the camera. It is about `min(78vw, 980px)` wide with a 1.45:1 open-spread aspect, uses `transform-style: preserve-3d`, and has `perspective: 2200px` on its parent.
  - The spine is a 14px rounded strip.
  - The cover (`[data-film="cover"]`) is cloth: `--stage-accent`-tinted, with a subtle woven texture made from a repeating-linear-gradient at 4% opacity. It has a blind-stamped "Audiobook" in Archivo, plus a thin rule frame inset 18px, Penguin-style. Its inside face is the endpaper, in `--stage-ground-sunk`.
- **Leaves.**
  - Each `[data-film="leaf-<n>"]` is the right page's size, with `transform-origin: left center`. It has front and back faces (`backface-visibility: hidden`, the back face rotated 180°) and a `[data-film="shade"]` overlay. The overlay is a linear gradient from the spine edge (`rgba(0,0,0,.0)` → `rgba(0,0,0,.35)` at the fold) at opacity 0.
  - Paper: `--stage-ground` with a 1px inner shadow at the fore-edge, and the pile edge shown as 3 stacked hairlines in `--stage-rule` under the right page.
  - Leaf contents in order (each leaf's *front* is the right-hand page; its *back* is the next spread's left page):
    - **0:** title page (title, author, "Narrated with Audiobook").
    - **1:** contents.
    - **2–3:** chapter text pages.
    - **4:** cast list spread.
    - **5:** marginalia spread.
    - **6:** export spread.
    - **7–10:** grounds curl leaves (the undersides carry `underside-<ground>`).
    - **11:** typography spread.
    - **12:** sleep spread.

    Set `LEAF_COUNT = 13`. Contents for leaves 2+ are placeholders in this task: a running head plus the page number. Tasks 6–10 fill them in.
- **Type on pages.** Literata, 15px at desktop (13px on phones), leading 1.6, real paragraphs from `TALE`, a running head in small caps (Archivo, 10px, tracking .16em) and a folio at the bottom.
- **Beat 1 builder** (`open`, in `beats/book.ts`):
  - The camera starts at `scale 0.82, y 4svh` with the book closed: the cover lies over the right half and the book is shifted left by 25% of its width, so the closed book is centred.
  - Over the window: the cover flips with `flipLeaf(tl, ctx, cover, 0, LEAF_COUNT + 1, start + len*0.15, len*0.7)`, the book eases from `xPercent:-25` to `0`, and the camera scales to `1`.
  - The h1 caption fades out in the last 20%.
- **Phones.** `ctx.mobile` keeps the book at a single-page width (the right page fills `92vw`). Turned leaves fade their back face to opacity 0 past −150°, since there is no left page to show.

- [ ] **Step 1: Build `tale.ts`** with the exact text from `public/sample/sample.json` (chunk index 1, after the "HANS CHRISTIAN ANDERSEN" and "(Version by…)" lines).
- [ ] **Step 2: Build Book3D + pages** to the requirements above.
- [ ] **Step 3: Write the `open` builder** and register it in `BUILDERS`.
- [ ] **Step 4: `npm run typecheck`.**
- [ ] **Step 5: Controller browser review gate.** The controller opens localhost:3000 (signed out) and scrubs beat 1 at desktop and at 375px. The cover must swing with visible thickness and shading, with no z-fighting and no flicker in Chrome or Safari. If not approved, revise before Task 6.
- [ ] **Step 6: Commit** `feat(film): add the 3D book and its opening`

---

### Task 6: Beats 2–3: EPUB unzips into the spine; contents jumps to the chapter

**Model hint:** standard.

**Files:**
- Modify: `components/landing/film/book/pages.tsx` (contents page), `Book3D.tsx` (EPUB tile layer), `beats/book.ts`, `beats/index.ts`

**Requirements:**

- **Beat 2 `epub`:**
  - `[data-film="epub"]` is a 120×150 tile (`--stage-ground-sunk`, a 1px `--stage-rule` border, "EPUB" in Archivo bold, and a zip-tooth stripe down its left edge drawn with a repeating gradient).
  - It enters from `y:-60svh, rotation:-8` and lands on the open right page with `ease:'back.out(1.4)'` in the first 30% of the window.
  - In 30–45%, its zip stripe "opens": `scaleY 1→0` from the top, and the tile splits into two halves (`xPercent ±18`, `opacity →0`).
  - In 40–85%, five `epub-sheet-<n>` sheets (thin paper rectangles, each with a faint heading line) fly out from the tile on staggered arcs (`x`, `y`, `rotation`) and land flush into the spine, scaling to `0.2` and fading as they "bind". Stagger by 0.06 of the window.
- **Beat 3 `contents`:**
  - Flip leaf 0 (the title page), showing the contents page on leaf 1's front: "Contents", then "The Real Princess … 1" as `toc-entry` and "The Emperor's New Clothes … 9" greyed in `--stage-ink-soft`. Both are the sample's real chapter titles; only the first is narrated in this film.
  - Over 20–55%, a highlight bar (`--stage-accent` at 18%) grows under `toc-entry` (`scaleX 0→1`, origin left).
  - Over 55–100%, flip leaf 1 (`flipLeaf`), revealing the chapter opening.
- **Stills:** FilmStill gains `<Book3D still="epub" />` and `<Book3D still="contents" />` in those beats' `<li>`, at a small size (`max-w-md`), with `aria-hidden`.

- [ ] **Step 1: Implement both builders and the markup.**
- [ ] **Step 2: `npm run typecheck`.**
- [ ] **Step 3: Controller browser review** (scrub beats 2–3 forwards AND backwards; scrubbing back must reverse cleanly).
- [ ] **Step 4: Commit** `feat(film): unzip the epub into the book, jump to the chapter`

---

### Task 7: Beats 4–5: printing and the read-along page pull

**Model hint:** most capable (opus).

**Files:**
- Modify: `book/pages.tsx` (chapter pages), `beats/book.ts`, `beats/index.ts`

**Requirements:**

- **Pages.**
  - Leaf 1's back and leaf 2's front form the chapter-opening spread: the drop-cap "T" (Literata, 3 lines tall, `--stage-accent`) and `TALE.paragraphs` split across the two pages as `para-<n>`.
  - The read-along sentence (`TALE.readAlong`) sits on the right page as one `<p>`, with each word a `<span data-film="word-<n>">`. Spaces live outside the spans (an earlier bug: spaces inside the spans ran the underlines together).
  - `[data-film="underline"]` is a 2px bar in `--stage-accent`, absolutely positioned in the paragraph's coordinate space.
- **Beat 4 `print`:**
  - Every `para-<n>` starts at `clip-path: inset(0 100% 0 0)` and `opacity .25`, and reveals left to right in sequence across 0–90% of the window (`clip-path` → `inset(0 0 0 0)`, opacity → 1).
  - Each reveal is led by a short "ink pulse": an 8px-tall `--stage-accent` gradient sweep at the reveal edge, which fades out.
  - The read-along paragraph's reveal begins at 35%, and the underline appears under its first word at 45%, before the remaining paragraphs finish. That is the "listen before it finishes" claim, shown.
  - `clip-path` is allowed here (an exception to the transform/opacity rule). It is cheap on small text boxes; state this in a code comment.
- **Beat 5 `readalong`:**
  - Words step one at a time across 0–75%. For each word, measure `offsetLeft`, `offsetTop` and `offsetWidth` once at build time, relative to the paragraph, and set the underline's `x`, `y` and `width` in a `tl.to(underline, {x, y, width, duration: step, ease: 'power2.inOut'})` chain.
  - The sentence's own colour goes `--stage-ink-soft` → `--stage-ink` while active; the neighbouring paragraphs dim to `opacity .55`.
  - At 75–100%, when the underline reaches the last word, it does not stop: it stretches to the page's fore-edge (`width` to the edge), and the leaf flips over in the same motion (`flipLeaf` for leaf 2 starting at 78%). The underline rides the turning leaf, because it is a child of that leaf.
  - Measurements are taken on build and again on ScrollTrigger refresh (`ScrollTrigger.addEventListener('refreshInit', …)`), so resizes stay correct.
- **Stills:** the `print` still is the spread fully printed; the `readalong` still has one word underlined.

- [ ] **Step 1: Implement.** **Step 2: typecheck.** **Step 3: Controller browser review** (desktop + 375px, all four starting grounds). **Step 4: Commit** `feat(film): print the chapter and pull the page with the underline`

---

### Task 8: Beats 6–7: speed riffle and the cast list

**Model hint:** standard.

**Files:**
- Create: `components/landing/film/book/CastList.tsx`
- Test: `components/landing/film/book/__tests__/CastList.test.tsx`
- Modify: `book/pages.tsx`, `beats/book.ts`, `beats/index.ts`

**Interfaces:**
- Consumes: `useVoiceSample` (Task 3), `KOKORO_VOICES`
- Produces: `<CastList />`: interactive, `pointer-events: auto` even inside the stage.

**Requirements:**

- **Beat 6 `speed`:**
  - A `speed-dial` sits on the left page: a 120px semicircle gauge in `--stage-rule` with tick labels 0.75× 1× 1.25× 1.5× 2× (the real `PLAYBACK_SPEEDS`), and a `speed-needle` rotating from the 0.75× tick to the 2× tick across 0–70%.
  - A `pitch-line` (an SVG wave of fixed wavelength, 1.5px `--stage-ink`) sits beside the dial and does **not** change.
  - Meanwhile leaves 3, 4 and 5 riffle: each `flipLeaf` gets a shorter duration than the last (0.22, 0.15, 0.10 of the window), so the turning visibly speeds up with the needle.
  - The last flip lands on the cast spread at 100%.
- **Beat 7 `cast` (CastList):**
  - The spread is set like a play's *Dramatis Personae*: the title "The Cast" in Literata small caps, then one row per voice in `KOKORO_VOICES`. Each row has the name (Literata italic), its accent (American/British from the id prefix, as Archivo 10px caps), a dotted leader, and a `<button>` named `Hear ${name} read this line`. The line itself is "There was once a Prince who wanted to marry a Princess."
  - Each row is `cast-line-<id>`. The active row shows the `eq-bar` spans (reuse the markup from `components/player/VoiceAudition.tsx`), plus a waveform underline.
  - All 28 rows can't fit, so the spread shows two columns of 7 rows per page (28 in all). On phones, one column with an inner scroll area that is `overscroll-behavior: contain`, `tabIndex=0` and `role="region"` labelled "The cast".
  - Fore-edge ribbon tabs `cast-tab-all|american|british` filter the rows. They are real buttons with `aria-pressed`, and changing the filter stops playback.
  - Sample path: `/voices/kokoro/${id}.mp3`.
  - Animation: rows slide in from `x:12, opacity:0` with a 0.02 stagger in the first 30%. The ribbons drop in from `y:-20`.
- **The test** (spec test 4):

```tsx
// components/landing/film/book/__tests__/CastList.test.tsx
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { CastList } from '../CastList'
import { usePlayerStore } from '@/stores/playerStore'

beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  usePlayerStore.setState({ isPlaying: true })
})

describe('CastList', () => {
  it('plays the tapped voice reading the line, and pauses the book to do it', () => {
    render(<CastList />)
    fireEvent.click(screen.getByRole('button', { name: 'Hear Lewis read this line' }))
    const played = vi.mocked(HTMLMediaElement.prototype.play).mock.contexts[0] as HTMLAudioElement
    expect(played.src).toContain('/voices/kokoro/bm_lewis.mp3')
    expect(usePlayerStore.getState().isPlaying).toBe(false)
  })
})
```

- [ ] **Step 1: Write the test, run it (RED).** **Step 2: Implement CastList; GREEN; one mutation** (wrong src prefix → FAIL), revert, and confirm with `git diff`. **Step 3: Implement the beat 6–7 builders.** **Step 4: typecheck.** **Step 5: Controller browser review.** **Step 6: Commit** `feat(film): speed riffle and the cast list of voices`

---

### Task 9: Beats 8–9: highlights, notes, and the MP3 export

**Model hint:** standard.

**Files:** `book/pages.tsx`, `beats/book.ts`, `beats/index.ts`

**Requirements:**

- **Beat 8 `marks`:**
  - Flip to the marginalia spread (leaf 5). A passage of `TALE.paragraphs[3]` is marked by a `highlighter` bar (`--color-mark-yellow` background, `mix-blend-mode: multiply` on light grounds and `screen` on Ink). It is clipped `inset(0 100% 0 0)` → `inset(0 0 0 0)` over 0–35%.
  - At 35–60%, five `mark-tab-<yellow|green|blue|pink|purple>` tabs fan out from the highlighter's end to the fore-edge (`x`/`y`/`rotation` stagger), using the `--color-mark-*` and `--color-mark-*-line` tokens.
  - At 60–100%, the pink tab opens a `note`: a margin note in Literata italic, rotated −2°, with a hairline leader to the passage. Text: "She felt the pea. Remember this."
- **Beat 9 `export`:**
  - Flip to the export spread (leaf 6). Over 0–50%, three `ribbon-<n>` silk ribbons (2px wide, 60% height, in `--stage-accent`, `--color-mark-pink-line` and `--color-mark-green-line`) slide out of the spine (`y` from inside the book, `scaleY 0→1`).
  - Over 50–100%, they lay down horizontally onto an `mp3` tile ("The Real Princess.mp3", "64 kbps · chapters", Archivo) as `mp3-marker-<n>` notches on a thin timeline bar. Do this by tweening each ribbon to its marker's measured position, `rotation: 90`, `scaleY` to the marker height.
  - The 64 kbps figure is real (`lib/audio/mp3.ts` `DEFAULT_KBPS`).
- **Stills** for both beats.

- [ ] **Step 1: Implement.** **Step 2: typecheck.** **Step 3: Controller browser review on Paper and Ink** (blend modes). **Step 4: Commit** `feat(film): highlights, notes, and chapters into one mp3`

---

### Task 10: Beats 10–12: grounds, typography, sleep timer, and the ink line leaving the page

**Model hint:** most capable (opus).

**Files:** `book/pages.tsx`, `Book3D.tsx`, `beats/book.ts`, `beats/index.ts`

**Requirements:**

- **Beat 10 `grounds`:**
  - Leaves 7–10 flip in quick succession (four flips across 0–85%). Each leaf's *back* face is painted in a ground's literal palette from `PALETTES` (`underside-light`, `-newsprint`, `-warm`, `-dark`), with the ground's name set in Archivo caps and the "Aa" specimen in its ink.
  - As each leaf lands, `stageColours(...)` tweens the stage to that ground over that flip's duration. The stage follows the pages: Paper → Newsprint → Warm → Ink.
  - Then, over 85–100%, it settles back to **Warm** (the desk scene opens at dusk, in Warm). Never touch `data-theme`.
- **Beat 11 `type`:**
  - On the typography spread, the paragraph sits in two stacked copies, `type-literata` (visible) and `type-hyperlegible` (`font-family: var(--font-hyperlegible)`, opacity 0).
  - Over 0–60%, crossfade them, with a vertical wipe (`clip-path inset` top → bottom) so it reads as a type change, not a fade.
  - Over 60–100%, scale the Hyperlegible copy from 1 to 1.12 with `transform-origin: top left`, labelled with the real size names from `READING_SIZES` (read the keys in `lib/reading-settings.ts`, e.g. "Standard → Large").
  - Atkinson Hyperlegible is `preload:false` in `app/layout.tsx`, so it may not be loaded. Load it on demand: `document.fonts.load('16px "Atkinson Hyperlegible Next"')` in the builder; check the actual `font-family` name via `getComputedStyle` of an element using `var(--font-hyperlegible)`.
- **Beat 12 `sleep`:**
  - On the sleep spread, a `moon-dial` (a crescent and a 12-tick dial in `--stage-ink-soft`) has a `moon-needle` sweeping to the "End of chapter" tick over 0–30%.
  - Over 30–55%, the `sleep-ribbon` (`--stage-accent`, 2px) slides down the page to the chapter's last line, which is marked "— end of chapter —".
  - Over 40–70%, the stage dims: `stageColours` to a version of Warm with ground darkened 18% and ink softened. Compute it with a small `mix()` helper in `palettes.ts`, which is pure (two hex colours and a fraction) and needs no test.
  - Over 60–100%, the ribbon continues off the bottom of the page as **the ink line**. It becomes an SVG path, `[data-film="desk-line"]`, which is created by Task 11; this beat only extends the ribbon to the page bottom edge and hands off. Meanwhile the camera pulls back (`scale 1 → 0.35`, `y` up), and the book shrinks toward the area where the desk scene's laptop screen will be. This position is coordinated with Task 11 via the shared constant `LAPTOP_SCREEN_RECT` (exported from `scenes/DeskScene.tsx` as `{x,y,w,h}` in the camera's percentage coordinates). In this task, define the constant in `beats/shared.ts` as `{ x: 50, y: 46, w: 26, h: 17 }`; Task 11 moves it into DeskScene and must keep the values.
- **Stills** for all three beats.

- [ ] **Step 1: Implement.** **Step 2: typecheck.** **Step 3: Controller browser review** at all four starting grounds: the stage's own colours must change while the nav (outside the stage) keeps the visitor's ground. **Step 4: Impeccable craft pass for Setting 1** (beats 1–12), as described in Task 11 Step 6. **Step 5: Commit** `feat(film): grounds, typography and the sleep timer`

---

### Task 11: The ink line and the desk (beats 13–14)

**Model hint:** most capable (opus). This is art.

**Files:**
- Create: `components/landing/film/scenes/inkLine.ts`, `scenes/DeskScene.tsx`, `scenes/LaptopScreen.tsx`
- Create: `components/landing/film/beats/desk.ts`; modify `beats/index.ts`
- Reference (not shipped): composition sketches may be generated with `agy --model gemini-3.8-flash-high` into `.superpowers/generated-images/landing-film/` (git-ignored). Prompt for a 16:9 *line drawing* of a man at a desk, seen from behind and to the side, with a laptop, a desk lamp and a window at dusk.

**Interfaces:**
- Produces (inkLine.ts):

```ts
/** Sets dasharray/offset so the path is invisible and ready to draw; returns its length. */
export function primeStroke(path: SVGGeometryElement): number
/** Draws paths on in sequence; each path's share of `dur` is proportional to its length. */
export function drawOn(tl: gsap.core.Timeline, paths: SVGGeometryElement[], at: number, dur: number): void
/** Un-draws `from` (forward, dashoffset 0 → -len) while drawing `to` on, overlapping by `overlap` (0..1). */
export function redraw(tl: gsap.core.Timeline, from: SVGGeometryElement[], to: SVGGeometryElement[], at: number, dur: number, overlap?: number): void
```

**Requirements:**

- **DeskScene (SVG).**
  - The `viewBox` is `0 0 1600 900` on desktop and `0 0 900 1600` on phones (two `<svg>` children, toggled by CSS at 768px).
  - Strokes are 1.5px, `vector-effect: non-scaling-stroke`, `stroke-linecap: round`, in `--stage-ink`.
  - Fills are flat washes in `--stage-ground-sunk` / `--stage-rule` at 0 opacity, fading in after their outline completes.
  - Content:
    - a table;
    - a person seen from behind and to the side, simplified, with no face detail;
    - a laptop with its `laptop-screen` area positioned exactly at `LAPTOP_SCREEN_RECT`;
    - a desk lamp (`desk-lamp` group, plus a soft cone of `--stage-accent` at 8% opacity);
    - a window with `window-sky` (a rect filled with `--stage-ground-sunk`, which the stage colours darken).
  - Poses: `figure-sit` (typing), `figure-stand` (rising, keys in hand) and `figure-walk` (one stride, mid-exit right). Each pose is its own group of paths. Only `figure-sit` is drawn initially.
  - The whole scene's first path is `desk-line`. It starts at the bottom-centre of where the book's page ended (the hand-off from beat 12) and runs into the table's edge, so the line visibly *becomes* the drawing.
- **LaptopScreen (live HTML)**, overlaid on `laptop-screen` and sized by `LAPTOP_SCREEN_RECT`. It is a miniature of the book page in the app: the title "Two Fairy Tales", a chapter list with a progress rule under each chapter title, and a "Generating · 3 of 14 passages" line that counts up. Archivo 9–11px, tokens only, `aria-hidden`.
- **Beat 13 `desk`:**
  - Over 0–10%, the book (scaled into `LAPTOP_SCREEN_RECT` by beat 12) crossfades into LaptopScreen.
  - Over 0–55%, `drawOn` the whole scene in order: desk-line, table, laptop, figure-sit, lamp, window. Fills fade in 0.2 after each outline.
  - Over 30–100%, the progress rules fill chapter by chapter, and the passage count runs from 1 to `TALE.passages` ("Generating · 1 of 4 passages" → "4 of 4"), the trimmed tale's real count. On completion a tick draws on.
- **Beat 14 `leave`:**
  - Over 0–25%, `laptop-lid` rotates closed: a `scaleY` on the screen group, with origin at the hinge.
  - Over 20–75%, `redraw(figure-sit → figure-stand)`, then `redraw(figure-stand → figure-walk)`, with the walk group translating `x +30%` to exit right.
  - Over 0–100%, `stageColours` goes from the dimmed Warm to `PALETTES.dark`, and `window-sky` darkens to `--stage-ground`, so night falls.
  - Over 80–100%, the lamp cone fades to 0.
  - On phones, the camera crops to the figure and laptop (`viewBox` per breakpoint).
- **Stills:** FilmStill shows the desk at the end of beat 13 (still lines fully drawn, progress complete) and beat 14 (night, empty chair).

- [ ] **Step 1: Write the inkLine helpers.** No test is required (the spec lists none); typecheck only.
- [ ] **Step 2: Draw DeskScene.** Keep the paths hand-authored and economical (≤ 40 KB). Optimise with `npx svgo --multipass` only if it preserves the `data-film` attributes (use `--config` with `removeUnknownsAndDefaults: false`, `cleanupIds: false`).
- [ ] **Step 3: LaptopScreen.** **Step 4: Builders for beats 13 and 14.** **Step 5: typecheck.**
- [ ] **Step 6: Controller browser review plus the impeccable craft pass.** The controller loads the `impeccable` skill's animate/polish guidance and runs its finish reviewer against spec §5 for Setting 2 (draw-on pacing, pose redraws, line weight, colour shift). The spec wins on conflicts. Fixes go back to this task's implementer.
- [ ] **Step 7: Commit** `feat(film): draw the desk scene with the ink line`

---

### Task 12: The car (beats 15–16)

**Model hint:** most capable (opus). This is art.

**Files:**
- Create: `scenes/CarScene.tsx`, `scenes/PhoneScreen.tsx`, `beats/car.ts`; modify `beats/index.ts`
- Reference sketches via agy are allowed, as in Task 11. Prompt: line drawing, view from the back seat centre of a car at night, the two front seats, a driver's shoulder, the dashboard with a small infotainment screen, a phone in a vent holder, and the windscreen with the road.

**Requirements:**

- **CarScene (SVG)** has the same line rules as DeskScene, coloured by the stage variables (now Ink). Two compositions share one SVG:
  - **Shot A (beat 15)**, over the driver's shoulder: the driver's shoulder and arm, and `phone-hand` (a phone held in hand, its screen area live HTML via PhoneScreen).
  - **Shot B (beat 16)**, from the back-seat centre: both front seats as silhouettes, the dashboard, `dash-screen` (a small rounded rect), `phone-mount` with the phone in it, and the windscreen with `road-line` (a dashed centre line in perspective, `stroke-dasharray` animated).
  - The camera moves between the shots with `camera` `x`/`y`/`scale`, not cuts.
- **PhoneScreen (live HTML)** is a phone-sized replica of the landing PlayerBar:
  - the cover square (`--stage-accent` with "TP" initials, since the sample has no cover);
  - "The Real Princess", with "Hans Christian Andersen" below;
  - a scrubber, play/pause, ±15 s and chapter buttons (visual only, `aria-hidden`), and "Two Fairy Tales" as the library row it came from.
- **Beat 15 `phone`:**
  - The first 0–15% is the bridge: the walking figure's last line from beat 14 continues off-frame and draws the car door frame, then the seats (`drawOn` across 0–40%).
  - Over 40–70%, PhoneScreen shows the library, with "Two Fairy Tales" highlighted (it is already there).
  - At 70–85%, a tap ripple appears on the play button, and the screen switches to the player.
  - Over 85–100%, the arm moves the phone toward the mount (`x`/`y`/`rotation` of `phone-hand`).
- **Beat 16 `dash`:**
  - Over 0–35%, the camera moves to shot B, and the phone settles into `phone-mount`. `road-line` dashes start running (`strokeDashoffset` tween, repeating linearly with scroll).
  - Over 35–100%, `dash-screen` shows `dash-title`: live HTML "The Real Princess — Hans Christian Andersen · Two Fairy Tales", scrolling right → left inside an overflow-hidden box (`x` from 100% to −100% of its width, twice across the window).
  - This is only true because Media Session (separate plan) publishes title, artist and album.
- **Stills** for both beats.
- **Fallback (spec §5):** if, at the review gate, the line-art road through the windscreen reads as thin, generate one painted night-road plate with `agy --model gemini-3.8-flash-high` (≤ 120 KB WebP, saved to `public/film/night-road.webp`, committed) and place it behind the windscreen paths only. Decide at the gate, not before.

- [ ] **Step 1: Draw CarScene (both shots).** **Step 2: PhoneScreen.** **Step 3: Builders for beats 15–16.** **Step 4: typecheck.** **Step 5: Controller browser review plus the impeccable craft pass** for Setting 3, as in Task 11. **Step 6: Commit** `feat(film): the car scene, the phone and the dashboard`

---

### Task 13: Beat 17: phone full screen, laptop beside it, dissolve into the demo

**Model hint:** standard.

**Files:** `beats/car.ts`, `scenes/PhoneScreen.tsx` (a `full` state), `Film.tsx` (the `laptop-final` element), `beats/index.ts`

**Requirements:**

- Over 0–35%, the camera pans to the phone and scales until the phone screen fills the viewport (compute the scale from the phone screen's measured rect against the stage: `scale = min(stageW/w, stageH/h)`). PhoneScreen switches to its `full` layout (a larger player with the sentence "He traveled all over the world to find a real one." shown as now-playing text). Nobody is driving in this frame; the car is gone.
- Over 35–60%, zoom out to `scale 0.55`, with the phone at 38% from the left.
- Over 45–75%, `laptop-final` (a clean line-art laptop whose screen is a live miniature of the reader page, with the same sentence underlined) slides in from the right to sit beside the phone, at 62%.
- Over 75–100%, the scene's line art fades, and the two devices' screens crossfade to `--color-ground-sunk`, matching the demo section's background. The stage colours return from Ink to the visitor's palette (`readCurrentPalette()` captured at boot), so the pin's release is seamless into `#hear-it`. The last caption stays until 95%.
- Stills: the phone and laptop side by side.

- [ ] **Step 1: Implement.** **Step 2: typecheck.** **Step 3: Controller browser review** (the release into `#hear-it` at desktop and 375px must have no jump). **Step 4: Commit** `feat(film): end on the phone and laptop, into the demo`

---

### Task 14: Retire the old sections, wire the page, phones and performance pass

**Model hint:** standard.

**Files:**
- Delete: `components/landing/LandingHero.tsx`, `SpecimenSentence.tsx`, `LandingGroundSwitcher.tsx`, `LandingMarquee.tsx`, `MarqueeFrame.tsx`, `LandingFeatureTour.tsx`, `LandingVoiceMatrix.tsx`, and their tests in `components/landing/__tests__/` (`LandingHero`, `LandingMarquee`, `LandingFeatureTour`, `LandingVoiceMatrix`)
- Modify: `app/globals.css`: remove the `.marquee*` and `.tour-step` rules and their reduced-motion overrides, along with `m-marquee`, `m-tour-step` and any keyframes no longer referenced (`git grep` each before removing)
- Modify: `app/page.tsx`: `<main>` becomes `<Film />`, `{sample ? <LandingDemo sample={firstTale(sample)} /> : null}`, `<LandingTechSpecs />`, `<LandingFaq />`, `<LandingFooterCta />`
- Modify: `components/landing/LandingNav.tsx`: center links become "How it works" (`#film`), "Demo" (`#hear-it`, only when hasSample) and "FAQ" (`#faq`)
- Modify: `components/chrome/ThemeToggle.tsx`: remove the `compact` prop variant if nothing uses it after the deletions (`git grep "compact"` first)
- Modify: `app/__tests__/landing-page.test.tsx`: assert the new composition

**Requirements:**

- **Integration test.** Rewrite the composition test to assert:
  - one `h1` with the film's headline;
  - the region named "How it works";
  - the "Skip the film" link to `#hear-it`;
  - the comparison table, the "Frequently asked questions" h2 and the footer's "Start with your own book" link (the hero that carried the second one is gone);
  - the two JSON-LD scripts.

  Keep the two existing tests. Mock `@/components/landing/film/Film` only if jsdom cannot render it. It should render, since GSAP boots in an effect after reduced-motion detection, so stub `matchMedia` to `matches: true` in the test (reduced motion: no GSAP).
- **Phones.** Walk all 17 beats at 375×812 and fix overflow, clipping and illegible captions. Captions use `text-xl` on phones, over a scrim (`--stage-ground` at 70% behind the caption block) when over scenes.
- **Performance.** In Chrome, record a Performance trace scrolling the whole film at 4× CPU throttle. Fix any long frame over 50 ms (common causes: layout reads inside `onUpdate`, too many simultaneously animated elements, or a missing `will-change` on the camera only during its moves). Check the film's JS: `npm run build:verify` prints the `/` First Load JS; the delta against `main` must be ≤ 90 KB gzipped.
- **Accessibility pass:**
  - keyboard order: nav → "Skip the film" → rail → cast-list controls → the rest of the page;
  - reduced motion (DevTools rendering emulation) shows FilmStill with all stills;
  - no-JS (disable JS) shows FilmStill.

- [ ] **Step 1: Deletions and page wiring.** **Step 2: Rewrite the integration test** (RED against the old composition, then GREEN). **Step 3: Phones pass.** **Step 4: Performance pass.** **Step 5: a11y pass.**
- [ ] **Step 6: Full gate, once:** `npm run verify` (exit 0).
- [ ] **Step 7: Commit** `feat(landing): replace the old sections with the film`

---

## Execution notes for the controller

- Media Session ships first as its own branch and PR (`feat/media-session`), from `docs/superpowers/plans/2026-10-05-media-session.md`.
- Tasks 5, 7, 10, 11 and 12 are art and motion. Dispatch them on the most capable model and review them in the browser before moving on; each has a controller review gate. Scrub forwards *and* backwards: a scrubbed film must reverse cleanly.
- The owner verifies UI in their own Chrome via the claude-in-chrome tools when signed in. The landing page renders only signed out, so use the built-in browser pane for it and say so.
- After Task 14: final whole-branch review, then one fix wave, PR, a 4-minute CI wait, merge, and a deploy check (the owner's standing rules).

---

## Amendment (2026-10-06), per spec §14

**Changes to existing tasks:**

- **Task 13 (beat 17):** the phone and laptop pair resolves into the
  `#highlights` section's heading "Get the highlights." It no longer
  dissolves into `#hear-it`. The final frame's background matches the
  highlights section's.
- **Task 14:**
  - Also delete `components/landing/LandingDemo.tsx`, and its import and use
    in `app/page.tsx`.
  - Remove `firstTale` from `lib/sample.ts` and its test if nothing else uses
    it (`git grep firstTale`).
  - The nav's centre links become "How it works" (`#film`), "Highlights"
    (`#highlights`) and "FAQ" (`#faq`).
  - The film's "Skip the film" points to `#highlights` and no longer needs
    `hasSample`. The "Hear a page" panel renders only when the sample bundle
    exists.
  - The integration test asserts the highlights region instead of the demo.
- **MotionPathPlugin** may be used by Tasks 11–13. It is lazy-loaded with
  gsap and ScrollTrigger and registered in Film.tsx's boot.

### Task 15: "Get the highlights" loop

**Model hint:** most capable (opus); it is art and interaction.

**Files:**
- Create: `components/landing/highlights/Highlights.tsx` (client),
  `highlights/panels.tsx` (panel content and illustrations),
  `highlights/loop.ts` (the GSAP `horizontalLoop` helper, adapted and typed),
  `highlights/HearAPage.tsx` (client)
- Test: `components/landing/highlights/__tests__/Highlights.test.tsx`
- Modify: `app/page.tsx` (render `<Highlights hasSample={sample !== null} />`
  right after `<Film />`)

**Requirements:**

- **Section.** `<section id="highlights" aria-labelledby>` with the h2 "Get
  the highlights." (Archivo) and one line under it.
- **Panels.** One panel per item in spec §14, with true copy (§10). Each
  panel is about 340×420 on desktop and 78vw on phones, with a quiet ink-line
  SVG illustration that loops gently (CSS or a small GSAP timeline, paused
  when off-screen or reduced-motion). Panels use the stage tokens of the
  visitor's ground.
- **Loop.**
  - GSAP `horizontalLoop` (see GSAP's helper-functions docs) with
    `repeat: -1`, a slow drift (about 40 px/s), and `paused` on hover and
    focus-within.
  - Draggable + InertiaPlugin for drag and flick on desktop and touch. Both
    are lazy-loaded via `Promise.all([import('gsap'), import('gsap/Draggable'),
    import('gsap/InertiaPlugin')])`, never imported statically.
  - Previous/next buttons call `loop.previous()` and `loop.next()`, and the
    arrow keys do the same when the loop has focus.
  - A visible pause/play `<button aria-pressed>` with a focus ring.
- **Accessibility.** The visible panels are a `role="list"`. The loop's
  clone panels are `aria-hidden` and `inert`. A live region announces the
  current panel's headline on prev/next only, never on auto-drift.
- **Reduced motion / no-JS:** a static wrapping CSS grid of the same panels
  (no clones, no drift). This is CSS-driven with the same `.js` +
  `prefers-reduced-motion` pattern as the film.
- **"Hear a page" panel (`HearAPage.tsx`):**
  - Shows three lines of `/sample/audio/1.mp3`'s text ("There was once a
    Prince…"). Read the chunk text and duration from the sample bundle
    passed in as props, not from fetch.
  - A play button plays the clip, and the sentence lights while an underline
    moves by the character-proportional estimate. It stops at about 15 s or
    at the end of the third line.
  - It pauses the book store, stops on unmount, and stops when the panel
    leaves the viewport (IntersectionObserver).
  - Copy: "Hear a page." / "Real narration from the sample, read along as
    it plays." Nothing claims exact word timing.
- **Test** (one): reduced motion renders the static grid with every panel's
  headline and no clones. With motion stubbed, the pause button toggles
  `aria-pressed`. Mutation-check it.
- **Browser gate** (controller): drag, flick, keyboard, pause and Hear a
  page, at desktop and 375px, on Paper and Ink.
- **Commit:** `feat(landing): get the highlights loop`

### Task 16: The shelf, an infinite slider of real Gutenberg books

**Model hint:** standard (sonnet). It reuses Task 15's loop helper.

**Source:** nine EPUBs supplied by the owner in
`.superpowers/shelf-epubs/` (git-ignored, never committed), named
`pg<gutenbergId>-images-3.epub`:
- 103 *Around the World in Eighty Days* (Verne)
- 1342 *Pride and Prejudice* (Austen)
- 1514 *A Midsummer Night's Dream* (Shakespeare)
- 1727 *The Odyssey* (Homer, tr. Butler)
- 215 *The Call of the Wild* (London)
- 2591 *Grimms' Fairy Tales*
- 3011 *The Lady of the Lake* (Scott)
- 67979 *The Blue Castle* (Montgomery)
- 831 *Four Arthurian Romances* (Chrétien de Troyes)

**Files:**
- Create: `scripts/build-shelf.mts`, a one-off script. It reads each EPUB's
  OPF (title, creator) and extracts the cover (the manifest item with
  `properties="cover-image"`, or the `meta name="cover"` id). It resizes
  the cover to 600px tall and writes `public/shelf/<id>.jpg` (mozjpeg/sharp
  quality around 72, ≤ 70 KB each). It also writes
  `components/landing/shelf/books.ts`. Use `sharp` if it is already a
  dependency (Next ships it); otherwise use `sips` on macOS. The script is
  committed so the shelf can be rebuilt; the EPUBs are not.
- Create: `components/landing/shelf/books.ts` (generated, then hand-checked):
  `SHELF: { id: number; title: string; author: string; year: number; genre: string; cover: string }[]`.
  - Clean the titles: "The Odyssey", "Four Arthurian Romances", "The Call
    of the Wild", "The Blue Castle".
  - Authors read naturally: "Chrétien de Troyes", "Jacob & Wilhelm Grimm",
    "Homer (trans. Samuel Butler)".
  - `year` is the original publication year. Verify each one from the book's
    Gutenberg page via WebFetch (`https://www.gutenberg.org/ebooks/<id>`) or
    a reliable reference, and write the source in a comment.
  - `genre`: Adventure, Romance, Drama, Epic, Nature & adventure, Fairy
    tales, Poetry, Romance, Arthurian legend.
- Create: `components/landing/shelf/Shelf.tsx` (client) and
  `shelf/BookCard.tsx`
- Test: `components/landing/shelf/__tests__/Shelf.test.tsx`
- Modify: `app/page.tsx` (render `<Shelf />` after `<Highlights />`)

**Requirements:**

- **Section.** `<section id="shelf" aria-labelledby>`, h2 "Read along with
  any of these." and one line under it: "Nine of the 75,000 free books on
  Project Gutenberg. Bring any EPUB you own." Verify Gutenberg's current
  catalogue size on gutenberg.org and use the true rounded figure.
- **Card.**
  - The cover via `next/image` (static import or `src="/shelf/<id>.jpg"`
    with width/height, `sizes` set, lazy-loaded) at a 2:3 aspect, about
    200px wide on desktop and 42vw on phones. A real book feel: 2px radius,
    a subtle spine shading gradient on the left edge, and a soft shadow.
  - Under the cover: the title (Literata), the author (Archivo, ink-soft) and
    a small genre/year line.
  - The whole card is a link to `https://www.gutenberg.org/ebooks/<id>`
    (`target="_blank" rel="noopener"`), with the accessible name "Title by
    Author on Project Gutenberg (opens in a new tab)" and a focus ring.
- **Loop.** Reuse `components/landing/highlights/loop.ts`, drifting the
  *opposite* direction to the highlights and slower (about 25 px/s).
  - Drag and flick, pause on hover and focus-within, and a visible
    pause/play button.
  - Clones are `aria-hidden` and `inert` (clone links must not be
    focusable).
  - Reduced motion / no-JS: a static horizontally scrollable row (or wrap
    grid) of the nine.
- **Honesty:**
  - The covers come from the Gutenberg EPUBs themselves. Old cloth bindings
    are public domain, and Gutenberg's own generated covers are free to use.
  - Add one line of small print under the section: "Covers and texts from
    Project Gutenberg." Link it to gutenberg.org.
- **Test** (one): the reduced-motion render lists nine links whose hrefs are
  the Gutenberg ebook URLs for the ids in `SHELF`, and no clones.
  Mutation-check it.
- **Budget:** covers total ≤ 600 KB on disk, served optimised by Next. No
  cover is loaded before the section nears the viewport.
- **Commit:** `feat(landing): the shelf of gutenberg books`
