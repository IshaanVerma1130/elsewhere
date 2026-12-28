# Phase 2, the craft — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Hear a narrator before committing to one; find, hear and export
the notes you made; see which chapters are voiced and reach the contents on
a phone; read at your own size, face and spacing; and reach an ending that
is not silence.

**Architecture:** Five branches, merged in order. The first three are
reading surfaces over data that already exists; the last two each add
columns. One shared primitive — a native-`<dialog>` `Sheet` — is built in
branch 2 and reused in branch 3. Anything that says "this has audio" is
computed in the browser from the local timeline, never from a server query.

**Tech Stack:** Next.js App Router (server components by default), React 19,
Tailwind v4 (`@theme inline` in `app/globals.css`), Zustand, Drizzle +
Postgres, Vitest + Testing Library, `next/font/google`.

**Spec:** `docs/superpowers/specs/2026-09-23-phase-2-craft-design.md`. It
is the whole instruction; read it before any task. Where this plan and the
spec disagree, the "Decisions" table below says why.

## Global Constraints

Every task's requirements implicitly include all of these.

- **Audio lives in the browser that generated it.** Anything that says
  "this has audio" is computed from `useLocalTimeline()`
  (`hooks/useLocalTimeline.ts`), never from a server query alone.
  Server-rendered surfaces (the shelf) cannot report generation progress.
- **Every feature must be useful without audio**, and must say so plainly
  where audio is what it needs. A phone usually has text, marks and
  position, and no audio.
- **"segments" is forbidden in user-facing strings.** The word is
  **passage**. `app/__tests__/no-segments-in-copy.test.ts` parses the AST
  of every `.tsx` under `app/` and `components/`.
- **Colour is never the only carrier of state.** Every swatch has a name;
  every state mark has a word.
- **No copy may claim what is not true** (`PRODUCT.md` § Evidence on Hand).
  No "zero telemetry" — Sentry runs. No "text never leaves your device" —
  it is stored in Postgres.
- **No new paid dependency, no new recurring spend, no third-party
  sync** (Readwise etc.).
- **No ETA for generation.** Show what is done, never what is left.
- **Accessible by construction:** visible focus, real controls, an
  accessible name on every icon, both reading grounds legible.
- **Every feature reachable at 375px.**
- **Every new or touched route is scoped by `userId`**; another user's
  row answers **404, never 403**. `app/__tests__/auth-coverage.test.ts`
  must pass.
- **A `route.ts` exports only route handlers** plus Next's own config
  exports.
- **Migrations apply to both databases** — `DATABASE_URL` and
  `DATABASE_URL_TEST`. One is not enough; ~60 tests fail with "column does
  not exist".
- **`.env` is never printed.** Load it in a subshell; never `echo` a
  variable from it.
- `npm run build:verify`, never bare `build`, never with a dev server up.
- **Check exit codes directly. Never pipe a command whose status
  matters.**
- **`gh pr checks` exits 0 even when a check is red.** Parse the state:
  ```bash
  STATE=$(/opt/homebrew/bin/gh pr checks NN | awk 'NR==1{print $2}'); echo "$STATE"
  ```
  and merge with `/opt/homebrew/bin/gh pr merge NN --merge` **only** if it
  printed `pass`. Never `--delete-branch`.
- **Never commit to `main`.** Branch, push, PR, merge.
- **Tests:** few, each earning its place. Mutate the code and watch a new
  test fail before keeping it.
- **Verify each branch in the user's system Chrome** via AppleScript, not
  an embedded browser: desktop and 375px, both grounds. Screen capture is
  not permitted in this environment — read values back with
  `execute … javascript` instead.

## Decisions taken on top of the spec

| Point | Decision | Why |
|---|---|---|
| Audition | One button beside the selector, auditioning the current voice. Kokoro only, 28 clips | Decided with the owner 2026-09-23 and written into spec §3.1 by the PR that carries this plan |
| Where marks state lives | A new `stores/marksStore.ts`. `useMarks` reads and writes it; the Notes index reads it | The spec says to read `useMarks`' live state, but that state is local to `ReaderWithHighlight`, while the Notes button renders in `TopBand` — a different tree under a server component. `stores/readerStore.ts` exists for exactly this reason |
| Where the index gets passage text | `ReaderWithHighlight` puts the `chunks` it already holds into the same store | Passing `chunks` a second time from the server page to another client component would serialise the whole book's text twice in the RSC payload |
| The shared seek | `hooks/useListenFrom.ts`, the body of today's `onJumpToChunk` moved verbatim | Spec §3.2: one text-to-time map, not two |
| Panel line range | `"<first title> – <last title> voiced"` for a consecutive run, `"<title> voiced"` for one, `"N chapters voiced"` otherwise | The spec's "Letters 1–3" would need title parsing, which is guesswork on real books |
| Minutes in the panel line | The sum of **every generated slot**, not only voiced chapters | "Ready to play" is true of a partly voiced chapter's generated passages too |
| `positionsForShelf` | Returns `chunkIndex` as well | The spec says it "already selects `chunkIndex`" — true of its query, not of its return value |
| Test runs | The **full suite on every branch** before pushing, stricter than spec §5 | A hand-picked list put a red commit on `main` on 2026-09-23. The suite takes ~35 seconds |

---

## File Structure

**1 — `feat/voice-audition`**

| File | Responsibility |
|---|---|
| `components/player/VoiceAudition.tsx` (create) | The button, one `<audio>`, silent when the clip is missing |
| `components/player/VoiceSelector.tsx` (modify) | Gains `providerId`; renders the button beside the select |
| `lib/model-cache.ts` (create) | `modelCached()` — is the Kokoro model already in the Cache API |
| `components/synthesis/SynthesisPanel.tsx` (modify) | "Already on this device" line; the false "never leaves your browser" copy |
| `docs/going-public.md` (modify) | The same overclaim |
| `docs/voice-samples.md` (create) | How to make the clips |
| `public/voices/kokoro/*.mp3` (create) | The clips — made by the owner in a browser |

**2 — `feat/marks-index`**

| File | Responsibility |
|---|---|
| `stores/marksStore.ts` (create) | Live marks + the chunks they point into |
| `hooks/useMarks.ts` (modify) | State moves into the store |
| `hooks/useListenFrom.ts` (create) | The one text-to-time seek |
| `components/reader/ReaderWithHighlight.tsx` (modify) | Uses the hook; publishes its chunks |
| `lib/reader/marks-index.ts` (create) | Pure: rows in reading order, Markdown, filename |
| `components/chrome/Sheet.tsx` (create) | Native `<dialog>` side/bottom sheet |
| `components/reader/MarksIndex.tsx` (create) | The list: filter, jump, listen |
| `components/reader/NotesButton.tsx` (create) | "Notes · 12", the sheet, export |
| `app/globals.css` (modify) | The jump's brief outline |
| `app/books/[id]/page.tsx` (modify) | Mounts the button |

**3 — `feat/chapter-readiness`**

| File | Responsibility |
|---|---|
| `lib/reader/chapter-readiness.ts` (create) | Pure: `chapterAudio`, `voicedSummary` |
| `components/synthesis/SynthesisPanel.tsx` (modify) | The voiced line and the wake-lock sentence |
| `components/reader/ChapterNav.tsx` (modify) | State marks, active hairline, placement-neutral |
| `components/reader/ContentsButton.tsx` (create) | Contents in a `Sheet` below `md` |
| `app/books/[id]/page.tsx` (modify) | Sticky classes move to the `<aside>`; mounts the button |

**4 — `feat/reading-settings`**

| File | Responsibility |
|---|---|
| `lib/db/schema.ts` (modify) | Three columns on `user_settings` |
| `lib/reading-settings.ts` (create) | Pure, client-safe: values, parser, CSS variables |
| `lib/reading-settings-db.ts` (create) | Server: read and save |
| `app/api/settings/reading/route.ts` (create) | `PUT` |
| `components/reader/ReaderPane.tsx` (modify) | Reads the variables; headings become ratios |
| `app/layout.tsx` (modify) | Atkinson Hyperlegible Next, not preloaded |
| `components/reader/TypeSize.tsx` (create) | The "Aa" popover |
| `app/books/[id]/page.tsx` (modify) | Applies saved settings server-side; mounts the control |
| `DESIGN.md` (modify) | Headings are ratios of the body |

**5 — `feat/finished-books`**

| File | Responsibility |
|---|---|
| `lib/db/schema.ts` (modify) | `books.finished_at` |
| `stores/playerStore.ts` (modify) | `justFinished` |
| `hooks/useAudiobookPlayer.ts` (modify) | Sets it on the last chunk's `ended` |
| `app/api/books/[id]/finished/route.ts` (create) | `POST` |
| `components/player/FinishPanel.tsx` (create) | The closing panel |
| `components/library/BookCard.tsx` (modify) | `finished` series; progress line |
| `app/globals.css` (modify) | `--series-finished`, both grounds |
| `lib/player/position.ts` (modify) | `positionsForShelf` returns `chunkIndex` |
| `app/library/page.tsx` (modify) | Computes how far through |

---

# 1 — `feat/voice-audition`

- [ ] **Setup**

```bash
git fetch origin main
git checkout -b feat/voice-audition origin/main
```

### Task 1: The audition button

**Files:**
- Create: `components/player/VoiceAudition.tsx`
- Modify: `components/player/VoiceSelector.tsx`
- Test: `components/player/__tests__/VoiceAudition.test.tsx`

**Interfaces:**
- Produces: `VoiceAudition({ providerId, voiceId, voiceName }: { providerId: string; voiceId: string; voiceName: string })`. `VoiceSelector` gains a required `providerId: string` prop.

- [ ] **Step 1: Write the failing test**

Create `components/player/__tests__/VoiceAudition.test.tsx`:

```tsx
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { VoiceAudition } from '../VoiceAudition'

const fetchMock = vi.fn()

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => vi.unstubAllGlobals())

describe('hearing a voice before committing to it', () => {
  it('offers the voice when its clip exists', async () => {
    fetchMock.mockResolvedValue({ ok: true })
    render(<VoiceAudition providerId="kokoro" voiceId="af_heart" voiceName="Heart" />)
    expect(await screen.findByRole('button', { name: 'Hear Heart' })).toBeDefined()
  })

  it('offers nothing when there is no clip', async () => {
    // Every Gemini voice, and any deployment that has not made the clips.
    // A button that plays silence is worse than no button.
    fetchMock.mockResolvedValue({ ok: false, status: 404 })
    render(<VoiceAudition providerId="gemini" voiceId="Kore" voiceName="Kore" />)
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(screen.queryByRole('button', { name: /hear/i })).toBeNull()
  })
})
```

- [ ] **Step 2: Run it and watch it fail**

```bash
npx vitest run components/player/__tests__/VoiceAudition.test.tsx
```

Expected: FAIL — module not found.

- [ ] **Step 3: Write the component**

Create `components/player/VoiceAudition.tsx`:

```tsx
'use client'

import { useEffect, useRef, useState } from 'react'
import { Square, Volume2 } from 'lucide-react'

/**
 * Hear a narrator before committing a book to one.
 *
 * One button beside the selector, not one per voice: VoiceSelector is a
 * native <select>, a button cannot live inside an <option>, and the native
 * picker is what gives a phone its wheel selector - the one part of
 * generation a phone can take part in.
 *
 * The clips are static files, so hearing a voice costs no model download.
 */
export function VoiceAudition({
  providerId,
  voiceId,
  voiceName,
}: {
  providerId: string
  voiceId: string
  voiceName: string
}) {
  const src = `/voices/${providerId}/${voiceId}.mp3`
  const [available, setAvailable] = useState(false)
  const [playing, setPlaying] = useState(false)
  const audio = useRef<HTMLAudioElement | null>(null)

  // HEAD, not GET: this asks whether the clip exists, it does not want the
  // bytes yet. Absent is a valid state - every Gemini voice is absent.
  useEffect(() => {
    let cancelled = false
    setAvailable(false)
    setPlaying(false)
    audio.current?.pause()
    fetch(src, { method: 'HEAD' })
      .then((res) => !cancelled && setAvailable(res.ok))
      .catch(() => !cancelled && setAvailable(false))
    return () => {
      cancelled = true
    }
  }, [src])

  // One element for every voice. Twenty-eight decoders held open for a
  // control pressed once would be waste.
  useEffect(() => {
    const el = new Audio()
    audio.current = el
    const done = () => setPlaying(false)
    el.addEventListener('ended', done)
    el.addEventListener('error', done)
    return () => {
      el.pause()
      el.removeEventListener('ended', done)
      el.removeEventListener('error', done)
    }
  }, [])

  if (!available) return null

  const toggle = () => {
    const el = audio.current
    if (!el) return
    if (playing) {
      el.pause()
      setPlaying(false)
      return
    }
    el.src = src
    el.currentTime = 0
    void el.play().then(
      () => setPlaying(true),
      () => setPlaying(false),
    )
  }

  const label = playing ? `Stop ${voiceName}` : `Hear ${voiceName}`
  // The state is carried by the icon, the name and aria-pressed - never by
  // colour alone.
  return (
    <button
      type="button"
      onClick={toggle}
      aria-pressed={playing}
      aria-label={label}
      title={label}
      className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-rule text-ink-soft transition-colors hover:border-rule-strong hover:text-ink aria-pressed:border-ink aria-pressed:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
    >
      {playing ? <Square aria-hidden className="h-3.5 w-3.5" /> : <Volume2 aria-hidden className="h-4 w-4" />}
    </button>
  )
}
```

- [ ] **Step 4: Render it beside the select**

In `components/player/VoiceSelector.tsx`: import `VoiceAudition`, add
`providerId: string` to the props type and destructure, and wrap the
existing `<select>` so the button sits beside it:

```tsx
      <div className="flex items-center gap-2">
        {/* the existing <select> element, unchanged */}
        <VoiceAudition
          providerId={providerId}
          voiceId={value}
          voiceName={voices.find((v) => v.id === value)?.name ?? value}
        />
      </div>
```

- [ ] **Step 5: Give every call site the prop**

```bash
grep -rn "<VoiceSelector" app components
```

`SynthesisPanel` and `PlayerBar` both hold a `providerId`; pass it. Update
any test that renders `VoiceSelector` directly.

- [ ] **Step 6: Run, then mutate**

```bash
npx vitest run components/player/__tests__/VoiceAudition.test.tsx
```

Expected: PASS. Change `if (!available) return null` to
`if (false) return null`; the second test must FAIL. Revert.

- [ ] **Step 7: Commit**

```bash
git add components/player/VoiceAudition.tsx components/player/VoiceSelector.tsx components/player/__tests__/VoiceAudition.test.tsx
git add -u components
git commit -m "feat: hear a narrator before committing a book to one

Choosing a voice meant reading a one-line description and then spending
twenty minutes of inference to find out. The clips are static files, so
hearing one costs no model download and works on a phone.

One button beside the selector rather than one per voice: the selector
is a native <select>, a button cannot live inside an option, and the
native picker is what gives a phone its wheel selector.

A missing clip renders nothing. Every Gemini voice is missing, by
decision, and so is any deployment that has not made the clips.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: "Already on this device", and a sentence that was false

**Files:**
- Create: `lib/model-cache.ts`
- Test: `lib/__tests__/model-cache.test.ts`
- Modify: `components/synthesis/SynthesisPanel.tsx`, `docs/going-public.md`

**Interfaces:**
- Consumes: `KOKORO_MODEL_ID` from `@/lib/adapters/tts/kokoro-backend`.
- Produces: `modelCached(): Promise<boolean>`.

transformers.js caches the model in the Cache API under
`transformers-cache` (confirmed in
`node_modules/@huggingface/transformers/dist/transformers.web.js`).

- [ ] **Step 1: Write the failing test**

Create `lib/__tests__/model-cache.test.ts`:

```ts
import { describe, it, expect, vi, afterEach } from 'vitest'
import { modelCached } from '../model-cache'
import { KOKORO_MODEL_ID } from '@/lib/adapters/tts/kokoro-backend'

afterEach(() => vi.unstubAllGlobals())

function stubCache(urls: string[]) {
  vi.stubGlobal('caches', {
    open: vi.fn().mockResolvedValue({
      keys: vi.fn().mockResolvedValue(urls.map((url) => ({ url }))),
    }),
  })
}

describe('whether the voice model is already here', () => {
  it('says so when the model file is in the cache', async () => {
    stubCache([`https://huggingface.co/${KOKORO_MODEL_ID}/resolve/main/onnx/model.onnx`])
    expect(await modelCached()).toBe(true)
  })

  it('says not when nothing matching is cached', async () => {
    // A wrong "already here" would skip telling someone about a 326MB
    // download they are about to start on a metered connection.
    stubCache(['https://example.com/unrelated.onnx'])
    expect(await modelCached()).toBe(false)
  })

  it('says not when the cache cannot be opened', async () => {
    vi.stubGlobal('caches', { open: vi.fn().mockRejectedValue(new Error('denied')) })
    expect(await modelCached()).toBe(false)
  })
})
```

- [ ] **Step 2: Run it and watch it fail**

```bash
npx vitest run lib/__tests__/model-cache.test.ts
```

- [ ] **Step 3: Write `lib/model-cache.ts`**

```ts
import { KOKORO_MODEL_ID } from '@/lib/adapters/tts/kokoro-backend'

/** The Cache API bucket transformers.js stores downloaded model files in. */
const TRANSFORMERS_CACHE = 'transformers-cache'

/**
 * Whether this browser already holds the voice model.
 *
 * Only used to change one sentence: someone who downloaded the model last
 * week should not be warned about a 326MB download they will not make.
 * Any doubt answers false, because the cost of a wrong "yes" is a download
 * nobody was told about.
 */
export async function modelCached(): Promise<boolean> {
  try {
    if (typeof caches === 'undefined') return false
    const cache = await caches.open(TRANSFORMERS_CACHE)
    const keys = await cache.keys()
    return keys.some((req) => req.url.includes(KOKORO_MODEL_ID) && req.url.includes('.onnx'))
  } catch {
    return false
  }
}
```

- [ ] **Step 4: Run, then mutate**

Expected: PASS. Make the function return `true` unconditionally inside the
`try`; the second test must FAIL. Revert.

- [ ] **Step 5: Use it in `SynthesisPanel`, and fix the false sentence**

The paragraph at `components/synthesis/SynthesisPanel.tsx:435` reads:

```
Audio is generated on this device — no API key, no quota, and the text never leaves
your browser. The voice model is a 326MB download the first time, cached afterwards,
and a full book takes tens of minutes. …
```

"The text never leaves your browser" is false — the book's text is stored
in Postgres. `app/privacy/page.tsx`'s header comment already knows this and
is the reference for accurate wording.

Add state and an effect near the other state in the component:

```tsx
  const [modelHere, setModelHere] = useState(false)
  useEffect(() => {
    if (!isBrowserProvider) return
    let cancelled = false
    void modelCached().then((here) => !cancelled && setModelHere(here))
    return () => {
      cancelled = true
    }
  }, [isBrowserProvider])
```

and change the paragraph's first two sentences to:

```tsx
          Audio is generated on this device — no API key, no quota, and the text is never
          sent to a voice service.{' '}
          {modelHere
            ? 'The voice model is already on this device, '
            : 'The voice model is a 326MB download the first time, cached afterwards, '}
          and a full book takes tens of minutes.
```

Leave the rest of the paragraph exactly as it is. Import `modelCached`.

- [ ] **Step 6: The same overclaim in `docs/going-public.md`**

```bash
grep -n "never leaves" docs/going-public.md
```

Rewrite each hit to say what is true: the text is stored on the server; the
narration is made on the device and is never sent to a voice service. Do
**not** touch `docs/product-brief.md` — it says the *audio* never leaves the
machine, which is true on a browser-storage deployment.

- [ ] **Step 7: Run the panel tests**

```bash
npx vitest run components/synthesis/__tests__/SynthesisPanel.test.tsx lib/__tests__/model-cache.test.ts
```

If a panel test asserted the old wording, update it — it pinned copy.

- [ ] **Step 8: Commit**

```bash
git add lib/model-cache.ts lib/__tests__/model-cache.test.ts components/synthesis/SynthesisPanel.tsx docs/going-public.md
git add -u components
git commit -m "fix: stop claiming the text never leaves the browser

The generate panel said the text never leaves your browser. It does:
the book's text is stored in Postgres, and the privacy page already says
so. The true claim is narrower - it is never sent to a voice service -
and that is what the panel says now. going-public.md made the same
overclaim.

Alongside, the panel stops warning about a 326MB download to someone
who already made it. transformers.js keeps the model in the Cache API,
and any doubt answers no, because a wrong yes hides a download.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: The clips, the doc, and shipping branch 1

**Files:** Create `docs/voice-samples.md`; create `public/voices/kokoro/*.mp3`.

**The executor cannot make the Kokoro clips.** Kokoro needs WebGPU, so it
needs a real browser. Ship the control and the doc; the owner runs the
snippet. Say so in the PR.

- [ ] **Step 1: Read the model document**

```bash
sed -n '1,120p' docs/sample-book.md
```

Mirror its structure exactly: what you need, the steps, the console
snippet, where the output goes.

- [ ] **Step 2: Choose the line**

```bash
python3 -c "import json; d=json.load(open('public/sample/sample.json')); print(d['chunks'][1]['rawText'][:500])"
```

One complete sentence, verbatim. Prose, not a pangram.

- [ ] **Step 3: Write `docs/voice-samples.md`**

It contains: the chosen sentence, verbatim; that the voice ids come from
`lib/adapters/tts/kokoro-voices.ts` (28); a browser console snippet, run on a
book page, that loads the app's own Kokoro worker, synthesises the sentence
in each voice at 64 kbps mono and downloads one zip; the target path
`public/voices/kokoro/<voiceId>.mp3`; the expected size (~25KB each, ~700KB
total); and that Gemini clips are deliberately absent — paid API, and the
owner is not spending on APIs.

Model the snippet on the one in `docs/sample-book.md`, which already
reaches into the running app from the console. If the worker cannot be
reached from the console the same way, say exactly what is needed instead —
do not publish a snippet you have not run.

- [ ] **Step 4: Verify**

```bash
npm test
```
```bash
npm run typecheck
```
```bash
npm run build:verify
```

All exit 0, read directly. No dev server up during the build.

- [ ] **Step 5: Look at it in the user's Chrome**

Start the dev server. On a book page with Kokoro: with no clips yet, **no**
button appears. Drop any short mp3 at `public/voices/kokoro/af_heart.mp3`
temporarily, reload: the button appears beside the selector, its accessible
name is "Hear Heart", pressing it plays and switches to "Stop Heart". At
375px the selector row does not wrap badly. Remove the temporary file.
Stop the server.

- [ ] **Step 6: Commit, push, PR, merge**

```bash
git add docs/voice-samples.md
git commit -m "docs: how to make the voice audition clips

Kokoro needs WebGPU, so the clips can only be made in a real browser.
This carries the snippet and the sentence so they can be made - and
remade identically. Prose rather than a pangram, because a narrator is
chosen for commas and long clauses, not for phonemes.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
git push -u origin feat/voice-audition
```

Open the PR. The body must say plainly: **the clips are not included; run
the snippet in `docs/voice-samples.md` and commit the 28 files.** Then parse
the check state and merge only on `pass`.

---

# 2 — `feat/marks-index`

- [ ] **Setup**

```bash
git fetch origin main
git checkout -b feat/marks-index origin/main
```

### Task 4: Shared marks state, and one seek

**Files:**
- Create: `stores/marksStore.ts`, `hooks/useListenFrom.ts`
- Modify: `hooks/useMarks.ts`, `components/reader/ReaderWithHighlight.tsx`

**Interfaces:**
- Produces:
  ```ts
  // stores/marksStore.ts
  export type MarksState = {
    marks: ReaderMark[]
    chunks: ReaderChunk[]
    setMarks: (next: ReaderMark[] | ((prev: ReaderMark[]) => ReaderMark[])) => void
    setChunks: (chunks: ReaderChunk[]) => void
  }
  export const useMarksStore: UseBoundStore<StoreApi<MarksState>>

  // hooks/useListenFrom.ts
  export function useListenFrom(timeline: Timeline): (chunkIndex: number, charOffset: number) => void
  ```

This is a refactor. **Behaviour must not change**; the existing reader and
marks tests are the proof.

- [ ] **Step 1: The store**

Create `stores/marksStore.ts`:

```ts
import { create } from 'zustand'
import type { ReaderChunk, ReaderMark } from '@/components/reader/ReaderPane'

/**
 * The marks in the open book, and the passages they point into.
 *
 * A store rather than useMarks' own state because the index that lists
 * them opens from the running head - a different tree, under a server
 * component that cannot hand anything down. readerStore exists for the
 * same reason.
 *
 * The chunks are the ones the reader already holds, published here by
 * reference. Sending them from the server a second time would put the
 * whole book's text in the page payload twice.
 */
export type MarksState = {
  marks: ReaderMark[]
  chunks: ReaderChunk[]
  setMarks: (next: ReaderMark[] | ((prev: ReaderMark[]) => ReaderMark[])) => void
  setChunks: (chunks: ReaderChunk[]) => void
}

export const useMarksStore = create<MarksState>((set) => ({
  marks: [],
  chunks: [],
  setMarks: (next) =>
    set((s) => ({ marks: typeof next === 'function' ? next(s.marks) : next })),
  setChunks: (chunks) => set({ chunks }),
}))
```

- [ ] **Step 2: `useMarks` uses it**

In `hooks/useMarks.ts`, replace

```ts
  const [marks, setMarks] = useState<ReaderMark[]>(initial)

  useEffect(() => setMarks(initial), [initial])
```

with

```ts
  const marks = useMarksStore((s) => s.marks)
  const setMarks = useMarksStore((s) => s.setMarks)

  useEffect(() => setMarks(initial), [initial, setMarks])
```

Every existing `setMarks(...)` call in the file keeps working — the store's
setter takes a value or an updater, exactly like `useState`'s. Remove
`useState` from the import only if nothing else uses it.

- [ ] **Step 3: The seek hook**

Create `hooks/useListenFrom.ts` with the body of today's `onJumpToChunk`,
moved **verbatim**, comments included:

```ts
'use client'

import { useCallback } from 'react'
import type { Timeline } from '@/lib/player/timeline'
import { elapsedMsForChar } from '@/lib/player/highlight'
import { usePlayerStore } from '@/stores/playerStore'
import { useReaderStore } from '@/stores/readerStore'

/**
 * Listen from a character in a passage.
 *
 * The one map from text to time. The chunk bars and the notes index both
 * go through it; two copies of this map is how the reader and the voice
 * drift apart.
 */
export function useListenFrom(timeline: Timeline) {
  const setPosition = usePlayerStore((s) => s.setPosition)
  const play = usePlayerStore((s) => s.play)
  const setFollowing = useReaderStore((s) => s.setFollowing)

  return useCallback(
    (chunkIndex: number, charOffset: number) => {
      // From the TIMELINE, not the entries prop. The timeline is what the
      // highlight is apportioned against, and it carries the durations of
      // audio generated in this browser; the prop still has null for them.
      // Reading a different duration here than the highlight reads is the
      // one way this could land somewhere the highlight disagrees with.
      const target = timeline.slots.find((s) => s.chunkIndex === chunkIndex)
      const at = target
        ? elapsedMsForChar(target.sentenceOffsets, charOffset, target.durationMs)
        : 0
      setPosition(chunkIndex, at)
      play()
      setFollowing(true)
    },
    [timeline, setPosition, play, setFollowing],
  )
}
```

- [ ] **Step 4: `ReaderWithHighlight` uses the hook and publishes its chunks**

In `components/reader/ReaderWithHighlight.tsx`: replace the whole
`onJumpToChunk` `useCallback` (lines ~114–141, including its doc comment's
last paragraph) with

```tsx
  /**
   * Listen from the part of the passage that was clicked, not from the
   * passage's top. A chunk runs to ~900 characters and regularly covers
   * three paragraphs; see useListenFrom for why the map is shared.
   */
  const onJumpToChunk = useListenFrom(timeline)

  // The notes index slices its text from these; see marksStore.
  const setChunks = useMarksStore((s) => s.setChunks)
  useEffect(() => setChunks(chunks), [chunks, setChunks])
```

Remove `setPosition`, `play` and — if nothing else uses it — `setFollowing`
from the component. Import `useListenFrom`, `useMarksStore`, `useEffect`.

- [ ] **Step 5: Prove nothing changed**

```bash
npx vitest run components/reader hooks lib/reader
```

Exit 0, read directly. These include the "third paragraph" test for the
seek; a refactor that moved the map wrongly fails it.

- [ ] **Step 6: Commit**

```bash
git add stores/marksStore.ts hooks/useListenFrom.ts hooks/useMarks.ts components/reader/ReaderWithHighlight.tsx
git commit -m "refactor: share the marks and the text-to-time seek

The notes index opens from the running head, a different tree from the
reader and under a server component, so marks made in this session have
to live somewhere both can see - the same reason readerStore exists.

The seek from a character to a time moves out of ReaderWithHighlight
verbatim so that Listen in the index can use the same map. Two copies
of it is how the voice and the text drift apart.

No behaviour changes.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Marks in reading order, as Markdown

**Files:**
- Create: `lib/reader/marks-index.ts`
- Test: `lib/reader/__tests__/marks-index.test.ts`

**Interfaces:**
- Consumes: `ReaderMark`, `ReaderChunk` (from `components/reader/ReaderPane.tsx`), `ChapterStart`, `chapterAt` (from `lib/reader/chapter-position.ts`), `exportFilename`, `Id3Meta`.
- Produces:
  ```ts
  export type MarkRow = {
    id: string
    chunkIndex: number
    start: number
    chapterTitle: string
    text: string
    note: string | null
    colour: ReaderMark['colour']
  }
  export function marksIndex(marks: ReaderMark[], chunks: ReaderChunk[], starts: ChapterStart[]): MarkRow[]
  export function notesMarkdown(rows: MarkRow[], meta: Id3Meta): string
  export function notesFilename(meta: Id3Meta): string
  ```

- [ ] **Step 1: Write the failing test**

Create `lib/reader/__tests__/marks-index.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { marksIndex, notesMarkdown, notesFilename } from '../marks-index'
import type { ReaderChunk, ReaderMark } from '@/components/reader/ReaderPane'

const chunks: ReaderChunk[] = [
  { id: 'k0', chapterId: 'c1', index: 0, rawText: 'The first passage here.' },
  { id: 'k1', chapterId: 'c1', index: 1, rawText: 'The second passage here.' },
  { id: 'k2', chapterId: 'c2', index: 2, rawText: 'The third passage here.' },
]
const starts = [
  { startIndex: 0, chapterId: 'c1', title: 'One' },
  { startIndex: 2, chapterId: 'c2', title: 'Two' },
]
const mark = (id: string, chunkId: string, start: number, end: number, note?: string): ReaderMark => ({
  id, chunkId, start, end, colour: 'yellow', style: 'highlight', note: note ?? null,
})

describe('finding the notes you made', () => {
  it('lists a mark made later but earlier in the book first', () => {
    // listMarks returns creation order. Re-reading your marks is re-reading
    // the book, so the book's order is the only one that makes sense.
    const rows = marksIndex([mark('late', 'k0', 4, 9), mark('early', 'k2', 4, 9)].reverse(), chunks, starts)
    expect(rows.map((r) => r.id)).toEqual(['late', 'early'])
    expect(rows[0].text).toBe('first')
    expect(rows[1].chapterTitle).toBe('Two')
  })

  it('writes Markdown a person would paste into their own notes', () => {
    const rows = marksIndex([mark('m', 'k1', 4, 10, 'why it matters')], chunks, starts)
    expect(notesMarkdown(rows, { title: 'Book', author: 'Author' })).toBe(
      '# Book — Author\n\n## One\n\n> second\n\nwhy it matters\n',
    )
  })

  it('names the file after the book, as the audio export does', () => {
    expect(notesFilename({ title: 'Book', author: 'Author' })).toBe('Book - Author-notes.md')
  })
})
```

- [ ] **Step 2: Run it and watch it fail**

```bash
npx vitest run lib/reader/__tests__/marks-index.test.ts
```

- [ ] **Step 3: Write `lib/reader/marks-index.ts`**

```ts
import type { ReaderChunk, ReaderMark } from '@/components/reader/ReaderPane'
import { chapterAt, type ChapterStart } from '@/lib/reader/chapter-position'
import { exportFilename } from '@/lib/audio/export'
import type { Id3Meta } from '@/lib/audio/id3'

export type MarkRow = {
  id: string
  chunkIndex: number
  start: number
  chapterTitle: string
  text: string
  note: string | null
  colour: ReaderMark['colour']
}

/**
 * Every mark, in the order the book reads.
 *
 * A mark stores offsets, not words; the words are sliced from the passage.
 * A mark whose passage is not in `chunks` (front matter the reader has not
 * opened) is skipped rather than listed with no text.
 */
export function marksIndex(
  marks: ReaderMark[],
  chunks: ReaderChunk[],
  starts: ChapterStart[],
): MarkRow[] {
  const byId = new Map(chunks.map((c) => [c.id, c]))
  const rows: MarkRow[] = []
  for (const m of marks) {
    const chunk = byId.get(m.chunkId)
    if (!chunk) continue
    rows.push({
      id: m.id,
      chunkIndex: chunk.index,
      start: m.start,
      chapterTitle: chapterAt(starts, chunk.index)?.title ?? '',
      text: chunk.rawText.slice(m.start, m.end).trim(),
      note: m.note ?? null,
      colour: m.colour,
    })
  }
  return rows.sort((a, b) => a.chunkIndex - b.chunkIndex || a.start - b.start)
}

/** Markdown for pasting into someone's own notes. Nothing they did not ask for. */
export function notesMarkdown(rows: MarkRow[], meta: Id3Meta): string {
  const out = [meta.author ? `# ${meta.title} — ${meta.author}` : `# ${meta.title}`, '']
  let chapter: string | null = null
  for (const r of rows) {
    if (r.chapterTitle !== chapter) {
      chapter = r.chapterTitle
      if (chapter) out.push(`## ${chapter}`, '')
    }
    out.push(r.text.split('\n').map((line) => `> ${line}`).join('\n'), '')
    if (r.note) out.push(r.note, '')
  }
  return out.join('\n')
}

/** The audio export's rule, not a second slug rule. */
export function notesFilename(meta: Id3Meta): string {
  return exportFilename(meta).replace(/\.mp3$/, '-notes.md')
}
```

Check `chapterAt`'s actual signature in `lib/reader/chapter-position.ts`
before relying on it; adapt the call, not the behaviour.

- [ ] **Step 4: Run, then mutate**

Expected: PASS. Remove the `.sort(...)` — the first test must FAIL. Revert.

- [ ] **Step 5: Commit**

```bash
git add lib/reader/marks-index.ts lib/reader/__tests__/marks-index.test.ts
git commit -m "feat: marks in reading order, and as Markdown

listMarks returns creation order. Someone reading back through their
marks is re-reading the book, so the index sorts by passage and then by
position within it. The Markdown is for pasting into a person's own
notes, and the filename follows the audio export's rule rather than
inventing a second one.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: `Sheet`

**Files:** Create `components/chrome/Sheet.tsx`.

**Interfaces:**
- Produces: `Sheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode })`.

Built on the native `<dialog>` with `showModal()`: Esc, the focus trap,
focus restore and an inert page come from the platform. Right-hand at `md`
and up, a bottom sheet below. Flat: a rule line, no blur, no shadow stack.

No dedicated test — its behaviour is the platform's. It is exercised in
the running app in Task 7 and Task 11.

- [ ] **Step 1: Write it**

```tsx
'use client'

import { useEffect, useId, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'

/**
 * A side sheet on wide screens, a bottom sheet on narrow ones.
 *
 * The native <dialog> with showModal(), because Esc, the focus trap, focus
 * restore and an inert page behind it are all the platform's job - and a
 * hand-built modal gets at least one of them wrong.
 */
export function Sheet({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean
  onClose: () => void
  title: string
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()

  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) d.showModal()
    if (!open && d.open) d.close()
  }, [open])

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      // A click on the dialog element itself, not its contents, is a click
      // on the backdrop.
      onClick={(e) => {
        if (e.target === ref.current) onClose()
      }}
      className="fixed m-0 mt-auto max-h-[85vh] w-full max-w-none border-t border-rule bg-ground p-0 text-ink backdrop:bg-ink/30 md:ml-auto md:mt-0 md:h-full md:max-h-none md:w-[26rem] md:border-l md:border-t-0"
    >
      <div className="flex items-center justify-between gap-4 border-b border-rule px-5 py-3">
        <h2 id={titleId} className="font-band text-sm font-semibold text-ink">
          {title}
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="grid h-8 w-8 place-items-center rounded-full text-ink-soft hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
        >
          <X aria-hidden className="h-4 w-4" />
        </button>
      </div>
      <div className="overflow-y-auto px-5 py-4">{children}</div>
    </dialog>
  )
}
```

- [ ] **Step 2: Typecheck and commit**

```bash
npm run typecheck
```

```bash
git add components/chrome/Sheet.tsx
git commit -m "feat: a sheet built on the native dialog

Esc, the focus trap, focus restore and the inert page behind it all come
from showModal(), which a hand-built modal gets at least one of wrong.
Side sheet on wide screens, bottom sheet on narrow ones, flat - a rule
line, not a shadow stack. Built generically: the notes index and the
contents list on phones both use it.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: The notes index

**Files:**
- Create: `components/reader/MarksIndex.tsx`, `components/reader/NotesButton.tsx`
- Test: `components/reader/__tests__/MarksIndex.test.tsx`
- Modify: `app/globals.css`, `app/books/[id]/page.tsx`

**Interfaces:**
- Consumes: `useMarksStore` (Task 4), `useListenFrom` (Task 4), `marksIndex`, `notesMarkdown`, `notesFilename`, `MarkRow` (Task 5), `Sheet` (Task 6), `useLocalTimeline`, `useBookEntriesValue`.
- Produces:
  ```ts
  MarksIndex({ rows, playable, onJump, onListen }: {
    rows: MarkRow[]
    playable: Set<number>   // chunk indexes with audio in THIS browser
    onJump: (id: string) => void
    onListen: (row: MarkRow) => void
  })
  NotesButton({ starts, meta }: { starts: ChapterStart[]; meta: Id3Meta })
  ```

`MarksIndex` is the list and is tested directly. `NotesButton` owns the
store, the timeline, the sheet and the export.

- [ ] **Step 1: Write the failing test**

Create `components/reader/__tests__/MarksIndex.test.tsx`:

```tsx
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MarksIndex } from '../MarksIndex'
import type { MarkRow } from '@/lib/reader/marks-index'

const row = (id: string, chunkIndex: number): MarkRow => ({
  id, chunkIndex, start: 0, chapterTitle: 'One', text: `text ${id}`, note: null, colour: 'pink',
})

describe('the notes index', () => {
  it('will not offer to play a passage this device has no audio for', () => {
    // A phone has the text and the marks and usually no audio. Listen must
    // say why it cannot, rather than play silence or nothing.
    render(
      <MarksIndex rows={[row('a', 0), row('b', 1)]} playable={new Set([0])} onJump={vi.fn()} onListen={vi.fn()} />,
    )
    const listens = screen.getAllByRole('button', { name: /listen/i })
    expect((listens[0] as HTMLButtonElement).disabled).toBe(false)
    expect((listens[1] as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText('No audio for this passage on this device.')).toBeDefined()
  })
})
```

- [ ] **Step 2: Run it and watch it fail**

```bash
npx vitest run components/reader/__tests__/MarksIndex.test.tsx
```

- [ ] **Step 3: Write `MarksIndex.tsx`**

```tsx
'use client'

import { useId, useMemo, useState } from 'react'
import type { MarkRow } from '@/lib/reader/marks-index'
import type { ReaderMark } from '@/components/reader/ReaderPane'

const COLOUR_NAME: Record<ReaderMark['colour'], string> = {
  yellow: 'Yellow', green: 'Green', blue: 'Blue', pink: 'Pink', purple: 'Purple',
}
const SWATCH: Record<ReaderMark['colour'], string> = {
  yellow: 'bg-mark-yellow', green: 'bg-mark-green', blue: 'bg-mark-blue', pink: 'bg-mark-pink', purple: 'bg-mark-purple',
}

/**
 * Every mark in the book, grouped under its chapter, in reading order.
 *
 * The colour is a swatch AND its name, because colour is never the only
 * carrier. Jump works with no audio at all; Listen says plainly when this
 * device has none for the passage.
 */
export function MarksIndex({
  rows,
  playable,
  onJump,
  onListen,
}: {
  rows: MarkRow[]
  playable: Set<number>
  onJump: (id: string) => void
  onListen: (row: MarkRow) => void
}) {
  const [colour, setColour] = useState<ReaderMark['colour'] | null>(null)
  const noAudioId = useId()

  const counts = useMemo(() => {
    const c = new Map<ReaderMark['colour'], number>()
    for (const r of rows) c.set(r.colour, (c.get(r.colour) ?? 0) + 1)
    return c
  }, [rows])

  const shown = colour ? rows.filter((r) => r.colour === colour) : rows

  const chip = 'rounded-full border border-rule px-3 py-1 font-band text-xs text-ink-soft aria-pressed:border-ink aria-pressed:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]'

  let lastChapter: string | null = null
  return (
    <div>
      <p id={noAudioId} className="sr-only">No audio for this passage on this device.</p>

      <div className="mb-5 flex flex-wrap gap-2" role="group" aria-label="Filter by colour">
        <button type="button" aria-pressed={colour === null} onClick={() => setColour(null)} className={chip}>
          All {rows.length}
        </button>
        {[...counts].map(([c, n]) => (
          <button key={c} type="button" aria-pressed={colour === c} onClick={() => setColour(c)} className={`${chip} inline-flex items-center gap-1.5`}>
            <span aria-hidden className={`h-2.5 w-2.5 rounded-full ${SWATCH[c]}`} />
            {COLOUR_NAME[c]} {n}
          </button>
        ))}
      </div>

      <ol className="space-y-5">
        {shown.map((r) => {
          const heading = r.chapterTitle !== lastChapter ? r.chapterTitle : null
          lastChapter = r.chapterTitle
          const canListen = playable.has(r.chunkIndex)
          return (
            <li key={r.id}>
              {heading ? (
                <h3 className="mb-2 font-band text-xs font-semibold uppercase tracking-[0.12em] text-ink-faint">{heading}</h3>
              ) : null}
              <p className={`rounded-sm px-2 py-1 text-[17px] leading-relaxed text-ink ${SWATCH[r.colour]}`}>{r.text}</p>
              <p className="mt-1 font-band text-[11px] text-ink-faint">{COLOUR_NAME[r.colour]}</p>
              {r.note ? <p className="mt-1.5 text-[15px] leading-relaxed text-ink-soft">{r.note}</p> : null}
              <div className="mt-2 flex gap-3 font-band text-sm">
                <button type="button" onClick={() => onJump(r.id)} className="text-reading underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]">
                  Jump to it
                </button>
                <button
                  type="button"
                  onClick={() => onListen(r)}
                  disabled={!canListen}
                  aria-describedby={canListen ? undefined : noAudioId}
                  className="text-reading underline underline-offset-4 disabled:cursor-not-allowed disabled:text-ink-faint disabled:no-underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
                >
                  Listen from here
                </button>
              </div>
            </li>
          )
        })}
      </ol>
    </div>
  )
}
```

- [ ] **Step 4: Run, then mutate**

Expected: PASS. Change `disabled={!canListen}` to `disabled={false}`; the
test must FAIL. Revert.

- [ ] **Step 5: The jump's outline**

Append to `app/globals.css`:

```css
/* The notes index's jump: where the eye should land, for a moment. */
[data-mark][data-flash] {
  outline: 2px solid var(--focus);
  outline-offset: 2px;
}
```

- [ ] **Step 6: Write `NotesButton.tsx`**

```tsx
'use client'

import { useMemo, useState } from 'react'
import { NotebookPen } from 'lucide-react'
import { Sheet } from '@/components/chrome/Sheet'
import { MarksIndex } from './MarksIndex'
import { useMarksStore } from '@/stores/marksStore'
import { useReaderStore } from '@/stores/readerStore'
import { useListenFrom } from '@/hooks/useListenFrom'
import { useLocalTimeline } from '@/hooks/useLocalTimeline'
import { useBookEntriesValue } from '@/components/player/BookEntries'
import { marksIndex, notesMarkdown, notesFilename, type MarkRow } from '@/lib/reader/marks-index'
import type { ChapterStart } from '@/lib/reader/chapter-position'
import type { Id3Meta } from '@/lib/audio/id3'

const EMPTY_ENTRIES: never[] = []
const FLASH_MS = 1600

export function NotesButton({ starts, meta }: { starts: ChapterStart[]; meta: Id3Meta }) {
  const [open, setOpen] = useState(false)
  const marks = useMarksStore((s) => s.marks)
  const chunks = useMarksStore((s) => s.chunks)
  const setFollowing = useReaderStore((s) => s.setFollowing)
  const timeline = useLocalTimeline(useBookEntriesValue(EMPTY_ENTRIES))
  const listenFrom = useListenFrom(timeline)

  const rows = useMemo(() => marksIndex(marks, chunks, starts), [marks, chunks, starts])
  const playable = useMemo(
    () => new Set(timeline.slots.filter((s) => s.generated).map((s) => s.chunkIndex)),
    [timeline],
  )

  if (rows.length === 0) return null

  const jump = (id: string) => {
    setOpen(false)
    // Exactly what the contents list does: the reader chose a place, so the
    // narration must not drag them back.
    setFollowing(false)
    const el = document.querySelector<HTMLElement>(`[data-mark="${CSS.escape(id)}"]`)
    if (!el) return
    el.scrollIntoView({ block: 'center' })
    el.setAttribute('data-flash', '')
    window.setTimeout(() => el.removeAttribute('data-flash'), FLASH_MS)
  }

  const listen = (row: MarkRow) => {
    setOpen(false)
    // Plays on from the mark; it does not stop at the mark's end (spec 3.2).
    listenFrom(row.chunkIndex, row.start)
  }

  const exportNotes = () => {
    const blob = new Blob([notesMarkdown(rows, meta)], { type: 'text/markdown' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = notesFilename(meta)
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`Notes, ${rows.length}`}
        className="inline-flex h-8 items-center gap-1.5 rounded-full border border-rule px-2.5 font-band text-xs text-ink-soft hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
      >
        <NotebookPen aria-hidden className="h-4 w-4" />
        <span className="hidden sm:inline">Notes ·</span>
        <span className="tnum">{rows.length}</span>
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title={`Notes · ${rows.length}`}>
        <button
          type="button"
          onClick={exportNotes}
          className="mb-5 font-band text-sm text-reading underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
        >
          Export notes (.md)
        </button>
        <MarksIndex rows={rows} playable={playable} onJump={jump} onListen={listen} />
      </Sheet>
    </>
  )
}
```

The visible word "Notes ·" is dropped below `sm` so the running head fits
at 375px; the accessible name always carries it. Confirm `NotebookPen`
exists in the installed `lucide-react`; if not, use `NotebookText`.

- [ ] **Step 7: Mount it**

In `app/books/[id]/page.tsx`, inside `<TopBand …>`, before `<HeadGenerate />`:

```tsx
        <NotesButton starts={starts} meta={{ title: book.title, author: book.author }} />
```

- [ ] **Step 8: Verify**

```bash
npm test
```
```bash
npm run typecheck
```
```bash
npm run build:verify
```

All exit 0. Then in the user's Chrome, on a book with marks: the button
reads "Notes · N"; the sheet opens on the right on desktop and from the
bottom at 375px; Esc closes it and focus returns to the button; marks are
in reading order; a chip filters and has `aria-pressed`; Jump scrolls to
the mark with the outline; Listen plays from the mark where there is audio
and is disabled with its reason where there is not; a mark made or deleted
while the page is open appears or disappears in the index without a
reload; Export downloads `<Title> - <Author>-notes.md`. Both grounds.

- [ ] **Step 9: Commit, push, PR, merge**

Commit, push `feat/marks-index`, open the PR, parse the check state, merge
only on `pass`.

---

# 3 — `feat/chapter-readiness`

- [ ] **Setup**

```bash
git fetch origin main
git checkout -b feat/chapter-readiness origin/main
```

### Task 8: The arithmetic

**Files:**
- Create: `lib/reader/chapter-readiness.ts`
- Test: `lib/reader/__tests__/chapter-readiness.test.ts`

**Interfaces:**
- Consumes: `Timeline` from `lib/player/timeline.ts`. **`TimelineSlot` carries `chapterId`**, and its `durationMs` is **never null** — `buildTimeline` puts an *estimate* on an ungenerated slot so the scrubber does not resize. Only generated slots may be summed.
- Produces:
  ```ts
  export type ChapterAudio = 'none' | 'partial' | 'ready'
  export function chapterAudio(timeline: Timeline, chapterIds: string[]): Map<string, ChapterAudio>
  export function voicedSummary(
    starts: { chapterId: string; title: string }[],
    timeline: Timeline,
  ): { label: string; readyMs: number } | null
  export function formatMinutes(ms: number): string
  ```

- [ ] **Step 1: Write the failing test**

Create `lib/reader/__tests__/chapter-readiness.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { chapterAudio, voicedSummary } from '../chapter-readiness'
import type { Timeline } from '@/lib/player/timeline'

// [chunkIndex, chapterId, generated, durationMs]
function tl(slots: Array<[number, string, boolean, number]>): Timeline {
  return {
    slots: slots.map(([chunkIndex, chapterId, generated, durationMs]) => ({
      chunkIndex, chapterId, generated, durationMs, failed: false,
    })),
    totalMs: 0,
  } as unknown as Timeline
}

const starts = [
  { chapterId: 'c1', title: 'Letter 1' },
  { chapterId: 'c2', title: 'Letter 2' },
  { chapterId: 'c3', title: 'Letter 3' },
]

describe('which chapters can be heard', () => {
  it('calls a chapter with one failed passage partial, not ready', () => {
    const map = chapterAudio(tl([[0, 'c1', true, 1000], [1, 'c1', false, 1000], [2, 'c2', true, 1000]]), ['c1', 'c2', 'front'])
    expect(map.get('c1')).toBe('partial')
    expect(map.get('c2')).toBe('ready')
    // A chapter with no narrated passages - front matter - is absent.
    expect(map.has('front')).toBe(false)
  })

  it('adds up only audio that exists, never the estimates', () => {
    // The 5_000 is buildTimeline's estimate for a passage with no audio.
    // Printed as "ready to play" it would be a lie.
    const summary = voicedSummary(
      starts,
      tl([[0, 'c1', true, 60_000], [1, 'c2', true, 60_000], [2, 'c3', false, 5_000]]),
    )
    expect(summary).toEqual({ label: 'Letter 1 – Letter 2 voiced', readyMs: 120_000 })
  })
})
```

- [ ] **Step 2: Run it and watch it fail**

```bash
npx vitest run lib/reader/__tests__/chapter-readiness.test.ts
```

- [ ] **Step 3: Write `lib/reader/chapter-readiness.ts`**

```ts
import type { Timeline } from '@/lib/player/timeline'

export type ChapterAudio = 'none' | 'partial' | 'ready'

/**
 * What this browser can play of each chapter.
 *
 * From the local timeline, never the server: audio lives in the browser
 * that made it. A chapter is ready only when every narrated passage in it
 * is generated - one failed passage makes it partial. A chapter with no
 * narrated passages is absent, and shows nothing.
 */
export function chapterAudio(timeline: Timeline, chapterIds: string[]): Map<string, ChapterAudio> {
  const out = new Map<string, ChapterAudio>()
  for (const id of chapterIds) {
    const slots = timeline.slots.filter((s) => s.chapterId === id)
    if (slots.length === 0) continue
    const done = slots.filter((s) => s.generated).length
    out.set(id, done === 0 ? 'none' : done === slots.length ? 'ready' : 'partial')
  }
  return out
}

/** Minutes, or hours and minutes. Seconds are noise here. */
export function formatMinutes(ms: number): string {
  const mins = Math.max(1, Math.round(ms / 60_000))
  if (mins < 60) return `${mins} min`
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return m === 0 ? `${h} hr` : `${h} hr ${m} min`
}

/**
 * The panel's one line: "Letter 1 – Letter 3 voiced · 42 min ready to play".
 *
 * Minutes sum every GENERATED slot - an ungenerated slot carries an
 * estimated duration, and an estimate printed as fact is a lie. Null when
 * nothing is voiced yet; the panel's own count already says that.
 */
export function voicedSummary(
  starts: { chapterId: string; title: string }[],
  timeline: Timeline,
): { label: string; readyMs: number } | null {
  const audio = chapterAudio(timeline, starts.map((s) => s.chapterId))
  const ready = starts.map((s, i) => ({ ...s, i })).filter((s) => audio.get(s.chapterId) === 'ready')
  if (ready.length === 0) return null

  const consecutive = ready.every((s, n) => n === 0 || s.i === ready[n - 1].i + 1)
  const label =
    ready.length === 1
      ? `${ready[0].title} voiced`
      : consecutive
        ? `${ready[0].title} – ${ready[ready.length - 1].title} voiced`
        : `${ready.length} chapters voiced`

  const readyMs = timeline.slots.filter((s) => s.generated).reduce((sum, s) => sum + s.durationMs, 0)
  return { label, readyMs }
}
```

- [ ] **Step 4: Run, then mutate**

Expected: PASS. Mutate `.filter((s) => s.generated)` in `readyMs` to count
every slot — the second test must FAIL. Revert.

- [ ] **Step 5: Commit**

---

### Task 9: The panel line

**Files:** Modify `components/synthesis/SynthesisPanel.tsx`, `app/books/[id]/page.tsx`.

**Interfaces:**
- Consumes: `voicedSummary`, `formatMinutes` (Task 8).
- Produces: `SynthesisPanel` gains a required prop `chapterStarts: ChapterStart[]`.

- [ ] **Step 1: The prop**

In `app/books/[id]/page.tsx`, add `chapterStarts={starts}` to `<SynthesisPanel …>`.
Add `chapterStarts: ChapterStart[]` to `SynthesisPanel`'s props.

- [ ] **Step 2: The line**

`SynthesisPanel` already builds `liveTimeline`. Add:

```tsx
  const voiced = useMemo(() => voicedSummary(chapterStarts, liveTimeline), [chapterStarts, liveTimeline])
```

and render, directly above the existing "N of M passages have audio" line:

```tsx
        {voiced ? (
          <p className="font-band text-sm text-ink">
            {voiced.label} · <span className="tnum">{formatMinutes(voiced.readyMs)}</span> ready to play
          </p>
        ) : null}
```

It updates live, because `liveTimeline` does.

- [ ] **Step 3: The wake-lock sentence**

Read `hooks/useWakeLock.ts` first and say only what it does. While a run is
going, add one sentence under the progress bar:

```tsx
        {running ? (
          <p className="mt-2 text-[15px] leading-relaxed text-ink-soft">
            Keep this tab open. While it generates, your screen will not go to sleep.
          </p>
        ) : null}
```

If `useWakeLock` requests a **screen** wake lock, that wording is exact. If
it does something else, reword to match — do not publish a claim the hook
does not make true.

- [ ] **Step 4: One test**

In `components/synthesis/__tests__/SynthesisPanel.test.tsx`, add one case:
with a timeline where the first chapter is whole and the second is not, the
panel names the first as voiced and does not name the second. Follow the
file's existing fixtures. Mutate `voicedSummary`'s ready filter and watch it
fail. Revert.

- [ ] **Step 5: Commit**

---

### Task 10: Chapter state in the contents

**Files:**
- Modify: `components/reader/ChapterNav.tsx`, `app/books/[id]/page.tsx`
- Test: `components/reader/__tests__/ChapterNav.test.tsx` (existing)

**Interfaces:**
- Consumes: `chapterAudio` (Task 8), `chapterRemainingMs(timeline, starts, chunkIndex, offsetMs)` from `lib/player/timeline.ts`.
- Produces: `ChapterNav` gains an optional `onNavigate?: () => void`, called after a chapter is chosen. It no longer carries `sticky` or `max-h` classes.

- [ ] **Step 1: Make it placement-neutral**

In `components/reader/ChapterNav.tsx` the `<nav>` carries
`sticky top-28 max-h-[calc(100vh-13rem)] overflow-y-auto overscroll-contain pr-2`
with a comment explaining why `sticky top-8` alone was not enough. Move
those classes **and that comment** to the `<aside>` in
`app/books/[id]/page.tsx`, adding `self-start` so sticky works inside the
grid:

```tsx
          <aside className="sticky top-28 hidden max-h-[calc(100vh-13rem)] self-start overflow-y-auto overscroll-contain pr-2 md:block">
```

The `<nav>` keeps no positioning classes.

- [ ] **Step 2: The marks**

Inside `ChapterNav`, compute state from the local timeline:

```tsx
  const timeline = useLocalTimeline(useBookEntriesValue(EMPTY_ENTRIES))
  const offsetMs = usePlayerStore((s) => s.offsetMs)
  const audio = useMemo(() => chapterAudio(timeline, chapters.map((c) => c.id)), [timeline, chapters])
```

(`const EMPTY_ENTRIES: never[] = []` at module scope — a fresh literal each
render would re-run everything downstream.)

At the end of each row, when `audio.has(chapter.id)`:

```tsx
<AudioMark state={audio.get(chapter.id)!} />
```

with, in the same file:

```tsx
const WORD: Record<ChapterAudio, string> = { none: 'Not voiced', partial: 'Partly voiced', ready: 'Voiced' }

/** A shape and a word, never colour alone: ring, half, disc. */
function AudioMark({ state }: { state: ChapterAudio }) {
  return (
    <span className="ml-auto inline-flex shrink-0 items-center pl-2 text-ink-faint">
      <svg aria-hidden viewBox="0 0 10 10" className="h-2.5 w-2.5">
        <circle cx="5" cy="5" r="4" fill="none" stroke="currentColor" strokeWidth="1.2" />
        {state === 'ready' ? <circle cx="5" cy="5" r="4" fill="currentColor" /> : null}
        {state === 'partial' ? <path d="M5 1 A4 4 0 0 1 5 9 Z" fill="currentColor" /> : null}
      </svg>
      <span className="sr-only">{WORD[state]}</span>
    </span>
  )
}
```

Make the row's link a flex container so the mark sits at the row end
without disturbing the depth indent.

- [ ] **Step 3: The active row's hairline**

On the active row only, under its title, a 1px line showing progress
through the chapter:

```tsx
  const through = useMemo(() => {
    if (!starts || !currentId) return null
    const start = starts.find((s) => s.chapterId === currentId)
    if (!start) return null
    const total = chapterRemainingMs(timeline, starts, start.startIndex, 0)
    const left = chapterRemainingMs(timeline, starts, chunkIndex, offsetMs)
    if (total === null || left === null || total === 0) return null
    return Math.min(1, Math.max(0, 1 - left / total))
  }, [starts, currentId, timeline, chunkIndex, offsetMs])
```

```tsx
{active && through !== null ? (
  <span aria-hidden className="mt-1 block h-px w-full bg-rule">
    <span className="block h-px bg-ink-soft" style={{ width: `${through * 100}%` }} />
  </span>
) : null}
```

`aria-hidden`: it duplicates what the running head already says in words.

**No read ticks** (spec 3.3): the saved position is one pointer, and
ticking every chapter before it calls skipped chapters read.

- [ ] **Step 4: `onNavigate`**

Where the row's click handler calls `setFollowing(false)`, call
`onNavigate?.()` after it.

- [ ] **Step 5: One test**

In `components/reader/__tests__/ChapterNav.test.tsx`, add: a chapter whose
passages are all generated is announced as "Voiced", one with a failed
passage as "Partly voiced". Render inside
`<BookEntriesProvider initial={entries}>` with real `ManifestEntry` rows —
`useBookEntriesValue` falls back to an empty list without a provider, which
is why the file's existing tests are unaffected by this task and why this
one needs the provider. Mutate `chapterAudio` to
return `'ready'` for everything and watch it fail. Revert.

- [ ] **Step 6: Commit**

---

### Task 11: Contents on phones, and shipping branch 3

**Files:** Create `components/reader/ContentsButton.tsx`; modify `app/books/[id]/page.tsx`.

**Interfaces:**
- Consumes: `Sheet` (branch 2), `ChapterNav` with `onNavigate` (Task 10).
- Produces: `ContentsButton({ chapters, starts }: { chapters: ReaderChapter[]; starts: ChapterStart[] })`.

- [ ] **Step 1: Write it**

```tsx
'use client'

import { useState } from 'react'
import { ListTree } from 'lucide-react'
import { Sheet } from '@/components/chrome/Sheet'
import { ChapterNav } from './ChapterNav'
import type { ReaderChapter } from './ReaderPane'
import type { ChapterStart } from '@/lib/reader/chapter-position'

/**
 * The contents on a phone, where the left margin that holds them on a wide
 * screen does not exist. The same list, the same marks, the same active
 * row - only the placement differs.
 */
export function ContentsButton({ chapters, starts }: { chapters: ReaderChapter[]; starts: ChapterStart[] }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Contents"
        title="Contents"
        className="grid h-8 w-8 place-items-center rounded-full border border-rule text-ink-soft hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)] md:hidden"
      >
        <ListTree aria-hidden className="h-4 w-4" />
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title="Contents">
        <ChapterNav chapters={chapters} starts={starts} onNavigate={() => setOpen(false)} />
      </Sheet>
    </>
  )
}
```

- [ ] **Step 2: Mount it**

In `app/books/[id]/page.tsx`, first inside `<TopBand …>`:

```tsx
        <ContentsButton chapters={chapters} starts={starts} />
```

- [ ] **Step 3: Verify**

```bash
npm test
```
```bash
npm run typecheck
```
```bash
npm run build:verify
```

All exit 0. In the user's Chrome: at 375px a Contents button opens the
bottom sheet with the chapter list and its marks; choosing a chapter closes
the sheet and scrolls there; on desktop the sidebar still sticks and scrolls
exactly as before. The panel line reads e.g. "Letter 1 – Letter 3 voiced ·
42 min ready to play" and updates during a run. The running head fits at
375px with every new button in it. Both grounds.

- [ ] **Step 4: Commit, push, PR, merge** — parse the check state.

---

# 4 — `feat/reading-settings`

- [ ] **Setup**

```bash
git fetch origin main
git checkout -b feat/reading-settings origin/main
```

### Task 12: Values, validation, persistence

**Files:**
- Modify: `lib/db/schema.ts`
- Create: `lib/reading-settings.ts`, `lib/reading-settings-db.ts`, `app/api/settings/reading/route.ts`
- Test: `lib/__tests__/reading-settings.test.ts`
- Generated: `drizzle/00NN_*.sql`

**Interfaces:**
- Produces:
  ```ts
  // lib/reading-settings.ts — pure, safe to import in client code
  export const READING_SIZES = { small: 1.0625, standard: 1.1875, large: 1.375 } as const
  export const READING_LEADINGS = { standard: 1.75, loose: 2 } as const
  export const READING_FACES = ['literata', 'hyperlegible'] as const
  export type ReadingSettings = {
    size: keyof typeof READING_SIZES
    face: (typeof READING_FACES)[number]
    leading: keyof typeof READING_LEADINGS
  }
  export const DEFAULT_READING: ReadingSettings
  export function parseReadingSettings(body: unknown): ReadingSettings   // throws ValidationError
  export function readingVars(s: ReadingSettings): Record<string, string>

  // lib/reading-settings-db.ts — server only
  export async function readingSettingsFor(userId: string): Promise<ReadingSettings>
  export async function saveReadingSettings(userId: string, s: ReadingSettings): Promise<void>
  ```

Pure and DB are two files so the client bundle never imports the database
client — the repo's `voice.ts` / `voice-client.ts` split, for the same
reason.

- [ ] **Step 1: The columns**

In `lib/db/schema.ts`, in `userSettings`, after `defaultProvider`:

```ts
  /** 'small' | 'standard' | 'large'. */
  readingSize: text('reading_size').notNull().default('standard'),
  /** 'literata' | 'hyperlegible'. */
  readingFace: text('reading_face').notNull().default('literata'),
  /** 'standard' | 'loose'. */
  readingLeading: text('reading_leading').notNull().default('standard'),
```

- [ ] **Step 2: Generate, then apply to both databases**

```bash
npm run db:generate
```

Pure adds, so there is no rename prompt. Then, without printing `.env`:

```bash
( set -a; . ./.env; set +a; npx drizzle-kit migrate )
```
```bash
( set -a; . ./.env; set +a; DATABASE_URL="$DATABASE_URL_TEST" npx drizzle-kit migrate )
```

Both exit 0. Never `echo` either variable.

- [ ] **Step 3: Write the failing test**

Create `lib/__tests__/reading-settings.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { parseReadingSettings } from '../reading-settings'
import { ValidationError } from '@/lib/api/validation'

describe('reading settings from a request', () => {
  it('accepts the three known settings', () => {
    expect(parseReadingSettings({ size: 'large', face: 'hyperlegible', leading: 'loose' })).toEqual({
      size: 'large', face: 'hyperlegible', leading: 'loose',
    })
  })

  it('rejects anything it does not know', () => {
    // These become CSS values on the reader. An unchecked string here is a
    // way to write arbitrary CSS into somebody's page.
    expect(() => parseReadingSettings({ size: '9rem', face: 'literata', leading: 'standard' })).toThrow(ValidationError)
    expect(() => parseReadingSettings({ size: 'large', face: 'comic-sans', leading: 'standard' })).toThrow(ValidationError)
    expect(() => parseReadingSettings(null)).toThrow(ValidationError)
  })
})
```

- [ ] **Step 4: Run it and watch it fail**

```bash
npx vitest run lib/__tests__/reading-settings.test.ts
```

- [ ] **Step 5: Write `lib/reading-settings.ts`**

```ts
import { ValidationError } from '@/lib/api/validation'

export const READING_SIZES = { small: 1.0625, standard: 1.1875, large: 1.375 } as const
export const READING_LEADINGS = { standard: 1.75, loose: 2 } as const
export const READING_FACES = ['literata', 'hyperlegible'] as const

export type ReadingSettings = {
  size: keyof typeof READING_SIZES
  face: (typeof READING_FACES)[number]
  leading: keyof typeof READING_LEADINGS
}

export const DEFAULT_READING: ReadingSettings = { size: 'standard', face: 'literata', leading: 'standard' }

const isKey = <T extends object>(o: T, v: unknown): v is keyof T =>
  typeof v === 'string' && Object.prototype.hasOwnProperty.call(o, v)

/** Only the known names get through: they become CSS on the reader. */
export function parseReadingSettings(body: unknown): ReadingSettings {
  if (!body || typeof body !== 'object') throw new ValidationError('Expected reading settings')
  const { size, face, leading } = body as Record<string, unknown>
  if (!isKey(READING_SIZES, size)) throw new ValidationError('Unknown size')
  if (typeof face !== 'string' || !(READING_FACES as readonly string[]).includes(face)) {
    throw new ValidationError('Unknown face')
  }
  if (!isKey(READING_LEADINGS, leading)) throw new ValidationError('Unknown spacing')
  return { size, face: face as ReadingSettings['face'], leading }
}

/** The CSS variables the reader reads. Applied inline, so first paint is right. */
export function readingVars(s: ReadingSettings): Record<string, string> {
  return {
    '--reading-size': `${READING_SIZES[s.size]}rem`,
    '--reading-leading': String(READING_LEADINGS[s.leading]),
    '--reading-face':
      s.face === 'hyperlegible'
        ? 'var(--font-hyperlegible), var(--font-literata), Georgia, serif'
        : 'var(--font-literata), Georgia, serif',
  }
}
```

Confirm `ValidationError`'s constructor takes a message in
`lib/api/validation.ts`; adapt the calls if not.

- [ ] **Step 6: Run, then mutate**

Expected: PASS. Make `isKey` return `true` always — the second test must
FAIL. Revert.

- [ ] **Step 7: Write `lib/reading-settings-db.ts`**

```ts
import { eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { userSettings } from '@/lib/db/schema'
import { DEFAULT_READING, parseReadingSettings, type ReadingSettings } from './reading-settings'

/** The reader's saved settings, or the defaults. Never throws for a bad row. */
export async function readingSettingsFor(userId: string): Promise<ReadingSettings> {
  const [row] = await db
    .select({ size: userSettings.readingSize, face: userSettings.readingFace, leading: userSettings.readingLeading })
    .from(userSettings)
    .where(eq(userSettings.userId, userId))
    .limit(1)
  if (!row) return DEFAULT_READING
  try {
    return parseReadingSettings(row)
  } catch {
    return DEFAULT_READING
  }
}

export async function saveReadingSettings(userId: string, s: ReadingSettings): Promise<void> {
  const values = { readingSize: s.size, readingFace: s.face, readingLeading: s.leading }
  await db
    .insert(userSettings)
    .values({ userId, ...values })
    .onConflictDoUpdate({ target: userSettings.userId, set: values })
}
```

- [ ] **Step 8: The route**

Create `app/api/settings/reading/route.ts`. Read
`app/api/settings/route.ts` first and follow its shape — `withRoute`, its
`currentUser()` pattern for 401, a 400 for invalid JSON, a 400 for a
`ValidationError`, a 500 logged via `log.log` otherwise. It exports **only**
`PUT`:

```ts
import { NextResponse } from 'next/server'
import { requireUserId } from '@/lib/auth'
import { isUnauthorized, ValidationError } from '@/lib/api/validation'
import { withRoute } from '@/lib/api/with-route'
import { parseReadingSettings } from '@/lib/reading-settings'
import { saveReadingSettings } from '@/lib/reading-settings-db'

export const PUT = withRoute('settings.reading.put', async (request: Request, _context, log) => {
  let userId: string
  try {
    userId = await requireUserId()
  } catch (err) {
    if (isUnauthorized(err)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    return NextResponse.json({ error: 'Authentication check failed' }, { status: 500 })
  }

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  try {
    const settings = parseReadingSettings(body)
    await saveReadingSettings(userId, settings)
    return NextResponse.json(settings)
  } catch (err) {
    if (err instanceof ValidationError) {
      return NextResponse.json({ error: err.message }, { status: 400 })
    }
    log.log({
      level: 'error',
      event: 'http.request.failed',
      route: 'settings.reading.put',
      err: err instanceof Error ? { name: err.name, message: err.message, stack: err.stack } : undefined,
    })
    return NextResponse.json({ error: 'Failed to save reading settings' }, { status: 500 })
  }
})
```

- [ ] **Step 9: The guard**

```bash
npx vitest run app/__tests__/auth-coverage.test.ts lib/__tests__/reading-settings.test.ts
```

Exit 0. The route calls `requireUserId()`, so it needs no allowlist entry.

- [ ] **Step 10: Commit**

---

### Task 13: Headings become ratios of the body

**Files:**
- Modify: `components/reader/ReaderPane.tsx`, `components/reader/__tests__/ReaderPane.test.tsx`, `DESIGN.md`

**Interfaces:**
- Produces: `READER_HEADING_RATIO` exported from `ReaderPane.tsx`, replacing `READER_HEADING_REM`.

**The trap (spec 3.4).** `READER_HEADING_REM.h3` is 1.3125rem. At `large`
the body is 1.375rem — the h3 would be smaller than its own prose, the exact
bug The Heading Outranks Its Prose Rule was written after. Headings become
multiples of the body.

- [ ] **Step 1: The ratios**

In `components/reader/ReaderPane.tsx`, replace

```ts
export const READER_HEADING_REM = { h1: 2.125, h2: 1.625, h3: 1.3125 } as const
```

with

```ts
/**
 * Headings as multiples of the body, not fixed sizes.
 *
 * Fixed rems outranked the body only at the one body size there used to be.
 * At the reader's Large (1.375rem) a fixed 1.3125rem h3 would sit BELOW its
 * own prose. These are today's sizes divided by today's body, so Standard
 * renders exactly as it always has.
 */
export const READER_HEADING_RATIO = {
  h1: 2.125 / READER_BODY_REM,
  h2: 1.625 / READER_BODY_REM,
  h3: 1.3125 / READER_BODY_REM,
} as const
```

- [ ] **Step 2: Render with the variables**

```bash
grep -n "READER_HEADING_REM\|READER_BODY_REM\|1.1875rem\|leading-\[1.75\]" components/reader/ReaderPane.tsx
```

Replace every heading font size built from `READER_HEADING_REM[level]` with

```ts
`calc(var(--reading-size, ${READER_BODY_REM}rem) * ${READER_HEADING_RATIO[level]})`
```

applied the same way the old value was (a `style` or an arbitrary Tailwind
value — keep the mechanism). Replace each prose class
`text-[1.1875rem] leading-[1.75]` with

```
text-[length:var(--reading-size,1.1875rem)] leading-[var(--reading-leading,1.75)] [font-family:var(--reading-face,var(--font-literata))]
```

The fallbacks inside `var()` are what make `/try`, which sets no variables,
render the defaults. The face applies to prose and list items only;
headings keep their own face. Afterwards, `grep` must find no
`READER_HEADING_REM` anywhere:

```bash
grep -rn "READER_HEADING_REM" app components lib
```

- [ ] **Step 3: The test**

In `components/reader/__tests__/ReaderPane.test.tsx`, the test that holds
headings above body imports `READER_HEADING_REM`. Replace its assertion with:

```ts
import { READER_BODY_REM, READER_HEADING_RATIO } from '../ReaderPane'
import { READING_SIZES } from '@/lib/reading-settings'

  it('keeps every heading above its prose at every reading size', () => {
    // A fixed 1.3125rem h3 would sit below Large's 1.375rem body.
    for (const body of Object.values(READING_SIZES)) {
      expect(body * READER_HEADING_RATIO.h3).toBeGreaterThan(body)
      expect(body * READER_HEADING_RATIO.h2).toBeGreaterThan(body * READER_HEADING_RATIO.h3)
      expect(body * READER_HEADING_RATIO.h1).toBeGreaterThan(body * READER_HEADING_RATIO.h2)
    }
  })

  it('renders Standard exactly as before', () => {
    expect(READER_BODY_REM * READER_HEADING_RATIO.h1).toBeCloseTo(2.125, 10)
    expect(READER_BODY_REM * READER_HEADING_RATIO.h2).toBeCloseTo(1.625, 10)
    expect(READER_BODY_REM * READER_HEADING_RATIO.h3).toBeCloseTo(1.3125, 10)
  })
```

Mutate `h3` to `1.0 / READER_BODY_REM` and watch the first fail. Revert.

- [ ] **Step 4: `DESIGN.md`**

```bash
grep -n "Heading Outranks\|READER_HEADING\|2.125\|1.3125" DESIGN.md
```

Update the Hierarchy table and the named rule: headings are multiples of the
body (h1 ≈ 1.789, h2 ≈ 1.368, h3 ≈ 1.105), so they outrank it at every
reading size.

- [ ] **Step 5: Run and commit**

```bash
npx vitest run components/reader
```

Exit 0. Commit.

---

### Task 14: The face

**Files:** Modify `app/layout.tsx`.

- [ ] **Step 1: Load it, not preloaded**

In `app/layout.tsx`, beside `Literata` and `Archivo`:

```ts
import { Literata, Archivo, Atkinson_Hyperlegible_Next } from 'next/font/google'

/*
 * For readers who choose it. preload: false, so nobody who has not chosen
 * it downloads it. Self-hosted at build time like the others - the Pi may
 * have no outbound network at runtime.
 */
const hyperlegible = Atkinson_Hyperlegible_Next({
  subsets: ['latin'],
  display: 'swap',
  preload: false,
  variable: '--font-hyperlegible',
})
```

It is a variable font (`wght` 200–800), so no `weight` list is needed. Add
`${hyperlegible.variable}` to the `<html>` `className`.

- [ ] **Step 2: Build and commit**

```bash
npm run build:verify
```

Exit 0 (no dev server up). Commit.

---

### Task 15: The control, and shipping branch 4

**Files:** Create `components/reader/TypeSize.tsx`; modify `app/books/[id]/page.tsx`.

**Interfaces:**
- Consumes: `READING_SIZES`, `READING_LEADINGS`, `READING_FACES`, `ReadingSettings`, `readingVars` (Task 12); `readingSettingsFor` (Task 12, server).
- Produces: `TypeSize({ initial }: { initial: ReadingSettings })`. The book page wraps the reading column in `<div id="reading-root" style={readingVars(settings)}>`.

- [ ] **Step 1: Apply the saved settings on the server**

In `app/books/[id]/page.tsx`, load `readingSettingsFor(userId)` alongside
the existing parallel queries, then wrap the column that contains
`<FrontMatter …>` and `<ReaderWithHighlight …>`:

```tsx
          <div id="reading-root" style={readingVars(reading) as React.CSSProperties}>
            {/* FrontMatter and ReaderWithHighlight, unchanged */}
          </div>
```

The first paint is already right; nothing jumps after hydration.

- [ ] **Step 2: Write `TypeSize.tsx`**

A client component mirroring `components/player/SleepTimer.tsx`'s structure
(a `relative` wrapper, a button with `aria-expanded`, a panel that closes on
a second press and on Escape). The button reads "Aa" with
`aria-label="Reading settings"`. The panel holds three native radio groups,
each a `<fieldset>` with a visible `<legend>`:

| Legend | Options |
|---|---|
| Size | Small · Standard · Large |
| Face | Literata · Hyperlegible |
| Spacing | Standard · Loose |

On change:

```ts
  const apply = async (next: ReadingSettings) => {
    const prev = settings
    setSettings(next)
    write(next)
    setError(null)
    const res = await fetch('/api/settings/reading', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(next),
    }).catch(() => null)
    if (!res?.ok) {
      setSettings(prev)
      write(prev)
      setError('Could not save that. Your previous setting is back.')
    }
  }

  function write(s: ReadingSettings) {
    const root = document.getElementById('reading-root')
    if (!root) return
    for (const [k, v] of Object.entries(readingVars(s))) root.style.setProperty(k, v)
  }
```

The error is one line inside the panel, `role="status"`.

- [ ] **Step 3: Mount it on the book page only**

In `<TopBand …>` on the book page, after `<NotesButton …>`:

```tsx
        <TypeSize initial={reading} />
```

**Not on `/try`**: there is no account to save to, and a second persistence
path for a demo is not worth its weight. `/try` renders the defaults through
the `var()` fallbacks.

- [ ] **Step 4: Verify**

```bash
npm test
```
```bash
npm run typecheck
```
```bash
npm run build:verify
```

All exit 0 — schema change and a new route. Then in the user's Chrome,
**every size × face × leading combination that changes line breaks**: the
margin bars sit beside their own passages, the narration halo lands on the
spoken line, headings stay larger than prose at Large, and the choice
survives a reload with no flash of the default. At 375px the head still
fits. Both grounds. `/try` shows no control and renders as before.

- [ ] **Step 5: Commit, push, PR, merge** — parse the check state.

---

# 5 — `feat/finished-books`

- [ ] **Setup**

```bash
git fetch origin main
git checkout -b feat/finished-books origin/main
```

### Task 16: Knowing a book is finished

**Files:**
- Modify: `lib/db/schema.ts`, `stores/playerStore.ts`, `hooks/useAudiobookPlayer.ts`
- Create: `app/api/books/[id]/finished/route.ts`
- Test: `hooks/__tests__/useAudiobookPlayer.test.tsx` (existing)
- Generated: `drizzle/00NN_*.sql`

**Interfaces:**
- Produces: `PlayerState` gains `justFinished: boolean`, `markFinished(): void`, `clearFinished(): void`. `POST /api/books/[id]/finished`.

**The condition, and the trap.** Finished is: `ended` fired **and** the
chunk that ended is the last slot in the timeline. **Not** `next === null` —
that is also true on a half-generated book, after a failed chunk, and when
seeking past the generated edge. The timeline contains every narrated chunk,
generated or not, so its last slot is the book's last passage.

- [ ] **Step 1: The column**

In `lib/db/schema.ts`, on `books`, after `updatedAt`:

```ts
    /** When the reader reached the end. Null until then; never moved after. */
    finishedAt: timestamp('finished_at'),
```

- [ ] **Step 2: Generate and apply to both databases**

```bash
npm run db:generate
```
```bash
( set -a; . ./.env; set +a; npx drizzle-kit migrate )
```
```bash
( set -a; . ./.env; set +a; DATABASE_URL="$DATABASE_URL_TEST" npx drizzle-kit migrate )
```

- [ ] **Step 3: Write the failing tests**

Append to `hooks/__tests__/useAudiobookPlayer.test.tsx`, inside the
existing `describe('useAudiobookPlayer', …)`, using its `entry`,
`buildTimeline` and the `beforeEach` stubs already there:

```tsx
  it('knows the book is finished when its last passage ends', () => {
    usePlayerStore.setState({ justFinished: false })
    const { result } = renderHook(() => useAudiobookPlayer(timeline))
    act(() => { usePlayerStore.getState().setPosition(2, 0); usePlayerStore.getState().play() })
    act(() => { result.current.currentRef.current!.dispatchEvent(new Event('ended')) })
    expect(usePlayerStore.getState().justFinished).toBe(true)
  })

  it('does not call a gap at the end of a partly made book finished', () => {
    // next === null is also true here - which is why it is not the test.
    // Congratulating someone 12% through is the bug this guards.
    usePlayerStore.setState({ justFinished: false })
    const partial = buildTimeline([entry(0, 1000), entry(1, 1000), entry(2, null)])
    const { result } = renderHook(() => useAudiobookPlayer(partial))
    act(() => { usePlayerStore.getState().setPosition(1, 0); usePlayerStore.getState().play() })
    act(() => { result.current.currentRef.current!.dispatchEvent(new Event('ended')) })
    expect(usePlayerStore.getState().justFinished).toBe(false)
  })
```

- [ ] **Step 4: Run them and watch them fail**

```bash
npx vitest run hooks/__tests__/useAudiobookPlayer.test.tsx
```

- [ ] **Step 5: The store**

In `stores/playerStore.ts`, add to `PlayerState`:

```ts
  /** The last passage of the book just ended, in this session. */
  justFinished: boolean
  markFinished: () => void
  clearFinished: () => void
```

and to the store: `justFinished: false`,
`markFinished: () => set({ justFinished: true })`,
`clearFinished: () => set({ justFinished: false })`.

A store, not a prop: `PlayerBar` is rendered by a server component.

- [ ] **Step 6: Set it, in the right place**

In `hooks/useAudiobookPlayer.ts`, take `markFinished` from the store the way
the hook already takes `pause`. In the `onEnded` handler, after the
staleness guard (`if (el !== currentRef.current) return`) and **before**
`const next = …`:

```ts
      const last = timeline.slots[timeline.slots.length - 1]
      if (last && chunkIndex === last.chunkIndex) {
        // The end of the book. NOT the same question as "is there a
        // generated chunk after this one", which is also true of a half-made
        // book, a failed chunk and a seek past the generated edge.
        markFinished()
      }
```

Add `markFinished` to that effect's dependency array.

- [ ] **Step 7: Run, then mutate**

Expected: PASS. Change the condition to `nextGeneratedIndex(timeline, chunkIndex + 1) === null`
— the second test must FAIL. Revert.

- [ ] **Step 8: The route**

Create `app/api/books/[id]/finished/route.ts`, exporting only `POST`, via
`withRoute`. Follow `app/api/books/[id]/position/route.ts` for the ownership
check and its 404. The update sets the date only once:

```ts
    const [owned] = await db
      .select({ id: books.id })
      .from(books)
      .where(and(eq(books.id, id), eq(books.userId, userId)))
      .limit(1)
    // 404, never 403: another reader's book must be indistinguishable from
    // one that does not exist.
    if (!owned) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    await db
      .update(books)
      .set({ finishedAt: new Date() })
      .where(and(eq(books.id, id), eq(books.userId, userId), isNull(books.finishedAt)))
    return NextResponse.json({ ok: true })
```

- [ ] **Step 9: Verify and commit**

```bash
npx vitest run hooks/__tests__/useAudiobookPlayer.test.tsx app/__tests__/auth-coverage.test.ts
```

Exit 0. Commit.

---

### Task 17: The ending

**Files:**
- Create: `components/player/FinishPanel.tsx`
- Test: `components/player/__tests__/FinishPanel.test.tsx`
- Modify: `app/books/[id]/page.tsx`

**Interfaces:**
- Consumes: `justFinished`, `clearFinished` (Task 16); `notesMarkdown`, `notesFilename`, `marksIndex` (branch 2); `useMarksStore` (branch 2); `formatMinutes` from `@/lib/reader/chapter-readiness` (branch 3); `Sheet` from `@/components/chrome/Sheet` (branch 2).
- Produces: `FinishPanel({ bookId, meta, starts, voiceName, narrationMs, alreadyFinished }: { bookId: string; meta: Id3Meta; starts: ChapterStart[]; voiceName: string; narrationMs: number; alreadyFinished: boolean })`.

- [ ] **Step 1: Write the failing test**

Create `components/player/__tests__/FinishPanel.test.tsx`:

```tsx
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, act } from '@testing-library/react'
import { FinishPanel } from '../FinishPanel'
import { usePlayerStore } from '@/stores/playerStore'

beforeEach(() => {
  usePlayerStore.setState({ justFinished: false })
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }))
  // jsdom 25 implements neither. Sheet calls them from an effect, so without
  // these the panel throws the moment it opens.
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open')
  }
})

const props = {
  bookId: 'b1', meta: { title: 'Book', author: 'Author' }, starts: [],
  voiceName: 'Heart', narrationMs: 3_600_000,
}

describe('the end of a book', () => {
  it('appears when the last passage ends', () => {
    render(<FinishPanel {...props} alreadyFinished={false} />)
    act(() => usePlayerStore.getState().markFinished())
    expect(screen.getByRole('heading', { name: 'Book' })).toBeDefined()
  })

  it('does not fire again for a book already finished', () => {
    // Replaying the last line of a book you finished last week is not a
    // second ending.
    render(<FinishPanel {...props} alreadyFinished />)
    act(() => usePlayerStore.getState().markFinished())
    expect(screen.queryByRole('heading', { name: 'Book' })).toBeNull()
  })
})
```

- [ ] **Step 2: Run it and watch it fail**

- [ ] **Step 3: Write `FinishPanel.tsx`**

It latches: once shown or already finished, `justFinished` no longer opens
it.

```tsx
  const justFinished = usePlayerStore((s) => s.justFinished)
  const clearFinished = usePlayerStore((s) => s.clearFinished)
  const [done, setDone] = useState(alreadyFinished)
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (!justFinished || done) return
    setDone(true)
    setOpen(true)
    void fetch(`/api/books/${bookId}/finished`, { method: 'POST' })
  }, [justFinished, done, bookId])
```

Render the `Sheet` **only while `open`** — `{open ? <Sheet open …> : null}`
— so a closed panel puts nothing in the DOM for a screen reader or a test to
find. When open, it renders a panel (reuse `Sheet` from branch 2, title "Finished")
containing: an `<h2>` with the title; the author; **"Narration length"** and
`formatMinutes(narrationMs)` — the book's total duration, known exactly;
**not** "listening time", which is not tracked; the voice name; the number of
marks (`useMarksStore` marks length); today's date formatted in the reader's
locale. Then three actions: "Export MP3" (render the existing
`ExportControls` if it fits, otherwise a link that scrolls to it), "Export
notes (.md)" through `notesMarkdown` / `notesFilename` exactly as
`NotesButton` does, and "Back to the shelf" (`<Link href="/library">`).
Closing calls `clearFinished()`.

Note: the test's `<h2>` query needs the heading's accessible name to be the
book title — give the `Sheet` title "Finished" and put the book title in its
own `<h2>` inside.

- [ ] **Step 4: Run, then mutate**

Expected: PASS. Initialise `done` to `false` regardless of
`alreadyFinished` — the second test must FAIL. Revert.

- [ ] **Step 5: Mount it**

The book page computes `narrationMs` as the sum of `durationMs` over the
manifest entries it already loads, and passes `book.finishedAt !== null` as
`alreadyFinished`. Render `<FinishPanel …>` once, near `<PlayerBar …>`.

- [ ] **Step 6: Commit**

---

### Task 18: "Finished" on the shelf, and how far through

**Files:**
- Modify: `app/globals.css`, `components/library/BookCard.tsx`, `lib/player/position.ts`, `app/library/page.tsx`
- Test: `components/library/__tests__/BookCard.test.tsx` (existing)

**Interfaces:**
- Produces: `positionsForShelf` returns `{ chapterTitle, remainingMs, chunkIndex }`. `BookCard`'s `resume` gains `through?: number` (0–1). `listBooks` already returns the whole `books` row, so `finishedAt` arrives with it — confirm, do not re-add.

- [ ] **Step 1: The sixth series**

In `app/globals.css`, add `--series-finished` to **both** the light `:root`
block and `:root[data-theme="dark"]` (and its `prefers-color-scheme` twin) —
a designed value in each, not an inversion, following the notes beside the
existing series colours. Add `--color-finished: var(--series-finished);` to
`@theme inline`.

**Contrast:** the band prints its word in `text-on-series`. Check
`--series-finished` against `--on-series` in both grounds; a failing pair is
a defect.

- [ ] **Step 2: The key**

In `components/library/BookCard.tsx`, add to `SERIES`:

```ts
  finished: { band: 'bg-finished', word: 'Finished' },
```

and choose the series from `finishedAt` before `status`:

```ts
  const series = finishedAt ? SERIES.finished : (SERIES[status] ?? { band: 'bg-rule-strong', word: status })
```

`BookCard` gains a `finishedAt?: Date | string | null` prop; the library page
passes `book.finishedAt`.

- [ ] **Step 3: How far through**

In `lib/player/position.ts`, `positionsForShelf` already selects
`chunkIndex`; add it to the returned object and the `Map`'s value type.

`app/library/page.tsx` currently passes `resume={resume.get(book.id)}`
straight through. Build it instead:

```tsx
            {books.map((book) => {
              const r = resume.get(book.id)
              return (
                <BookCard
                  key={book.id}
                  /* …every existing prop, unchanged… */
                  finishedAt={book.finishedAt}
                  resume={
                    r
                      ? {
                          chapterTitle: r.chapterTitle,
                          remainingMs: r.remainingMs,
                          // Position through the TEXT, which the server knows
                          // exactly. chunkCount counts every passage including
                          // front matter, and so does chunkIndex, so the ratio
                          // is consistent.
                          through: book.chunkCount > 0 ? Math.min(1, (r.chunkIndex + 1) / book.chunkCount) : undefined,
                        }
                      : undefined
                  }
                />
              )
            })}
```

In `BookCard`, inside the Continue band, along its bottom edge:

```tsx
{typeof resume.through === 'number' ? (
  <span
    role="progressbar"
    aria-valuemin={0}
    aria-valuemax={100}
    aria-valuenow={Math.round(resume.through * 100)}
    aria-valuetext={`${Math.round(resume.through * 100)}% through`}
    className="absolute inset-x-0 bottom-0 h-[2px] bg-on-series/25"
  >
    <span className="block h-full bg-on-series" style={{ width: `${resume.through * 100}%` }} />
  </span>
) : null}
```

The band needs `relative`. This is position through the **text**, which the
server knows exactly — not audio generated, which it cannot. No buttons
inside the card: the whole card is a link.

- [ ] **Step 4: Tests**

In `components/library/__tests__/BookCard.test.tsx`, add **one**: a book
with a `finishedAt` shows "Finished" even though its `status` is `ready`.
That is the decision — `finishedAt` outranks `status`. Mutate the order of
the `series` lookup and watch it fail. Revert.

No test for the progress line: it would assert markup, not a decision.
Check its announced value in the running app instead.

- [ ] **Step 5: Verify**

```bash
npm test
```
```bash
npm run typecheck
```
```bash
npm run build:verify
```

All exit 0 — schema change. In the user's Chrome: seek to the last passage
of a fully generated book and let it end — the panel appears once, with
narration length, voice, mark count and date; replaying the last line does
not bring it back; the shelf shows "Finished" in its band, legible in both
grounds; a book in progress shows its thin line under Continue, with the
right percentage announced. 375px.

- [ ] **Step 6: Commit, push, PR, merge** — parse the check state.

---

## Verification

| Branch | Before pushing |
|---|---|
| 1 `feat/voice-audition` | full suite, `typecheck`, `build:verify` |
| 2 `feat/marks-index` | full suite, `typecheck`, `build:verify` |
| 3 `feat/chapter-readiness` | full suite, `typecheck`, `build:verify` |
| 4 `feat/reading-settings` | full suite, `typecheck`, `build:verify` — schema, route |
| 5 `feat/finished-books` | full suite, `typecheck`, `build:verify` — schema, route |

Every branch is also checked in the user's own Chrome at desktop and 375px,
in both grounds, before its PR.

## Order

1 → 2 → 3 → 4 → 5, each merged before the next begins. 2 creates `Sheet`,
which 3 uses; 4 and 5 both migrate the schema, one at a time.

## Done when

- A Kokoro voice can be heard before a book is committed to it, on a phone
  as well as a laptop, and the panel no longer claims the text never leaves
  the browser.
- Every mark can be found, jumped to, heard where this device has audio, and
  exported as Markdown.
- The panel says which chapters are voiced; the contents show it per
  chapter; a phone can reach the contents.
- Size, face and spacing can be changed and survive a reload, and headings
  outrank prose at every size.
- Finishing a book is an ending, and the shelf says so — and how far
  through every other book is.
