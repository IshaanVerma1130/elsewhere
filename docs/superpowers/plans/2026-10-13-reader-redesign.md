# Reader Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild `/books/[id]` so that while reading only the text, a faint running head and a small player are on screen, with Contents, Notes, Themes & settings and Audio one click or tap away.

**Architecture:**
- The book page drops `TopBand`, the `SynthesisPanel` strip, the side `ChapterNav` column and Focus mode.
- A new `ReaderChrome` renders the running head, a desktop bar that hides while reading, and a phone menu button. Its panel state lives in a small Zustand store.
- The three panels reuse today's `ChapterNav`, `MarksIndex` and reading-settings code inside `Sheet`, which gains an anchored popover variant.
- The global `PlayerBar` becomes a pill that expands into a card, with a chapter scrubber and sentence skipping built on the existing `elapsedMsForChar`.
- Themes grow from four to six, plus an Auto light/dark pair.

**Tech Stack:** Next.js (app router), React 19, Zustand, Tailwind v4 tokens in `app/globals.css`, Drizzle + Postgres, Vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-10-13-reader-redesign-design.md`

## Global Constraints

- Work on branch `feat/reader-redesign` off the latest `main`. Never commit to `main`. One PR at the end.
- **No change to renditions, their keys or stored formats.** Existing audio must play without regeneration (memory: "audio survives updates").
- Every book, chapter, chunk and rendition query stays scoped by `userId`. Another user's row answers 404, never 403. `app/__tests__/auth-coverage.test.ts` must stay green.
- A `route.ts` exports only route handlers plus Next config exports.
- Migrations apply to **both** `DATABASE_URL` and `DATABASE_URL_TEST`. `drizzle-kit generate` prompts on renames, so add columns only; never rename.
- `.env` is never staged, printed or committed.
- **Commands:**
  - Never pipe a command whose exit status matters.
  - Use `npm run build:verify`, never `npm run build`.
  - `gh` is at `/opt/homebrew/bin/gh`.
  - `docker` is at `~/.docker/bin/docker`.
  - The app runs only on port 3000.
- **Tests:**
  - Few tests, each one able to fail when the decision it names is broken.
  - Mutate the code to see a test fail before keeping it.
  - A regression test names the bug in its title.
- Theme names and stored values: `light` (Paper), `warm`, `newsprint`, `dark` (Ink), `night`, `lamplight`.
- Reading values:
  - faces `literata | hyperlegible | source-serif | archivo`
  - leadings `tight 1.55 | standard 1.75 | loose 2`
  - margins `narrow | standard | wide` = max-width `72ch | 64ch | 56ch`
  - `justify` and `bold` booleans, default false
- Sentence "previous" restart window: **1500 ms**.

## Review Focus

1. **Voice changed in the Studio while a book plays.** With the player's voice picker gone, the player must still switch to the new voice's audio rather than keep playing the old one under the new name. Owned by Task 8.
2. **A stale browser tab saving reading settings.** A save from a tab that predates margins, justify and bold must not reset them to defaults. Owned by Task 3.
3. **Keyboard user tabbing into the hidden bar.** The bar must become visible while focus is in it, and never vanish from the tab order. Owned by Task 5.
4. **A dark-mode OS with Night or Lamplight chosen.** The `prefers-color-scheme: dark` block must not override the chosen theme. Owned by Task 2.
5. **"Next sentence" at the edge of the made audio** in a partly generated book. It must do nothing, never jump into silence. Owned by Task 1.

---

## File Structure

| File | Responsibility |
|---|---|
| `lib/player/sentence-skip.ts` (new) | Sentence start times and previous/next sentence targets. Pure. |
| `app/globals.css` | Token blocks for `night` and `lamplight`; dark-media exclusions; reader-chrome CSS. |
| `lib/theme.ts` | `Theme` union, `themeFromStorage`, Auto pair read/write, `resolveTheme`. |
| `app/layout.tsx` | Pre-paint script uses `resolveTheme`; Source Serif 4 font variable. |
| `components/chrome/ThemeToggle.tsx` | `CHOICES` gains the two themes; `useTheme` exported for the Aa panel. |
| `lib/reading-settings.ts` | New values, optional-on-save fields, `readingVars` for margins, justify, bold. |
| `lib/db/schema.ts`, `drizzle/00xx_*.sql` | Three new `user_settings` columns. |
| `lib/reading-settings-db.ts` | Read and save the new columns. |
| `stores/readerChromeStore.ts` (new) | Which panel is open; whether the bar is shown. |
| `components/chrome/Sheet.tsx` | `anchor?: 'left' \| 'right'`: a popover on md+, a bottom sheet below. |
| `hooks/useBarVisibility.ts` (new) | Pure reducer plus hook: when the bar shows or hides. |
| `components/reader/chrome/ReaderChrome.tsx` (new) | Running head, desktop bar, phone menu, ✕. |
| `components/reader/chrome/ContentsPanel.tsx` (new) | Contents panel, from `ContentsButton`. |
| `components/reader/chrome/NotesPanel.tsx` (new) | Notes panel, from `NotesButton`. |
| `components/reader/chrome/SettingsPanel.tsx` (new) | Aa panel and its Customise view, replacing `TypeSize`. |
| `components/player/PlayerBar.tsx` | Pill and card render; follows the store's voice; sentence skip; keys. |
| `components/player/ChapterScrubber.tsx` (new) | Plain chapter-span scrubber with played / made / not-made shades. |
| `components/synthesis/SynthesisPanel.tsx` | `strip={false}` mode: drawer and handle only; alerts move into the drawer. |
| `app/books/[id]/page.tsx` | New composition. |
| `components/tour/steps.ts`, `components/tour/Tour.tsx` | New reader tour; pins the bar while touring. |

Deleted at the end, once nothing imports them:
- `components/reader/ContentsButton.tsx`
- `components/reader/NotesButton.tsx`
- `components/reader/TypeSize.tsx`
- `components/reader/FocusMode.tsx`
- `components/chrome/HeadGenerate.tsx`
- `components/chrome/RunningChapter.tsx`
- `components/chrome/HeadReadingPosition.tsx`
- their tests

Keep any that another page still imports, and remove only the book-page uses (check with `grep -rn "<Name" app components`).

---

### Task 1: Sentence skipping (pure)

**Files:**
- Create: `lib/player/sentence-skip.ts`
- Test: `lib/player/__tests__/sentence-skip.test.ts`

**Interfaces:**
- Consumes:
  - `elapsedMsForChar(offsets, targetChar, durationMs, timings?)` from `lib/player/highlight.ts`
  - `Timeline`, `TimelineSlot` from `lib/player/timeline.ts`
  - `WordTiming = [charStart, charEnd, startMs]`
- Produces:
  - `RESTART_WINDOW_MS = 1500`
  - `sentenceStartsMs(slot: Pick<TimelineSlot, 'sentenceOffsets' | 'durationMs'>, timings: WordTiming[] | null): number[]`
  - `sentenceSkipTarget(timeline: Timeline, at: { chunkIndex: number; offsetMs: number }, dir: 1 | -1, timingsFor: (slot: TimelineSlot) => WordTiming[] | null): { chunkIndex: number; offsetMs: number } | null`

- [ ] **Step 1: Branch**

```bash
git switch main && git pull --ff-only && git switch -c feat/reader-redesign
```

- [ ] **Step 2: Write the failing tests**

```ts
// lib/player/__tests__/sentence-skip.test.ts
import { describe, it, expect } from 'vitest'
import { sentenceStartsMs, sentenceSkipTarget, RESTART_WINDOW_MS } from '../sentence-skip'
import { SEEK_LEAD_MS } from '../highlight'
import type { Timeline, TimelineSlot } from '../timeline'
import type { WordTiming } from '@/lib/read-along/word-timing'

// Three sentences of 10 characters each.
const offsets = [{ start: 0, end: 10 }, { start: 10, end: 20 }, { start: 20, end: 30 }]

function slot(i: number, startMs: number, generated = true): TimelineSlot {
  return {
    chunkIndex: i, chunkId: `c${i}`, chapterId: 'ch', startMs, durationMs: 3000,
    generated, failed: false, storageKey: generated ? `k${i}` : null, renditionId: null,
    textLength: 30, sentenceOffsets: offsets, hasTimings: false,
  }
}
const timeline = (slots: TimelineSlot[]): Timeline => ({ slots, totalMs: slots.length * 3000 })
const noTimings = () => null

describe('sentence starts', () => {
  it('apportions by characters when the rendition has no word timings', () => {
    expect(sentenceStartsMs(slot(0, 0), null)).toEqual([0, 1000, 2000])
  })

  it('uses the first word of each sentence, less the seek lead, when timings exist', () => {
    const timings: WordTiming[] = [[0, 4, 0], [10, 14, 1400], [20, 24, 2600]]
    expect(sentenceStartsMs(slot(0, 0), timings)).toEqual([0, 1400 - SEEK_LEAD_MS, 2600 - SEEK_LEAD_MS])
  })
})

describe('skipping by sentence', () => {
  const tl = timeline([slot(0, 0), slot(1, 3000)])

  it('goes to the next sentence in the same passage', () => {
    expect(sentenceSkipTarget(tl, { chunkIndex: 0, offsetMs: 200 }, 1, noTimings)).toEqual({ chunkIndex: 0, offsetMs: 1000 })
  })

  it('crosses into the next passage after the last sentence', () => {
    expect(sentenceSkipTarget(tl, { chunkIndex: 0, offsetMs: 2500 }, 1, noTimings)).toEqual({ chunkIndex: 1, offsetMs: 0 })
  })

  it('restarts the sentence when well into it, and goes back one when near its start', () => {
    const deep = 1000 + RESTART_WINDOW_MS - 400 // 1.1s into sentence 2: still inside the window
    expect(sentenceSkipTarget(tl, { chunkIndex: 0, offsetMs: deep }, -1, noTimings)).toEqual({ chunkIndex: 0, offsetMs: 0 })
    const tl2 = timeline([{ ...slot(0, 0), durationMs: 9000 }])
    // Sentence 2 starts at 3000 in a 9s passage; 2s into it is past the window.
    expect(sentenceSkipTarget(tl2, { chunkIndex: 0, offsetMs: 5000 }, -1, noTimings)).toEqual({ chunkIndex: 0, offsetMs: 3000 })
  })

  it('goes back into the previous passage’s last sentence from the first one', () => {
    expect(sentenceSkipTarget(tl, { chunkIndex: 1, offsetMs: 100 }, -1, noTimings)).toEqual({ chunkIndex: 0, offsetMs: 2000 })
  })

  // Review Focus 5: a partly made book must not skip into silence.
  it('does nothing past the edge of the made audio', () => {
    const partial = timeline([slot(0, 0), slot(1, 3000, false)])
    expect(sentenceSkipTarget(partial, { chunkIndex: 0, offsetMs: 2500 }, 1, noTimings)).toBeNull()
  })
})
```

- [ ] **Step 3: Run them to see them fail**

Run: `npx vitest run lib/player/__tests__/sentence-skip.test.ts`
Expected: FAIL. Cannot find module `../sentence-skip`.

- [ ] **Step 4: Implement**

```ts
// lib/player/sentence-skip.ts
import type { Timeline, TimelineSlot } from './timeline'
import { elapsedMsForChar } from './highlight'
import type { WordTiming } from '@/lib/read-along/word-timing'

/**
 * How far into a sentence "previous" still means "this one again". A CD
 * player's rule: a press just after a sentence begins goes back a whole
 * sentence; a press later on restarts the one being read.
 */
export const RESTART_WINDOW_MS = 1500

/**
 * When each sentence of a passage begins, in ms from the passage start.
 *
 * Built from elapsedMsForChar, the same map the reader uses to seek a
 * click, so a skip lands on exactly the sentence the highlight then
 * lights: word timings where the rendition has them, the character
 * estimate where it does not. Forced non-decreasing and anchored at 0,
 * because a timing lookup can land a sentence's first word a hair before
 * the previous one's when a heading has no words of its own.
 */
export function sentenceStartsMs(
  slot: Pick<TimelineSlot, 'sentenceOffsets' | 'durationMs'>,
  timings: WordTiming[] | null,
): number[] {
  const offsets = slot.sentenceOffsets
  if (offsets.length === 0) return [0]
  const starts = offsets.map((o) => elapsedMsForChar(offsets, o.start, slot.durationMs, timings))
  starts[0] = 0
  for (let i = 1; i < starts.length; i += 1) starts[i] = Math.max(starts[i], starts[i - 1])
  return starts
}

/**
 * Where "next sentence" or "previous sentence" goes from `at`, or null when
 * there is nowhere to go: the next passage has no audio yet, or this is the
 * very start of the book.
 */
export function sentenceSkipTarget(
  timeline: Timeline,
  at: { chunkIndex: number; offsetMs: number },
  dir: 1 | -1,
  timingsFor: (slot: TimelineSlot) => WordTiming[] | null,
): { chunkIndex: number; offsetMs: number } | null {
  const i = timeline.slots.findIndex((s) => s.chunkIndex === at.chunkIndex)
  if (i < 0) return null
  const slot = timeline.slots[i]
  const starts = sentenceStartsMs(slot, timingsFor(slot))

  if (dir === 1) {
    const next = starts.find((s) => s > at.offsetMs + 1)
    if (next !== undefined) return { chunkIndex: slot.chunkIndex, offsetMs: next }
    const after = timeline.slots[i + 1]
    return after?.generated ? { chunkIndex: after.chunkIndex, offsetMs: 0 } : null
  }

  let k = 0
  for (let j = 0; j < starts.length; j += 1) if (starts[j] <= at.offsetMs) k = j
  if (at.offsetMs - starts[k] > RESTART_WINDOW_MS) return { chunkIndex: slot.chunkIndex, offsetMs: starts[k] }
  if (k > 0) return { chunkIndex: slot.chunkIndex, offsetMs: starts[k - 1] }
  const before = timeline.slots[i - 1]
  if (!before?.generated) return { chunkIndex: slot.chunkIndex, offsetMs: 0 }
  const prev = sentenceStartsMs(before, timingsFor(before))
  return { chunkIndex: before.chunkIndex, offsetMs: prev[prev.length - 1] }
}
```

- [ ] **Step 5: Run the tests**

Run: `npx vitest run lib/player/__tests__/sentence-skip.test.ts`
Expected: PASS, 7 tests.

Then mutate and confirm the matching test fails:
- change `> RESTART_WINDOW_MS` to `>= 0`;
- drop `after?.generated`.

Revert both.

- [ ] **Step 6: Commit**

```bash
git add lib/player/sentence-skip.ts lib/player/__tests__/sentence-skip.test.ts
git commit -m "feat: skip narration by sentence, from the highlight's own map"
```

---

### Task 2: Night and Lamplight themes, and Auto

**Files:**
- Modify: `app/globals.css` (dark media selector ~line 96; add two blocks after the `newsprint` block ~line 262)
- Modify: `lib/theme.ts`
- Modify: `app/layout.tsx:88-97` (`THEME_INIT`)
- Modify: `components/chrome/ThemeToggle.tsx` (`CHOICES`, export `useTheme`, Auto-aware `choose`)
- Test: `app/__tests__/theme-tokens.test.ts`
- Test: `lib/__tests__/theme.test.ts` (create if absent)

**Interfaces:**
- Produces:
  - `type Theme = 'light' | 'dark' | 'warm' | 'newsprint' | 'night' | 'lamplight'`
  - `DARK_THEMES: readonly Theme[] = ['dark', 'night', 'lamplight']`
  - `type AutoPair = { light: Theme; dark: Theme }`
  - `autoPairFromStorage(v: string | null): AutoPair | null`
  - `resolveTheme(stored: Theme | null, pair: AutoPair | null, prefersDark: boolean): Theme | null`
  - `useTheme(): [Theme | null, (next: Theme) => void]` exported from ThemeToggle
  - `useAutoTheme(): [AutoPair | null, (pair: AutoPair | null) => void]` exported from ThemeToggle
- localStorage keys:
  - `theme`: an explicit choice; absent means Auto.
  - `theme-auto`: JSON `{ light, dark }`.

- [ ] **Step 1: Extend the token test to the new grounds (failing)**

In `app/__tests__/theme-tokens.test.ts`:
- Change the `Ground` type and `GROUNDS` to include `'night' | 'lamplight'`.
- In `a ground is a whole set`, iterate `['warm', 'newsprint', 'night', 'lamplight']`.
- In the media test, add the two new exclusions.
- In `steps away from its own ground`, treat `night` and `lamplight` like `dark` (luminance up):

```ts
    for (const which of ['dark', 'night', 'lamplight'] as const) {
      const t = tokens(which)
      expect(luminance(t['--ground-active']), which).toBeGreaterThan(luminance(t['--ground']))
    }
```

Also add, in the media test:

```ts
    // Review Focus 4: a dark OS must not paint ink tokens over a chosen night ground.
    expect(media![1]).toContain(':not([data-theme="night"])')
    expect(media![1]).toContain(':not([data-theme="lamplight"])')
```

- [ ] **Step 2: Run it to see it fail**

Run: `npx vitest run app/__tests__/theme-tokens.test.ts`
Expected: FAIL with `no night token block found`.

- [ ] **Step 3: Add the token blocks and exclusions**

Change the dark media selector to:

```css
  :root:not([data-theme="light"]):not([data-theme="warm"]):not([data-theme="newsprint"]):not([data-theme="night"]):not([data-theme="lamplight"]) {
```

After the `newsprint` block, add:

```css
/* Night: true black, for a phone in a dark room - an OLED panel switches
   those pixels off. The ink is a warm grey rather than white so the page
   does not glare, held at 7:1+ on the ground. Explicit-only. */
:root[data-theme="night"] {
  --ground: #000000;
  --ground-sunk: #0a0a09;
  --ink: #d9d4ca;
  --ink-soft: #a39d92;
  --ink-faint: #8c867b;
  --ink-dim: #a39d92;
  --rule: #26241f;
  --rule-strong: #3d3a33;

  --series-cut: #f0762e;
  --series-reading: #6ea3e8;
  --series-ready: #64b98c;
  --series-failed: #f26d8b;
  --series-paused: #c9a227;
  --series-finished: #b49ce8;

  --on-series: #000000;

  --mark-yellow: #463b14;
  --mark-green: #223b1b;
  --mark-blue: #1a2f4b;
  --mark-pink: #45202c;
  --mark-purple: #342548;
  --mark-yellow-line: #b98900;
  --mark-green-line: #3f8f57;
  --mark-blue-line: #2f6fb5;
  --mark-pink-line: #c2537a;
  --mark-purple-line: #7a5bbf;

  --selection: #232c37;

  --ground-active: #1c1a16;

  --focus: #6ea3e8;

  color-scheme: dark;
}

/* Lamplight: dark brown with amber ink, for reading in bed. No blue in the
   text ramp, the selection or the focus ring; series colours keep their
   hues because they code state, but sit warmer. Explicit-only. */
:root[data-theme="lamplight"] {
  --ground: #2a2118;
  --ground-sunk: #221a12;
  --ink: #ecd3a6;
  --ink-soft: #c9ae84;
  --ink-faint: #b3976e;
  --ink-dim: #c9ae84;
  --rule: #43362a;
  --rule-strong: #5c4b3a;

  --series-cut: #f08a3e;
  --series-reading: #8fb3e0;
  --series-ready: #7fbf8f;
  --series-failed: #f2879b;
  --series-paused: #d6b04a;
  --series-finished: #c3aee6;

  --on-series: #2a2118;

  --mark-yellow: #5a4818;
  --mark-green: #36451f;
  --mark-blue: #2d3b4d;
  --mark-pink: #5a2f34;
  --mark-purple: #46344f;
  --mark-yellow-line: #d6a520;
  --mark-green-line: #6fae6a;
  --mark-blue-line: #7fa6d6;
  --mark-pink-line: #e07c95;
  --mark-purple-line: #a98fdc;

  --selection: #4a3b2b;

  --ground-active: #3a2e22;

  --focus: #e0b46a;

  color-scheme: dark;
}
```

- [ ] **Step 4: Run the token test and tune**

Run: `npx vitest run app/__tests__/theme-tokens.test.ts`
Expected: PASS.

If a contrast or ΔE assertion names a token, adjust only that hex until it passes. Keep the hue family:
- Night stays neutral warm grey.
- Lamplight stays amber/brown.

Write the final values back into the CSS.

- [ ] **Step 5: Theme module, failing test first**

```ts
// lib/__tests__/theme.test.ts
import { describe, it, expect } from 'vitest'
import { themeFromStorage, autoPairFromStorage, resolveTheme } from '../theme'

describe('choosing the ground to paint', () => {
  it('knows the six grounds and nothing else', () => {
    for (const t of ['light', 'dark', 'warm', 'newsprint', 'night', 'lamplight']) expect(themeFromStorage(t)).toBe(t)
    expect(themeFromStorage('sepia')).toBeNull()
  })

  it('an explicit choice beats Auto; Auto picks from the pair by the device', () => {
    const pair = { light: 'warm', dark: 'night' } as const
    expect(resolveTheme('newsprint', pair, true)).toBe('newsprint')
    expect(resolveTheme(null, pair, true)).toBe('night')
    expect(resolveTheme(null, pair, false)).toBe('warm')
    // No pair stored: leave the attribute off, so the CSS media query decides, as today.
    expect(resolveTheme(null, null, true)).toBeNull()
  })

  it('ignores a malformed or unknown pair rather than painting a ground no block answers to', () => {
    expect(autoPairFromStorage('{"light":"warm","dark":"sepia"}')).toBeNull()
    expect(autoPairFromStorage('not json')).toBeNull()
    expect(autoPairFromStorage('{"light":"warm","dark":"night"}')).toEqual({ light: 'warm', dark: 'night' })
  })
})
```

Run: `npx vitest run lib/__tests__/theme.test.ts`
Expected: FAIL. `resolveTheme` is not exported.

- [ ] **Step 6: Implement `lib/theme.ts`**

```ts
export type Theme = 'light' | 'dark' | 'warm' | 'newsprint' | 'night' | 'lamplight'

/** The grounds Auto may use for a dark device. */
export const DARK_THEMES: readonly Theme[] = ['dark', 'night', 'lamplight']

/** (Doc comment unchanged.) Self-contained: inlined into the pre-paint script. */
export function themeFromStorage(v: string | null): Theme | null {
  return v === 'light' || v === 'dark' || v === 'warm' || v === 'newsprint' || v === 'night' || v === 'lamplight'
    ? v
    : null
}

export type AutoPair = { light: Theme; dark: Theme }

/**
 * The light and dark grounds Auto switches between. Self-contained for the
 * same reason as themeFromStorage: inlined into the pre-paint script, so it
 * repeats the six names rather than calling out.
 */
export function autoPairFromStorage(v: string | null): AutoPair | null {
  try {
    const p = JSON.parse(v ?? 'null')
    const ok = (x: unknown) =>
      x === 'light' || x === 'dark' || x === 'warm' || x === 'newsprint' || x === 'night' || x === 'lamplight'
    return p && ok(p.light) && ok(p.dark) ? { light: p.light, dark: p.dark } : null
  } catch {
    return null
  }
}

/**
 * The ground to set on <html>, or null to leave it unset so the CSS media
 * query decides (today's Auto, with the default Paper/Ink pair).
 * Self-contained: inlined into the pre-paint script.
 */
export function resolveTheme(stored: Theme | null, pair: AutoPair | null, prefersDark: boolean): Theme | null {
  if (stored) return stored
  if (!pair) return null
  return prefersDark ? pair.dark : pair.light
}
```

- [ ] **Step 7: Pre-paint script**

In `app/layout.tsx`, replace the two theme lines of `THEME_INIT` with:

```ts
  var t = (${themeFromStorage.toString()})(localStorage.getItem('theme'));
  var p = (${autoPairFromStorage.toString()})(localStorage.getItem('theme-auto'));
  var r = (${resolveTheme.toString()})(t, p, matchMedia('(prefers-color-scheme: dark)').matches);
  if (r) document.documentElement.dataset.theme = r;
```

Import `autoPairFromStorage` and `resolveTheme` alongside `themeFromStorage`.

- [ ] **Step 8: ThemeToggle**

In `components/chrome/ThemeToggle.tsx`:

- Add to `CHOICES`, after Ink, importing `MoonStar` and `Lamp` from `lucide-react`:

```ts
  { value: 'night', label: 'Night', Icon: MoonStar, ground: '#000000', ink: '#d9d4ca', edge: '#3d3a33' },
  { value: 'lamplight', label: 'Lamplight', Icon: Lamp, ground: '#2a2118', ink: '#ecd3a6', edge: '#5c4b3a' },
```

- Change `function useTheme(` to `export function useTheme(`.

- Add, below it:

```ts
/**
 * Auto: no explicit `theme` stored, and a light/dark pair the page follows
 * as the device changes. Turning it on clears the explicit choice; turning
 * it off pins whatever is showing now.
 */
export function useAutoTheme(): [AutoPair | null, (pair: AutoPair | null) => void] {
  const [pair, setPair] = useState<AutoPair | null>(null)
  useEffect(() => {
    try {
      const explicit = themeFromStorage(localStorage.getItem('theme'))
      setPair(explicit ? null : (autoPairFromStorage(localStorage.getItem('theme-auto')) ?? { light: 'light', dark: 'dark' }))
    } catch {
      setPair(null)
    }
  }, [])

  // While Auto is on, follow the device.
  useEffect(() => {
    if (!pair) return
    const mq = matchMedia('(prefers-color-scheme: dark)')
    const apply = () => {
      document.documentElement.dataset.theme = mq.matches ? pair.dark : pair.light
    }
    apply()
    mq.addEventListener('change', apply)
    return () => mq.removeEventListener('change', apply)
  }, [pair])

  const set = (next: AutoPair | null) => {
    setPair(next)
    try {
      if (next) {
        localStorage.removeItem('theme')
        localStorage.setItem('theme-auto', JSON.stringify(next))
      } else {
        const showing = themeFromStorage(document.documentElement.dataset.theme ?? null)
        if (showing) localStorage.setItem('theme', showing)
      }
    } catch {
      // Blocked storage: applies to this page only, as with the theme itself.
    }
  }
  return [pair, set]
}
```

- `ThemeSwatches` renders from `CHOICES`, so Settings and the Library menu pick up the two new swatches with no other change. Run `npx vitest run components/chrome/__tests__/ThemeToggle.test.tsx`. Update any assertion that counts four swatches to six; that change is expected.

- [ ] **Step 9: Run the tests**

```bash
npx vitest run app/__tests__/theme-tokens.test.ts lib/__tests__/theme.test.ts components/chrome/__tests__/ThemeToggle.test.tsx
npm run typecheck
```

Expected: PASS, and typecheck exit 0.

Mutation check: remove the `night` exclusion from the media selector, and the Review Focus 4 assertion must fail. Revert.

- [ ] **Step 10: Commit**

```bash
git add app/globals.css lib/theme.ts lib/__tests__/theme.test.ts app/layout.tsx components/chrome/ThemeToggle.tsx app/__tests__/theme-tokens.test.ts components/chrome/__tests__/ThemeToggle.test.tsx
git commit -m "feat: add night and lamplight grounds, and an auto light/dark pair"
```

---

### Task 3: Reading settings: fonts, spacing, margins, justify, bold

**Files:**
- Modify: `lib/reading-settings.ts`
- Modify: `lib/db/schema.ts:166-174`
- Create: `drizzle/0027_*.sql`, via `npm run db:generate`
- Modify: `lib/reading-settings-db.ts`
- Modify: `app/layout.tsx` (Source Serif 4)
- Test: `lib/__tests__/reading-settings.test.ts`

**Interfaces:**
- Produces:
  - `READING_FACES = ['literata', 'hyperlegible', 'source-serif', 'archivo'] as const`
  - `READING_LEADINGS = { tight: 1.55, standard: 1.75, loose: 2 } as const`
  - `READING_MARGINS = { narrow: '72ch', standard: '64ch', wide: '56ch' } as const`
  - `ReadingSettings` adds `margins: keyof typeof READING_MARGINS; justify: boolean; bold: boolean`
  - `ReadingSettingsUpdate`: `margins`, `justify`, `bold` and `wordHighlight` are optional; absent means leave as stored
  - `readingVars(s)` adds `--reading-measure`, `--reading-align`, `--reading-weight`

- [ ] **Step 1: Failing tests**

Append to `lib/__tests__/reading-settings.test.ts`:

```ts
import { readingVars, DEFAULT_READING } from '../reading-settings'

describe('the new reading settings', () => {
  // Review Focus 2: a tab opened before these existed sends only the old
  // four fields. Its save must not reset margins, justify or bold.
  it('a save from a tab that predates margins, justify and bold leaves them as stored', () => {
    const old = { size: 'large', face: 'literata', leading: 'standard', wordHighlight: true }
    const u = parseReadingUpdate(old)
    expect(u.margins).toBeUndefined()
    expect(u.justify).toBeUndefined()
    expect(u.bold).toBeUndefined()
    // Reading the same row back fills the defaults.
    expect(parseReadingSettings(old)).toMatchObject({ margins: 'standard', justify: false, bold: false })
  })

  it('accepts the new faces and spacing, and still refuses what it does not know', () => {
    expect(parseReadingUpdate({ size: 'small', face: 'source-serif', leading: 'tight', margins: 'wide' }).margins).toBe('wide')
    expect(() => parseReadingUpdate({ size: 'small', face: 'literata', leading: 'standard', margins: '200ch' })).toThrow(ValidationError)
    expect(() => parseReadingUpdate({ size: 'small', face: 'literata', leading: 'standard', justify: 'yes' })).toThrow(ValidationError)
  })

  it('turns the settings into the reader’s CSS', () => {
    const v = readingVars({ ...DEFAULT_READING, margins: 'wide', justify: true, bold: true, face: 'archivo' })
    expect(v['--reading-measure']).toBe('56ch')
    expect(v['--reading-align']).toBe('justify')
    expect(v['--reading-weight']).toBe('500')
    expect(v['--reading-face']).toContain('--font-archivo')
  })
})
```

Run: `npx vitest run lib/__tests__/reading-settings.test.ts`
Expected: FAIL. `margins` is undefined, not `'wide'`.

- [ ] **Step 2: Implement `lib/reading-settings.ts`**

Replace the constants, types, parsers and `readingVars`, keeping the existing doc comments:

```ts
export const READING_LEADINGS = { tight: 1.55, standard: 1.75, loose: 2 } as const
export const READING_FACES = ['literata', 'hyperlegible', 'source-serif', 'archivo'] as const
/** Margins, as the text column's maximum width: wider margins, narrower column. */
export const READING_MARGINS = { narrow: '72ch', standard: '64ch', wide: '56ch' } as const

export type ReadingSettings = {
  size: keyof typeof READING_SIZES
  face: (typeof READING_FACES)[number]
  leading: keyof typeof READING_LEADINGS
  /** Underline the word being spoken. On unless the reader turns it off. */
  wordHighlight: boolean
  margins: keyof typeof READING_MARGINS
  justify: boolean
  bold: boolean
}

export const DEFAULT_READING: ReadingSettings = {
  size: 'standard',
  face: 'literata',
  leading: 'standard',
  wordHighlight: true,
  margins: 'standard',
  justify: false,
  bold: false,
}

/** What a save carries: a client older than a setting omits it, and an absent one is left as stored. */
export type ReadingSettingsUpdate = Pick<ReadingSettings, 'size' | 'face' | 'leading'> &
  Partial<Pick<ReadingSettings, 'wordHighlight' | 'margins' | 'justify' | 'bold'>>

export function parseReadingSettings(body: unknown): ReadingSettings {
  const u = parseReadingUpdate(body)
  return {
    size: u.size,
    face: u.face,
    leading: u.leading,
    wordHighlight: u.wordHighlight ?? true,
    margins: u.margins ?? 'standard',
    justify: u.justify ?? false,
    bold: u.bold ?? false,
  }
}

const optionalBool = (v: unknown, what: string): boolean | undefined => {
  if (v === undefined) return undefined
  if (typeof v !== 'boolean') throw new ValidationError(`Unknown ${what}`)
  return v
}

export function parseReadingUpdate(body: unknown): ReadingSettingsUpdate {
  if (!body || typeof body !== 'object') throw new ValidationError('Expected reading settings')
  const { size, face, leading, wordHighlight, margins, justify, bold } = body as Record<string, unknown>
  if (!isKey(READING_SIZES, size)) throw new ValidationError('Unknown size')
  if (typeof face !== 'string' || !(READING_FACES as readonly string[]).includes(face)) {
    throw new ValidationError('Unknown face')
  }
  if (!isKey(READING_LEADINGS, leading)) throw new ValidationError('Unknown spacing')
  if (margins !== undefined && !isKey(READING_MARGINS, margins)) throw new ValidationError('Unknown margins')
  return {
    size,
    face: face as ReadingSettings['face'],
    leading,
    wordHighlight: optionalBool(wordHighlight, 'word highlight'),
    margins: margins as ReadingSettings['margins'] | undefined,
    justify: optionalBool(justify, 'justify'),
    bold: optionalBool(bold, 'bold'),
  }
}

const FACE_STACK: Record<ReadingSettings['face'], string> = {
  literata: 'var(--font-literata), Georgia, serif',
  hyperlegible: 'var(--font-hyperlegible), var(--font-literata), Georgia, serif',
  'source-serif': 'var(--font-source-serif), var(--font-literata), Georgia, serif',
  archivo: 'var(--font-archivo), ui-sans-serif, system-ui, sans-serif',
}

export function readingVars(s: ReadingSettings): Record<string, string> {
  return {
    '--reading-size': `calc(${READING_SIZES[s.size]}rem * var(--reading-scale, 1))`,
    '--reading-leading': String(READING_LEADINGS[s.leading]),
    '--reading-face': FACE_STACK[s.face],
    '--reading-measure': READING_MARGINS[s.margins],
    '--reading-align': s.justify ? 'justify' : 'start',
    '--reading-weight': s.bold ? '500' : '400',
  }
}
```

In `app/globals.css`, where `#reading-root` text rules read `--reading-face`, add:

```css
#reading-root {
  max-width: var(--reading-measure, 64ch);
  margin-inline: auto;
}
#reading-root p,
#reading-root li,
#reading-root blockquote {
  text-align: var(--reading-align, start);
  hyphens: var(--reading-hyphens, manual);
  font-weight: var(--reading-weight, 400);
}
#reading-root[style*="--reading-align: justify"] {
  --reading-hyphens: auto;
}
```

- [ ] **Step 3: Schema and migration**

In `lib/db/schema.ts`, under `readingWordHighlight`:

```ts
  /** 'narrow' | 'standard' | 'wide' - the text column's width. */
  readingMargins: text('reading_margins').notNull().default('standard'),
  readingJustify: boolean('reading_justify').notNull().default(false),
  readingBold: boolean('reading_bold').notNull().default(false),
```

Update the `readingFace` and `readingLeading` comments to the new value lists. Then:

```bash
npm run db:generate
```

Expected: a new `drizzle/0027_*.sql` with three `ALTER TABLE "user_settings" ADD COLUMN …` lines and no prompt. If it prompts about a rename, stop: the change was not add-only.

Apply to both databases. Drizzle reads `DATABASE_URL`; never print the URLs.

```bash
npm run db:migrate
DATABASE_URL="$(grep -E '^DATABASE_URL_TEST=' .env | cut -d= -f2-)" npm run db:migrate
```

Expected: both exit 0.

- [ ] **Step 4: Persistence**

In `lib/reading-settings-db.ts`:
- Add `margins: userSettings.readingMargins`, `justify: userSettings.readingJustify`, `bold: userSettings.readingBold` to the select.
- In `saveReadingSettings`, spread each optional field only when defined:

```ts
  const values = {
    readingSize: s.size,
    readingFace: s.face,
    readingLeading: s.leading,
    ...(s.wordHighlight === undefined ? {} : { readingWordHighlight: s.wordHighlight }),
    ...(s.margins === undefined ? {} : { readingMargins: s.margins }),
    ...(s.justify === undefined ? {} : { readingJustify: s.justify }),
    ...(s.bold === undefined ? {} : { readingBold: s.bold }),
  }
```

- [ ] **Step 5: Source Serif 4**

In `app/layout.tsx`:
- Import `Source_Serif_4` from `next/font/google`.
- Add:

```ts
/* For readers who choose it; preload off, like Hyperlegible. */
const sourceSerif = Source_Serif_4({
  subsets: ['latin'],
  display: 'swap',
  preload: false,
  variable: '--font-source-serif',
})
```

- Add `${sourceSerif.variable}` to the `<html>` className.

- [ ] **Step 6: Run**

```bash
npx vitest run lib/__tests__/reading-settings.test.ts app/api
npm run typecheck
```

Expected: PASS and exit 0. The `app/api` run covers the reading route and auth coverage.

- [ ] **Step 7: Commit**

```bash
git add lib/reading-settings.ts lib/reading-settings-db.ts lib/db/schema.ts drizzle app/layout.tsx app/globals.css lib/__tests__/reading-settings.test.ts
git commit -m "feat: add margins, justify, bold, tight spacing and two more reading faces"
```

---

### Task 4: Panel plumbing: chrome store and an anchored Sheet

**Files:**
- Create: `stores/readerChromeStore.ts`
- Modify: `components/chrome/Sheet.tsx`
- Modify: `app/globals.css` (`.sheet[data-anchor]` rules)

**Interfaces:**
- Produces:
  - `type ReaderPanel = 'contents' | 'notes' | 'settings' | 'menu' | null`
  - `useReaderChrome`: `{ panel: ReaderPanel; open(p: Exclude<ReaderPanel, null>): void; close(): void; pinned: boolean; setPinned(on: boolean): void }`
  - `Sheet` gets an optional prop `anchor?: 'left' | 'right'`

No test of its own: this is wiring, exercised by Task 5's and Task 7's tests.

- [ ] **Step 1: Store**

```ts
// stores/readerChromeStore.ts
import { create } from 'zustand'

export type ReaderPanel = 'contents' | 'notes' | 'settings' | 'menu' | null

/**
 * The reader's chrome: which panel is open, and whether something (a
 * panel, the tour) is holding the hidden bar on screen. One panel at a
 * time - opening one closes the other, as Apple Books does.
 */
export const useReaderChrome = create<{
  panel: ReaderPanel
  open: (p: Exclude<ReaderPanel, null>) => void
  close: () => void
  pinned: boolean
  setPinned: (on: boolean) => void
}>((set) => ({
  panel: null,
  open: (panel) => set({ panel }),
  close: () => set({ panel: null }),
  pinned: false,
  setPinned: (pinned) => set({ pinned }),
}))
```

- [ ] **Step 2: Anchored Sheet**

In `components/chrome/Sheet.tsx`:
- Add `anchor?: 'left' | 'right'` to the props.
- Set `data-anchor={anchor}` on the `<dialog>`.

In `app/globals.css`, below the existing `.sheet` rules:

```css
/* A Sheet anchored to the reader's bar: a floating card under the bar on
   md+, the usual bottom sheet below. */
@media (min-width: 768px) {
  .sheet[data-anchor] {
    margin: 0;
    top: 3.5rem;
    height: auto;
    max-height: 75dvh;
    width: min(23.75rem, calc(100vw - 2rem));
    border: 1px solid var(--rule);
    border-radius: 14px;
    box-shadow: 0 18px 48px -18px rgb(0 0 0 / 0.45);
  }
  .sheet[data-anchor="left"] { left: 1rem; right: auto; }
  .sheet[data-anchor="right"] { right: 1rem; left: auto; }
  .sheet[data-anchor]::backdrop { background: transparent; }
}
```

- [ ] **Step 3: Typecheck and commit**

```bash
npm run typecheck
git add stores/readerChromeStore.ts components/chrome/Sheet.tsx app/globals.css
git commit -m "feat: let a sheet float under the reader's bar as a popover"
```

---

### Task 5: When the bar shows

**Files:**
- Create: `hooks/useBarVisibility.ts`
- Test: `hooks/__tests__/useBarVisibility.test.ts`

**Interfaces:**
- Produces:
  - `type BarEvent = { kind: 'scroll'; dy: number } | { kind: 'pointerTop'; inZone: boolean } | { kind: 'escape' } | { kind: 'idle' } | { kind: 'focus'; inside: boolean }`
  - `type BarState = { shown: boolean; pointerInZone: boolean; focusInside: boolean }`
  - `barReducer(state: BarState, event: BarEvent, held: boolean): BarState`. `held` is true while a panel is open or the bar is pinned.
  - `useBarVisibility(barRef: RefObject<HTMLElement | null>): [shown: boolean, dispatch: (e: BarEvent) => void]`

- [ ] **Step 1: Failing tests**

```ts
// hooks/__tests__/useBarVisibility.test.ts
import { describe, it, expect } from 'vitest'
import { barReducer, type BarState } from '../useBarVisibility'

const hidden: BarState = { shown: false, pointerInZone: false, focusInside: false }
const shown: BarState = { ...hidden, shown: true }

describe('when the reader’s bar shows', () => {
  it('hides on scrolling down and shows on a real scroll up or Esc', () => {
    expect(barReducer(shown, { kind: 'scroll', dy: 120 }, false).shown).toBe(false)
    expect(barReducer(hidden, { kind: 'scroll', dy: -20 }, false).shown).toBe(false) // a nudge is not a request
    expect(barReducer(hidden, { kind: 'scroll', dy: -60 }, false).shown).toBe(true)
    expect(barReducer(hidden, { kind: 'escape' }, false).shown).toBe(true)
  })

  it('never hides while a panel holds it open', () => {
    expect(barReducer(shown, { kind: 'scroll', dy: 300 }, true).shown).toBe(true)
    expect(barReducer(shown, { kind: 'idle' }, true).shown).toBe(true)
  })

  // Review Focus 3: a keyboard user tabbing into the bar must see it.
  it('shows while focus is inside it, and does not idle away under the focus', () => {
    const focused = barReducer(hidden, { kind: 'focus', inside: true }, false)
    expect(focused.shown).toBe(true)
    expect(barReducer(focused, { kind: 'idle' }, false).shown).toBe(true)
    expect(barReducer(focused, { kind: 'scroll', dy: 200 }, false).shown).toBe(true)
  })

  it('idles away only when the pointer has left the top', () => {
    const hovering = barReducer(hidden, { kind: 'pointerTop', inZone: true }, false)
    expect(barReducer(hovering, { kind: 'idle' }, false).shown).toBe(true)
    const left = barReducer(hovering, { kind: 'pointerTop', inZone: false }, false)
    expect(barReducer(left, { kind: 'idle' }, false).shown).toBe(false)
  })
})
```

Run: `npx vitest run hooks/__tests__/useBarVisibility.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 2: Implement**

```ts
// hooks/useBarVisibility.ts
'use client'

import { useEffect, useReducer, type RefObject } from 'react'
import { useReaderChrome } from '@/stores/readerChromeStore'

export type BarEvent =
  | { kind: 'scroll'; dy: number }
  | { kind: 'pointerTop'; inZone: boolean }
  | { kind: 'escape' }
  | { kind: 'idle' }
  | { kind: 'focus'; inside: boolean }

export type BarState = { shown: boolean; pointerInZone: boolean; focusInside: boolean }

/** A scroll up shorter than this is reading jitter, not a request for the bar. */
const SCROLL_UP_PX = 40
/** How long the bar lingers once the pointer leaves the top. */
export const IDLE_MS = 2500
/** The band at the top of the window that summons the bar. */
export const TOP_ZONE_PX = 80

/**
 * The bar's whole decision, kept pure so it can be tested without a browser.
 * `held` means something needs the bar to stay: an open panel, or the tour.
 */
export function barReducer(s: BarState, e: BarEvent, held: boolean): BarState {
  const stays = held || s.focusInside
  switch (e.kind) {
    case 'scroll':
      if (e.dy <= -SCROLL_UP_PX) return { ...s, shown: true }
      if (e.dy > 0 && !stays && !s.pointerInZone) return { ...s, shown: false }
      return s
    case 'pointerTop':
      return { ...s, pointerInZone: e.inZone, shown: e.inZone ? true : s.shown }
    case 'escape':
      return { ...s, shown: true }
    case 'idle':
      return stays || s.pointerInZone ? s : { ...s, shown: false }
    case 'focus':
      return { ...s, focusInside: e.inside, shown: e.inside ? true : s.shown }
  }
}

/**
 * Whether the reader's bar is on screen. Starts shown, so arriving on a
 * book says where the controls are, then idles away. A coarse pointer
 * (touch) has no hover, so there the bar answers only to the page's tap
 * toggle, which ReaderChrome drives through `escape`.
 */
export function useBarVisibility(barRef: RefObject<HTMLElement | null>): [boolean, (e: BarEvent) => void] {
  const held = useReaderChrome((s) => s.panel !== null || s.pinned)
  const [state, dispatch] = useReducer(
    (s: BarState, e: BarEvent) => barReducer(s, e, useReaderChrome.getState().panel !== null || useReaderChrome.getState().pinned),
    { shown: true, pointerInZone: false, focusInside: false },
  )

  useEffect(() => {
    let lastY = window.scrollY
    let timer: ReturnType<typeof setTimeout> | null = null
    const armIdle = () => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => dispatch({ kind: 'idle' }), IDLE_MS)
    }
    const onScroll = () => {
      const y = window.scrollY
      dispatch({ kind: 'scroll', dy: y - lastY })
      lastY = y
    }
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return
      dispatch({ kind: 'pointerTop', inZone: e.clientY <= TOP_ZONE_PX })
      armIdle()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !useReaderChrome.getState().panel) dispatch({ kind: 'escape' })
    }
    const onFocus = () => dispatch({ kind: 'focus', inside: Boolean(barRef.current?.contains(document.activeElement)) })
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('pointermove', onMove)
    window.addEventListener('keydown', onKey)
    document.addEventListener('focusin', onFocus)
    document.addEventListener('focusout', onFocus)
    armIdle()
    return () => {
      if (timer) clearTimeout(timer)
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('keydown', onKey)
      document.removeEventListener('focusin', onFocus)
      document.removeEventListener('focusout', onFocus)
    }
  }, [barRef])

  return [state.shown || held, dispatch]
}
```

- [ ] **Step 3: Run, mutate, commit**

Run: `npx vitest run hooks/__tests__/useBarVisibility.test.ts`
Expected: PASS.

Mutation check: change `const stays = held || s.focusInside` to `const stays = held`. The focus test must fail. Revert.

```bash
git add hooks/useBarVisibility.ts hooks/__tests__/useBarVisibility.test.ts
git commit -m "feat: decide when the reader's bar shows, and keep it for the keyboard"
```

---

### Task 6: Themes & settings panel (Aa)

**Files:**
- Create: `components/reader/chrome/SettingsPanel.tsx`
- Test: `components/reader/chrome/__tests__/SettingsPanel.test.tsx`
- Reuse internals from `components/reader/TypeSize.tsx`: `write()`, `Segmented`, `SizeSlider`, `Switch`, the PUT-with-rollback `apply`. Move them into `SettingsPanel.tsx`; `TypeSize.tsx` is deleted in Task 9.

**Interfaces:**
- Consumes:
  - `useReaderChrome` (Task 4)
  - `useTheme`, `useAutoTheme`, `CHOICES` (export it) from ThemeToggle (Task 2)
  - `ReadingSettings`, `READING_*`, `readingVars` (Task 3)
  - `Sheet` with `anchor` (Task 4)
- Produces: `SettingsPanel({ initial }: { initial: ReadingSettings })`, open when `panel === 'settings'`

- [ ] **Step 1: Failing test, for the one decision that matters (rollback on a failed save already has a test; this one is new)**

```tsx
// components/reader/chrome/__tests__/SettingsPanel.test.tsx
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import { SettingsPanel } from '../SettingsPanel'
import { useReaderChrome } from '@/stores/readerChromeStore'
import { DEFAULT_READING } from '@/lib/reading-settings'

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) { this.open = true })
  HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) { this.open = false })
  useReaderChrome.setState({ panel: 'settings' })
  localStorage.clear()
})

describe('the Aa panel', () => {
  it('saves a customise change with every field, so nothing it did not touch is reset', async () => {
    const put = vi.fn().mockResolvedValue({ ok: true })
    vi.stubGlobal('fetch', put)
    render(<SettingsPanel initial={{ ...DEFAULT_READING, bold: true }} />)
    fireEvent.click(screen.getByRole('button', { name: 'Customise' }))
    await act(async () => {
      fireEvent.click(screen.getByRole('radio', { name: 'Wide' }))
    })
    const body = JSON.parse(put.mock.calls[0][1].body)
    expect(body).toMatchObject({ margins: 'wide', bold: true })
  })

  it('offers six themes', () => {
    render(<SettingsPanel initial={DEFAULT_READING} />)
    expect(screen.getAllByRole('radio', { name: /Paper|Warm|Newsprint|Ink|Night|Lamplight/ })).toHaveLength(6)
  })
})
```

Run: `npx vitest run components/reader/chrome/__tests__/SettingsPanel.test.tsx`
Expected: FAIL, module not found.

- [ ] **Step 2: Implement**

Structure, in this order inside one `Sheet anchor="right" title="Themes & settings"`:

1. A row with the size step buttons `A` (smaller) and `A` (larger), using `aria-label="Smaller text"` / `"Larger text"`, stepping through `Object.keys(READING_SIZES)`, plus an `Auto` toggle button (`aria-pressed`) that calls `setAuto(on ? { light, dark } : null)`.
2. A `role="radiogroup" aria-label="Theme"` 3×2 grid of tiles from `CHOICES`. Each tile is a `role="radio"` button drawn in its own `ground`/`ink`, with `Aa` and the label. Clicking a tile:
   - **Auto on:** writes the tile into the pair's `light` or `dark` slot (`DARK_THEMES.includes(value)`).
   - **Auto off:** calls `choose(value)`.
3. A `Customise` button that swaps the body to the Customise view, which has a back button `aria-label="Back to themes"`. The view holds:
   - **Text group:** Font as `Segmented` over `READING_FACES` with labels `Literata`, `Hyperlegible`, `Source Serif`, `Archivo`; Bold text as a `Switch`.
   - **Layout group:** Line spacing as `Segmented` over `READING_LEADINGS` (`Tight`, `Normal`, `Loose`); Margins as `Segmented` over `READING_MARGINS` (`Narrow`, `Normal`, `Wide`); Justify text as a `Switch`.
   - **Listening group:** a `Switch` labelled `Highlight the spoken word`.
   - A `Reset to defaults` button that calls `apply(DEFAULT_READING)`.
4. A footer listing the shortcuts: `Esc` show the bar · `Space` play/pause · `←/→` sentence · `[ ]` chapter.

`apply(next)` is TypeSize's `apply`, unchanged: it sends the whole `next`, which includes every field. On close (`onClose`), call `useReaderChrome.getState().close()` and reset to the theme view.

- [ ] **Step 3: Run, commit**

```bash
npx vitest run components/reader/chrome/__tests__/SettingsPanel.test.tsx
npm run typecheck
git add components/reader/chrome components/chrome/ThemeToggle.tsx
git commit -m "feat: one Aa panel for themes, type and layout, with a customise view"
```

---

### Task 7: Running head, bar, phone menu, Contents and Notes panels

**Files:**
- Create: `components/reader/chrome/ReaderChrome.tsx`
- Create: `components/reader/chrome/ContentsPanel.tsx`, from `ContentsButton`'s sheet body
- Create: `components/reader/chrome/NotesPanel.tsx`, from `NotesButton`'s sheet body and its `jump`, `listen` and export logic
- Test: `components/reader/chrome/__tests__/ReaderChrome.test.tsx`

**Interfaces:**
- Consumes:
  - `useBarVisibility` (Task 5), `useReaderChrome` (Task 4)
  - `ChapterNav`, `ChapterStart`, `ReaderChapter`
  - `useNotesRows`, `MarksIndex`, `bookPosition`, `useLocalTimeline`, `useBookEntriesValue`
  - `chapterAt`, `usePlayerStore`
- Produces:
  - `ReaderChrome({ title, chapters, starts, meta, reading, onAudio }: { title: string; chapters: ReaderChapter[]; starts: ChapterStart[]; meta: Id3Meta; reading: ReadingSettings; onAudio: () => void })`
  - `data-tour="menu"` on the desktop bar's Contents button and on the phone menu button

- [ ] **Step 1: Failing test, on the decisions the chrome makes**

```tsx
// components/reader/chrome/__tests__/ReaderChrome.test.tsx
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { ReaderChrome } from '../ReaderChrome'
import { useReaderChrome } from '@/stores/readerChromeStore'
import { DEFAULT_READING } from '@/lib/reading-settings'

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) { this.open = true })
  HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) { this.open = false })
  useReaderChrome.setState({ panel: null, pinned: false })
})

const props = {
  title: '1984',
  chapters: [{ id: 'a', title: 'I', depth: 0 }],
  starts: [{ startIndex: 0, chapterId: 'a', title: 'I' }],
  meta: { title: '1984', author: 'George Orwell' },
  reading: DEFAULT_READING,
  onAudio: vi.fn(),
}

describe('the reader’s chrome', () => {
  it('opens one panel at a time', () => {
    render(<ReaderChrome {...props} />)
    fireEvent.click(screen.getAllByRole('button', { name: 'Contents' })[0])
    expect(useReaderChrome.getState().panel).toBe('contents')
    fireEvent.click(screen.getAllByRole('button', { name: /^Notes/ })[0])
    expect(useReaderChrome.getState().panel).toBe('notes')
  })

  it('stays in the accessibility tree while hidden, so a keyboard can always reach it', () => {
    render(<ReaderChrome {...props} />)
    const nav = screen.getByRole('navigation', { name: 'Reader' })
    expect(nav).not.toHaveStyle({ display: 'none' })
    expect(nav).not.toHaveAttribute('hidden')
  })

  it('routes Audio to the studio', () => {
    render(<ReaderChrome {...props} />)
    fireEvent.click(screen.getAllByRole('button', { name: 'Audio' })[0])
    expect(props.onAudio).toHaveBeenCalled()
  })
})
```

Run: `npx vitest run components/reader/chrome/__tests__/ReaderChrome.test.tsx`
Expected: FAIL, module not found.

- [ ] **Step 2: Contents and Notes panels**

- `ContentsPanel({ chapters, starts })`:
  - Render `ContentsButton`'s `<ChapterNav … heading={false} onNavigate={close} />` inside `<Sheet anchor="left" open={panel === 'contents'} onClose={close} title="Contents">`.
  - Keep its scroll-to-current effect.
  - Add a header line `N% through`, from `bookPosition(timeline, chunkIndex, offsetMs)`, shown only when non-null.
  - Hide ChapterNav's readiness circles when no slot is generated: pass `showReadiness={timeline.slots.some(s => s.generated)}`, and add that boolean prop to `ChapterNav`, defaulting to true.
- `NotesPanel({ starts, meta })`:
  - Move `NotesButton`'s whole body (rows, playable, `jump`, `listen`, `exportNotes`, the `Sheet` content) here unchanged.
  - Change only the `Sheet` to `anchor="left"` with `open={panel === 'notes'}`.
  - Replace `setOpen(false)` with `close()`.
  - Export `useNotesCount(starts)` returning `rows.length` for the bar's badge.

- [ ] **Step 3: ReaderChrome**

```tsx
// components/reader/chrome/ReaderChrome.tsx  (shape; style with existing tokens)
'use client'
export function ReaderChrome({ title, chapters, starts, meta, reading, onAudio }: Props) {
  const barRef = useRef<HTMLElement | null>(null)
  const [shown, dispatch] = useBarVisibility(barRef)
  const { panel, open, close } = useReaderChrome()
  const chunkIndex = usePlayerStore((s) => s.chunkIndex)
  const chapterTitle = chapterAt(starts, chunkIndex)?.title ?? ''
  const notes = useNotesCount(starts)
  const [tapped, setTapped] = useState(false) // phone: the ✕ shows after a tap on the text

  // Phone: a tap on the text (not a link, mark, button or selection) toggles the ✕.
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const t = e.target as HTMLElement
      if (!t.closest('#reading-root') || t.closest('a,button,[data-mark],[data-chunk-playable]')) return
      if (window.getSelection()?.toString()) return
      setTapped((v) => !v)
    }
    document.addEventListener('click', onClick)
    return () => document.removeEventListener('click', onClick)
  }, [])

  return (
    <>
      {/* Running head: always there, faint. Chapter only below md. */}
      <p data-chrome className="pointer-events-none fixed inset-x-0 top-0 z-20 truncate px-16 py-3 text-center font-band text-xs text-ink-faint">
        <span className="hidden md:inline">{title} · </span>{chapterTitle}
      </p>

      {/* Desktop bar: fades, never unmounts (Review Focus 3). */}
      <nav
        ref={barRef}
        aria-label="Reader"
        data-shown={shown}
        className="reader-bar fixed inset-x-0 top-0 z-30 hidden items-center gap-2 bg-ground/90 px-4 py-2 backdrop-blur md:flex"
      >
        <Link href="/library" className={PILL}>← Library</Link>
        <button type="button" data-tour="menu" className={PILL} onClick={() => open('contents')}>Contents</button>
        <button type="button" className={PILL} onClick={() => open('notes')} aria-label={`Notes${notes ? `, ${notes}` : ''}`}>Notes</button>
        <span className="flex-1 truncate text-center font-band text-xs font-semibold text-ink-soft">{title} · {chapterTitle}</span>
        <button type="button" className={PILL} aria-label="Themes & settings" onClick={() => open('settings')}>Aa</button>
        <button type="button" className={PILL} aria-label="Audio" onClick={onAudio}>Audio</button>
      </nav>

      {/* Phone: ✕ after a tap, round menu button always. */}
      <Link href="/library" aria-label="Back to Library" data-shown={tapped} className="reader-x fixed right-3 top-2 z-30 grid h-9 w-9 place-items-center rounded-full border border-rule bg-ground md:hidden">✕</Link>
      <div className="fixed bottom-4 right-3 z-40 flex flex-col items-end gap-2 md:hidden">
        {panel === 'menu' ? (
          <ul className="m-pop flex flex-col items-end gap-2">
            <li><button type="button" className={MENU_PILL} onClick={() => open('contents')}>Contents</button></li>
            <li><button type="button" className={MENU_PILL} onClick={() => open('notes')}>Notes &amp; highlights{notes ? ` · ${notes}` : ''}</button></li>
            <li><button type="button" className={MENU_PILL} onClick={() => open('settings')}>Themes &amp; settings</button></li>
            <li><button type="button" className={MENU_PILL} onClick={() => { close(); onAudio() }}>Audio</button></li>
          </ul>
        ) : null}
        <button
          type="button"
          data-tour="menu"
          aria-label={panel === 'menu' ? 'Close menu' : 'Menu'}
          aria-expanded={panel === 'menu'}
          onClick={() => (panel === 'menu' ? close() : open('menu'))}
          className="grid h-11 w-11 place-items-center rounded-full border border-rule bg-ground shadow-lg"
        >
          {panel === 'menu' ? <X aria-hidden className="h-5 w-5" /> : <Menu aria-hidden className="h-5 w-5" />}
        </button>
      </div>

      <ContentsPanel chapters={chapters} starts={starts} />
      <NotesPanel starts={starts} meta={meta} />
      <SettingsPanel initial={reading} />
    </>
  )
}
```

In the bar, use `aria-label="Contents"`; the second Contents button, in the phone menu, has the same name, which is why the test uses `getAllByRole(...)[0]`.

CSS in `globals.css`:

```css
.reader-bar { transition: opacity 200ms var(--ease-out); }
.reader-bar[data-shown="false"] { opacity: 0; pointer-events: none; }
.reader-x[data-shown="false"] { opacity: 0; pointer-events: none; }
@media (prefers-reduced-motion: reduce) { .reader-bar { transition: none; } }
```

- [ ] **Step 4: Run, mutate, commit**

```bash
npx vitest run components/reader/chrome
npm run typecheck
```

Expected: PASS.

Mutation check: add `hidden={!shown}` to the `<nav>`. The accessibility-tree test must fail. Revert.

```bash
git add components/reader/chrome components/reader/ChapterNav.tsx app/globals.css
git commit -m "feat: give the reader a running head, a hiding bar and a phone menu"
```

---

### Task 8: The player as a pill and a card

**Files:**
- Create: `components/player/ChapterScrubber.tsx`
- Modify: `components/player/PlayerBar.tsx`
  - remove `VoiceSelector`, `voiceSelector` and `Scrubber` usage
  - new render
  - follow the store's voice
  - sentence skip
- Modify: `hooks/useTransportKeys.ts` (`back`/`forward` stay as names; PlayerBar passes sentence actions; add `[` and `]`)
- Test: `components/player/__tests__/PlayerBar.test.tsx`
- Test: `components/player/__tests__/ChapterScrubber.test.tsx`

**Interfaces:**
- Consumes:
  - `sentenceSkipTarget` (Task 1)
  - `getCachedTimings(chunkId, voiceId)` from `lib/player/timings-client.ts`
  - `useRunStore` (`bookId`, `phase`, `ready`, `total`)
  - `useSynthesisStore` handle `openStudio`
  - `useLocalAudio()` (`settled`, `blocked`, `unavailable`)
- Produces:
  - `ChapterScrubber({ timeline, starts, globalMs, onSeek }: { timeline: Timeline; starts: ChapterStart[]; globalMs: number; onSeek: (ms: number) => void })`, with role `slider` and name `Seek`
  - PlayerBar buttons named `Play`/`Pause`, `Previous sentence`, `Next sentence`, `Previous chapter`, `Next chapter`, `Listen to this book`, `Audio settings`, `Show player controls`

- [ ] **Step 1: Rewrite the tests the old controls owned**

In `PlayerBar.test.tsx`:
- Delete:
  - `gives its voice selector a distinct id…`
  - both `genuinely associates the label…` tests
  - `keeps the voice selector available in the no-audio state…`
  - the `VoiceSelector` import
  - the `pick` and `pickLater` helpers
- Change `skips back and forward a chunk at a time` into:

```tsx
  it('skips by sentence, across a passage boundary', () => {
    // Two 1s/2s passages with no sentence offsets: each is one sentence.
    render(<PlayerBar entries={entries} providerId="kokoro" initialVoiceId="en_US-ljspeech-medium" bookId="b1" initialPosition={{ chunkIndex: 0, offsetMs: 0 }} />)
    fireEvent.click(screen.getByRole('button', { name: 'Show player controls' }))
    fireEvent.click(screen.getByRole('button', { name: 'Next sentence' }))
    expect(usePlayerStore.getState().chunkIndex).toBe(1)
    fireEvent.click(screen.getByRole('button', { name: 'Previous sentence' }))
    expect(usePlayerStore.getState().chunkIndex).toBe(0)
  })
```

- In `describe('PlayerBar voice switching')`, change every test that chose a voice through the selector to set it the way the Studio does:

```tsx
    await act(async () => {
      usePlayerStore.getState().setVoice('en_US-other-medium')
    })
```

and keep their assertions (manifest refetched for the new voice; reverts on failure; re-zeroes on landing).

- Add the Review Focus 1 regression:

```tsx
  // Review Focus 1: the player's own voice picker is gone. A voice chosen
  // in the Studio must still move the audio, not just the label.
  it('follows a voice chosen in the Studio instead of playing the old voice under the new name', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ entries: [entry(0, 1500)] }) })
    vi.stubGlobal('fetch', fetchMock)
    render(<PlayerBar entries={entries} providerId="kokoro" initialVoiceId="en_US-ljspeech-medium" bookId="b1" initialPosition={{ chunkIndex: 0, offsetMs: 0 }} />)
    await act(async () => {
      usePlayerStore.getState().setVoice('en_US-other-medium')
    })
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('voice=en_US-other-medium'))).toBe(true)
  })
```

Match the manifest URL shape `fetchManifest` uses; read `lib/player/manifest-client.ts` and adjust the `includes` string.

- Change `tells the user when no audio exists yet…` to expect `getByRole('button', { name: 'Listen to this book' })` when `openStudio` is registered, and no `Play` button.

Run: `npx vitest run components/player/__tests__/PlayerBar.test.tsx`
Expected: FAIL. There is no `Show player controls`, and the Studio voice test fails.

- [ ] **Step 2: Follow the store's voice**

In `PlayerBar.tsx`:
- Split `handleVoiceChange` into `followVoice(nextVoiceId)`. That is today's body without the first `setVoice(nextVoiceId)` line, and it also keeps `rememberVoice`.
- Add:

```tsx
  // The voice is chosen in the Studio now, which writes the store. The
  // player follows: refetch that voice's entries before the audio switches,
  // exactly as its own picker used to (see followVoice).
  useEffect(() => {
    if (!voiceId || voiceId === requestedVoice.current) return
    followVoice(voiceId)
  }, [voiceId, followVoice])
```

In `followVoice`'s `.catch`, keep `setVoice(playingVoiceId)`. The effect then sees `voiceId === requestedVoice.current` and does nothing, so there is no loop.

- [ ] **Step 3: Sentence skip and keys**

```tsx
  const timingsFor = useCallback(
    (slot: TimelineSlot) => (slot.hasTimings ? (getCachedTimings(slot.chunkId, playingVoiceId) ?? null) : null),
    [playingVoiceId],
  )
  const skipSentence = (dir: 1 | -1) => {
    const to = sentenceSkipTarget(timeline, { chunkIndex, offsetMs }, dir, timingsFor)
    if (to) setPosition(to.chunkIndex, to.offsetMs)
  }
  const canNextSentence = sentenceSkipTarget(timeline, { chunkIndex, offsetMs }, 1, timingsFor) !== null
```

Change `useTransportKeys`'s actions to `back: () => skipSentence(-1)`, `forward: () => skipSentence(1)`, `previous: () => jumpChapter(-1)`, `next: () => jumpChapter(1)`. In `hooks/useTransportKeys.ts`, also map `[` to `previous` and `]` to `next`, beside the existing J/K handling.

- [ ] **Step 4: ChapterScrubber, test first**

```tsx
// components/player/__tests__/ChapterScrubber.test.tsx
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { ChapterScrubber } from '../ChapterScrubber'
import { buildTimeline } from '@/lib/player/timeline'
import type { ManifestEntry } from '@/lib/player/manifest'

const e = (i: number, ms: number | null, ch: string): ManifestEntry => ({
  chunkId: `c${i}`, chunkIndex: i, chapterId: ch, storageKey: ms === null ? null : `k${i}`, durationMs: ms,
  textLength: 100, sentenceOffsets: [], status: ms === null ? 'pending' : 'ready', renditionId: null,
})

describe('the chapter scrubber', () => {
  const timeline = buildTimeline([e(0, 1000, 'a'), e(1, 2000, 'b'), e(2, 3000, 'b'), e(3, null, 'b')])
  const starts = [{ startIndex: 0, chapterId: 'a', title: 'A' }, { startIndex: 1, chapterId: 'b', title: 'B' }]

  it('spans only the chapter being heard, and will not seek into audio not made yet', () => {
    const onSeek = vi.fn()
    render(<ChapterScrubber timeline={timeline} starts={starts} globalMs={1500} onSeek={onSeek} />)
    const slider = screen.getByRole('slider', { name: 'Seek' })
    // Chapter B runs from 1000ms; its made audio ends at 6000ms.
    expect(slider).toHaveAttribute('aria-valuemin', '0')
    fireEvent.keyDown(slider, { key: 'End' })
    expect(onSeek).toHaveBeenLastCalledWith(6000)
  })
})
```

Implement `ChapterScrubber` as follows:
- Find the chapter of the slot at `globalMs` with `chapterAt`.
- Compute `from` (the chapter's first slot `startMs`), `to` (the last slot's end) and `madeTo` (the end of the last generated slot in the chapter).
- Render three layered bars:
  - `bg-ink/15`: full width
  - `bg-ink/35`: width `(madeTo - from) / (to - from)`
  - `bg-ink`: width `(globalMs - from) / (to - from)`
- Draw failed slots as `bg-failed` gaps, positioned by their own start and width.
- Render an `input type="range"`, transparent over the bars, with `aria-label="Seek"`, `min={0}`, `max={to - from}` and `value={globalMs - from}`. `onChange` calls `onSeek(from + Math.min(value, madeTo - from))`.
- Handle `End` on `keyDown` by calling `onSeek(madeTo)`.
- Show elapsed and `−remaining` as `formatMs` labels under the bar.

- [ ] **Step 5: The new render**

Replace both returns (the no-audio one and the full one) with:

- **No audio** (`!anyAudio`):
  - If `local.blocked` or `local.unavailable`, show a pill with the same sentence the strip used to show; take the copy from `SynthesisPanel.tsx:1030-1045`.
  - Otherwise, if `openStudio` is set, show a pill button `🎧 Listen to this book` that calls `openStudio`.
  - Keep `data-tour="player"` and `ref={barRef}`.
- **Audio, collapsed:**
  - A `fixed bottom-4 left-1/2 -translate-x-1/2` pill (on phones `left-3 translate-x-0`, leaving room for the menu button) holding:
    - play/pause (existing button and glyph animation),
    - a button `aria-label="Show player controls"` holding the chapter title and either "N min left" (`chapterLeft`) or, when `useRunStore` reports this `bookId` with `phase !== 'idle'`, `Making audio · {Math.round(ready / total * 100)}%`.
  - On a different book's page, `identity` replaces the chapter title, as today.
  - Below 360px, hide the chapter title.
- **Audio, expanded** (local state `expanded`):
  - A card above the same spot, `role="dialog" aria-modal="false" aria-label="Player"`.
  - Title row: chapter title · `Chapter {n} of {starts.length}`.
  - `<ChapterScrubber …/>`.
  - Transport: `Previous chapter` · `Previous sentence` · play/pause · `Next sentence` (disabled when `!canNextSentence`, with `aria-label="Next sentence (not made yet)"` in that case) · `Next chapter`.
  - Chips: `<SpeedControl compact />`, `<SleepTimer …/>`, and an `Audio settings` button that calls `openStudio` when available.
  - Collapses on `Esc`, a pointerdown outside, or a chevron `aria-label="Hide player controls"`.
- Remove the full-width band, the gradient and the series rule.
- Keep `usePublishedBarHeight(barRef, [revealed])` on the pill wrapper, so `--player-bar-height` stays truthful for anything that clears it.

Then delete `components/player/Scrubber.tsx` and its test, provided `grep -rn "from './Scrubber'\|/Scrubber'" components app` finds no other user. Keep `timeMarks` in `timeline.ts` only if `useChunkBars` still uses it.

- [ ] **Step 6: Run, mutate, commit**

```bash
npx vitest run components/player hooks/__tests__
npm run typecheck
```

Expected: PASS.

Mutation check: remove the follow-voice `useEffect`. The Review Focus 1 test must fail. Revert.

```bash
git add components/player hooks/useTransportKeys.ts
git commit -m "feat: shrink the player to a pill with a chapter scrubber and sentence skips"
```

---

### Task 9: Recompose the book page

**Files:**
- Modify: `app/books/[id]/page.tsx`
- Modify: `components/synthesis/SynthesisPanel.tsx` (`strip` prop; alerts into the drawer)
- Modify: `components/synthesis/AudioStudioDrawer.tsx` (an `alerts?: ReactNode` slot above the device specs)
- Delete when unreferenced: `components/reader/ContentsButton.tsx`, `NotesButton.tsx`, `TypeSize.tsx`, `FocusMode.tsx`, `components/chrome/HeadGenerate.tsx`, `RunningChapter.tsx`, `HeadReadingPosition.tsx`, and their tests
- Test: `components/synthesis/__tests__/SynthesisPanel.test.tsx`

**Interfaces:**
- Consumes:
  - `ReaderChrome` (Task 7)
  - `useSynthesisStore().handle.openStudio`
  - `PlayerBar` (Task 8)
- Produces: `SynthesisPanel` prop `strip?: boolean`, default `true`. With `false` it renders only the drawer and registers the handle.

- [ ] **Step 1: Failing test for the strip-less panel**

Add to `SynthesisPanel.test.tsx`, reusing its existing render helper and props:

```tsx
  it('with strip off, shows no status line or Generate button but still opens the Studio', () => {
    renderPanel({ strip: false })
    expect(screen.queryByText(/passages have audio/)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Generate audio' })).toBeNull()
    act(() => useSynthesisStore.getState().handle!.openStudio())
    expect(screen.getByRole('dialog', { name: 'Audio Studio' })).toBeInTheDocument()
  })
```

Run: `npx vitest run components/synthesis/__tests__/SynthesisPanel.test.tsx`
Expected: FAIL, because the strip still renders.

- [ ] **Step 2: Implement `strip`**

In `SynthesisPanel.tsx`:
- Add `strip = true` to the props.
- Wrap the folded strip `<div inert={!stripOpen} …>…</div>` in `{strip ? (…) : null}`.
- Build the three alert paragraphs (blocked, unavailable, other run) once as `const alerts = (…)`.
- Render them in the strip when `strip` is true, and always pass them to `AudioStudioDrawer` as `alerts={alerts}`.

In `AudioStudioDrawer.tsx`, render `{alerts}` directly under the book title line.

Run the test again. Expected: PASS.

- [ ] **Step 3: The page**

In `app/books/[id]/page.tsx`:
- Remove the imports and JSX for `TopBand`, `RunningChapter`, `HeadReadingPosition`, `HeadGenerate`, `FocusModeButton`, `FocusModeHost`, `NotesButton`, `ContentsButton`, `TypeSize`, `ReturnToPlace` (re-added below) and the side `<aside>` with `ChapterNav`. `series` and the cover lookup in the band go too.
- Keep the `covers` query; `BookSession` uses it.
- Inside `LocalAudioProvider`, render:

```tsx
      <ReaderChromeHost
        title={book.title}
        chapters={chapters}
        starts={starts}
        meta={{ title: book.title, author: book.author }}
        reading={reading}
      />
      <main data-book-main className="mx-auto max-w-5xl px-5 pb-40 pt-12 sm:px-8">
        <SynthesisPanel /* existing props unchanged */ strip={false} />
        <div id="reading-root" data-tour="reading" className="m-fade m-delay-1" style={readingVars(reading) as React.CSSProperties}>
          <FrontMatter … />
          <ReaderWithHighlight … />
        </div>
        <ReturnToPlace />
      </main>
```

`ReaderChromeHost` is a tiny client wrapper (`components/reader/chrome/ReaderChromeHost.tsx`) that reads `useSynthesisStore((s) => s.handle?.bookId === bookId ? s.handle.openStudio : undefined)` and passes `onAudio={() => openStudio?.()}` to `ReaderChrome`. The page is a server component and cannot pass a function down.

Move `ReturnToPlace`'s button to `fixed bottom-20 left-1/2 -translate-x-1/2` so it sits above the pill. It already shows only when off-place.

- [ ] **Step 4: Delete the retired components**

For each retired file, run `grep -rn "<Name\b\|/Name'" app components hooks`. Delete it and its test when only the book page used it. `TopBand` stays; the Library and Settings use it.

- [ ] **Step 5: Run the affected suites and typecheck**

```bash
npx vitest run components app/__tests__
npm run typecheck
```

Expected: PASS and exit 0. Fix any test that imported a deleted component by deleting that test with it, not by stubbing.

- [ ] **Step 6: Commit**

```bash
git add -A app/books components
git status --short   # confirm .env is not listed
git commit -m "feat: lay the book page out around the text"
```

---

### Task 10: Tour and copy

**Files:**
- Modify: `components/tour/steps.ts`
- Modify: `components/tour/Tour.tsx` (pin the bar while the reader tour runs)

- [ ] **Step 1: Steps**

Replace `reader` with:

```ts
  reader: [
    { anchor: 'reading', title: 'Read here', body: 'Tap a passage that has audio to listen from it. The line being read is followed down the page.' },
    { anchor: 'menu', title: 'Contents, notes and themes', body: 'Move to the top of the page, or tap the page on a phone, to bring the menu back.' },
    { anchor: 'player', title: 'Listen', body: 'Make this book an audiobook, then play, skip a sentence, change speed or set a sleep timer.' },
  ],
```

Change the library `theme` step body to: `'Paper, Warm, Newsprint, Ink, Night or Lamplight. It follows you into every book.'`

- [ ] **Step 2: Pin while touring**

In `Tour.tsx`, while `name === 'reader'` and the tour is showing:
- `useEffect(() => { useReaderChrome.getState().setPinned(true); return () => useReaderChrome.getState().setPinned(false) }, [showing])`, guarded by `name === 'reader'`.

Because `anchorOf` uses `querySelector`, it finds the first `[data-tour="menu"]`. On phones the desktop bar is `hidden md:flex`, so change `anchorOf` to prefer a visible match:

```ts
const anchorOf = (step: TourStep) =>
  [...document.querySelectorAll<HTMLElement>(`[data-tour="${step.anchor}"]`)].find((el) => el.offsetParent !== null) ?? null
```

- [ ] **Step 3: Run and commit**

```bash
npx vitest run components/tour
npm run typecheck
git add components/tour
git commit -m "feat: retell the reader tour for the hiding bar"
```

---

### Task 11: Verify and ship

- [ ] **Step 1: Full suite and build** (shared infrastructure changed: schema, layout, globals.css)

```bash
npm test
echo "exit $?"
npm run typecheck
echo "exit $?"
npm run build:verify
echo "exit $?"
```

Expected: all three print `exit 0`. Never pipe them.

- [ ] **Step 2: Manual check in Chrome on http://localhost:3000** (the dev server from `.claude/launch.json`)

On 1984, desktop width:
- The bar is visible on arrival, then fades after ~2.5s.
- It returns on mouse-to-top, a scroll up and `Esc`.
- Tab from the address bar reaches it and it shows.
- Contents opens at the current chapter. Notes opens. Aa → Customise: change margins, reload, and the setting persists.
- All six themes apply. Auto on → switch the OS appearance → the page follows the pair.
- Generate about 5 passages with a Piper voice via Audio:
  - The pill shows "Making audio · N%".
  - Once audio exists: play, expand the card, Next sentence across a passage boundary, Previous within 1.5s and after it.
  - Next sentence is disabled at the made edge.
- Change the voice in the Studio while playing. The audio switches, and the label never names a voice it is not playing.

Phone width (DevTools, 390×844):
- The menu button opens four rows. A tap on the text shows ✕, and ✕ goes to the Library.
- The pill sits left of the menu button, with no overlap.

- [ ] **Step 3: Push, PR, merge**

```bash
git push -u origin feat/reader-redesign
/opt/homebrew/bin/gh pr create --base main --title "Reader redesign: the text first" --body "<problem / cause / how verified, ending with the Claude Code line>"
```

Wait for CI with `/opt/homebrew/bin/gh run watch`. Read the check *state* from `gh pr checks <n>`; do not trust its exit code. Then:

```bash
/opt/homebrew/bin/gh pr merge <n> --merge
```

Never pass `--delete-branch`.
