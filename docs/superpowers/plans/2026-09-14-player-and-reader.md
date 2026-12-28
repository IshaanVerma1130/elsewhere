# Player and Reader Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the generated MP3 renditions into a continuous-playback audiobook player with a synchronized reader, so a user can actually listen to a book instead of only generating it.

**Architecture:** A per-book *manifest* (one row per chunk: duration, storage key, sentence offsets) is the single source of truth the player reads. Pure timeline functions map a global scrub position to `(chunkIndex, offsetMs)` and back; a Zustand store holds player state; `useAudiobookPlayer` owns two alternating HTML5 `<audio>` elements that preload N+1 while N plays. Everything below the hook is pure and unit-testable without a DOM.

**Tech Stack:** Next.js 15 App Router (webpack), React 19, TypeScript strict, Tailwind v4, Zustand (already installed), Drizzle ORM, Vitest + Testing Library, Lucide icons.

**Spec:** `docs/superpowers/specs/2026-09-12-epub-to-audiobook-design.md` — section 9 (Player and reader), section 3 (data model), section 10 (error handling).

## Global Constraints

- **EPUB only.** PDF is an explicit non-goal. Do not add PDF handling anywhere.
- **No new spend.** Do not add a paid dependency, hosted service, or API. Do not add a new npm dependency at all in this phase — everything needed is installed.
- **Swappable adapters.** Must run unchanged on Vercel or self-hosted on a Raspberry Pi. Reach storage only through `getAdapters().storage`; never read the filesystem directly.
- **Every query scoped by `userId`.** Another user's row must be indistinguishable from a nonexistent one — return `NotFoundError`/404, never 403.
- **Auth guards are machine-enforced.** Every `page.tsx` calls `requireUserIdOrRedirect()`; every `route.ts` calls `requireUserId()`. `app/__tests__/auth-coverage.test.ts` fails the build otherwise.
- **Engine is HTML5 `<audio>` double-buffer, NOT Web Audio.** Spec section 9 rejected `AudioBufferSourceNode` because its `playbackRate` raises pitch. Use `preservesPitch = true`. Do not introduce an AudioWorklet.
- **Speeds are exactly** `0.75, 1.0, 1.25, 1.5, 2.0`.
- **Highlighting is sentence-level and estimated**, apportioned by character count. No word-level timing exists from any provider — do not attempt it.
- **Run `npm run verify`** (test + typecheck + production build) before every commit. `npm test` alone misses build-only failures such as a non-route export from a `route.ts`.
- Audio facts: 24 kHz mono 64 kbps MP3, ~26 s per chunk, 448 chunks for the real book.

---

## File Structure

| File | Responsibility |
|---|---|
| `components/reader/ChapterNav.tsx` (modify) | Contents list gets its own scroll container |
| `lib/player/manifest.ts` (create) | `bookManifest()` — per-chunk duration/key/offsets, scoped by userId |
| `app/api/books/[id]/manifest/route.ts` (create) | Serves the manifest so the player can refresh as chunks finish |
| `lib/player/timeline.ts` (create) | Pure: build timeline, map time ↔ (chunkIndex, offsetMs) |
| `lib/player/highlight.ts` (create) | Pure: elapsed time → active sentence index |
| `stores/playerStore.ts` (create) | Zustand: currentChunkIndex, isPlaying, speed, voiceId |
| `hooks/useAudiobookPlayer.ts` (create) | Double-buffered `<audio>` engine, prefetch, chunk advance |
| `components/player/Scrubber.tsx` (create) | Global scrubber with not-yet-generated regions |
| `components/player/SpeedControl.tsx` (create) | Five fixed speeds |
| `components/player/PlayerBar.tsx` (create) | Assembles transport + scrubber + speed + voice |
| `lib/player/position.ts` (create) | Read/write `playback_positions`, scoped by userId |
| `app/api/books/[id]/position/route.ts` (create) | GET/PUT resume position |
| `app/books/[id]/page.tsx` (modify) | Pass manifest + initial position, mount PlayerBar |
| `components/reader/ReaderPane.tsx` (modify) | Highlight active sentence within active chunk |

---

### Task 1: Make the contents list scroll on its own

**Files:**
- Modify: `components/reader/ChapterNav.tsx`
- Test: `components/reader/__tests__/ChapterNav.test.tsx` (create)

**Why:** `ChapterNav` is `sticky top-8` with no height cap and no overflow. A book with more chapters than fit on screen pushes the last entries below the viewport, and because the element is taller than the viewport, `sticky` never engages for them — the user must scroll the entire page to the bottom to reach the last chapter. It needs to be its own scroll region.

**Interfaces:**
- Consumes: nothing from earlier tasks.
- Produces: nothing later tasks depend on. Independent; can ship alone.

- [ ] **Step 1: Write the failing test**

Create `components/reader/__tests__/ChapterNav.test.tsx`:

```tsx
import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { ChapterNav } from '../ChapterNav'

const chapters = Array.from({ length: 40 }, (_, i) => ({
  id: `c${i}`,
  index: i,
  title: `Chapter ${i}`,
}))

describe('ChapterNav', () => {
  it('confines a long contents list to its own scroll container', () => {
    render(<ChapterNav chapters={chapters} />)
    const nav = screen.getByRole('navigation')
    // Without both of these the list grows past the viewport and, because a
    // sticky element taller than the viewport never scrolls into view, the
    // last chapters are only reachable by scrolling the whole page.
    expect(nav.className).toMatch(/overflow-y-auto/)
    expect(nav.className).toMatch(/max-h-/)
  })

  it('still renders every chapter as a link to its anchor', () => {
    render(<ChapterNav chapters={chapters} />)
    expect(screen.getAllByRole('link')).toHaveLength(40)
    expect(screen.getByRole('link', { name: 'Chapter 39' })).toHaveAttribute(
      'href',
      '#chapter-39',
    )
  })

  it('marks the active chapter as the current page for assistive tech', () => {
    render(<ChapterNav chapters={chapters} activeId="c7" />)
    expect(screen.getByRole('link', { name: 'Chapter 7' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(screen.getByRole('link', { name: 'Chapter 8' })).not.toHaveAttribute(
      'aria-current',
    )
  })
})
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run components/reader/__tests__/ChapterNav.test.tsx`
Expected: FAIL — first test fails because `className` has neither `overflow-y-auto` nor `max-h-`; third fails because `aria-current` is never set.

- [ ] **Step 3: Implement**

Replace `components/reader/ChapterNav.tsx` with:

```tsx
import type { ReaderChapter } from './ReaderPane'

export function ChapterNav({
  chapters,
  activeId,
}: {
  chapters: ReaderChapter[]
  activeId?: string
}) {
  return (
    // `sticky top-8` alone was not enough: an element taller than the
    // viewport cannot scroll its own overflow into view, so the last
    // chapters of a long book were only reachable by scrolling the whole
    // page to the bottom. Capping the height and giving the list its own
    // scrollbar keeps every chapter one gesture away, and `overscroll-contain`
    // stops a scroll that reaches the end of this list from chaining into
    // the page behind it.
    <nav className="sticky top-8 max-h-[calc(100vh-6rem)] space-y-1 overflow-y-auto overscroll-contain pr-1 text-sm">
      <p className="mb-3 text-xs font-medium uppercase tracking-wide text-neutral-500">
        Contents
      </p>
      {chapters.map((chapter) => (
        <a
          key={chapter.id}
          href={`#chapter-${chapter.index}`}
          aria-current={activeId === chapter.id ? 'page' : undefined}
          className={`block truncate rounded px-2 py-1 hover:bg-neutral-900 hover:text-neutral-100 ${
            activeId === chapter.id ? 'text-neutral-100' : 'text-neutral-400'
          }`}
        >
          {chapter.title}
        </a>
      ))}
    </nav>
  )
}
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run components/reader/__tests__/ChapterNav.test.tsx`
Expected: PASS (3 tests)

- [ ] **Step 5: Verify and commit**

```bash
npm run verify
git add components/reader/ChapterNav.tsx components/reader/__tests__/ChapterNav.test.tsx
git commit -m "fix: give the contents list its own scroll container"
```

---

### Task 2: Per-book audio manifest

**Files:**
- Create: `lib/player/manifest.ts`
- Test: `lib/player/__tests__/manifest.test.ts`

**Why:** Nothing in the codebase can tell you which chunks have audio and how long each one is. `bookProgress()` returns only `{total, ready, failed, status}`. The player needs a per-chunk list to build a timeline.

**Interfaces:**
- Consumes: `db`, `chunks`, `audioRenditions`, `books` from `@/lib/db/schema`; `NotFoundError` from `@/lib/pipeline/ingest`.
- Produces:
  ```ts
  export type ManifestEntry = {
    chunkId: string
    chunkIndex: number
    chapterId: string
    storageKey: string | null   // null = not generated yet
    durationMs: number | null   // null = not generated yet
    textLength: number
    sentenceOffsets: SentenceOffset[]
  }
  export async function bookManifest(
    userId: string, bookId: string, providerId: string, voiceId: string,
  ): Promise<ManifestEntry[]>
  ```
  Ordered by `chunkIndex` ascending. Tasks 3, 4, 6, 7, 9, 11 and 13 depend on this exact shape.

- [ ] **Step 1: Write the failing test**

Create `lib/player/__tests__/manifest.test.ts`. This is an integration test against the test database, matching the existing convention in `lib/pipeline/__tests__/`:

```ts
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { db } from '@/lib/db'
import { books, chapters, chunks, audioRenditions, users } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'
import { bookManifest } from '../manifest'
import { NotFoundError } from '@/lib/pipeline/ingest'

const USER = 'manifest-user'
const OTHER = 'manifest-other'
const BOOK = 'manifest-book'
const CHAP = 'manifest-chap'

beforeAll(async () => {
  await db.insert(users).values([
    { id: USER, email: 'manifest-user@test.local' },
    { id: OTHER, email: 'manifest-other@test.local' },
  ])
  await db.insert(books).values({ id: BOOK, userId: USER, title: 'M', status: 'ready' })
  await db.insert(chapters).values({ id: CHAP, bookId: BOOK, index: 0, title: 'One' })
  await db.insert(chunks).values([
    { id: 'ck0', bookId: BOOK, chapterId: CHAP, index: 0, rawText: 'Alpha beta.',
      wordCount: 2, charStart: 0, charEnd: 11,
      sentenceOffsets: [{ start: 0, end: 11 }], status: 'ready' },
    { id: 'ck1', bookId: BOOK, chapterId: CHAP, index: 1, rawText: 'Gamma delta epsilon.',
      wordCount: 3, charStart: 11, charEnd: 31,
      sentenceOffsets: [{ start: 0, end: 20 }], status: 'pending' },
  ])
  await db.insert(audioRenditions).values({
    id: 'r0', chunkId: 'ck0', providerId: 'kokoro', voiceId: 'af_heart',
    storageKey: 'renditions/kokoro/af_heart-abc/r0.mp3', durationMs: 26184,
  })
})

afterAll(async () => {
  await db.delete(books).where(eq(books.id, BOOK))
  await db.delete(users).where(eq(users.id, USER))
  await db.delete(users).where(eq(users.id, OTHER))
})

describe('bookManifest', () => {
  it('returns one entry per chunk in index order', async () => {
    const m = await bookManifest(USER, BOOK, 'kokoro', 'af_heart')
    expect(m.map((e) => e.chunkIndex)).toEqual([0, 1])
  })

  it('carries the storage key and duration for a generated chunk', async () => {
    const [first] = await bookManifest(USER, BOOK, 'kokoro', 'af_heart')
    expect(first.storageKey).toBe('renditions/kokoro/af_heart-abc/r0.mp3')
    expect(first.durationMs).toBe(26184)
  })

  it('reports a chunk with no rendition as not generated rather than omitting it', async () => {
    // The scrubber must still show ungenerated regions, so they cannot be
    // filtered out - only marked.
    const m = await bookManifest(USER, BOOK, 'kokoro', 'af_heart')
    expect(m[1].storageKey).toBeNull()
    expect(m[1].durationMs).toBeNull()
  })

  it('carries sentence offsets and text length for highlighting', async () => {
    const [first] = await bookManifest(USER, BOOK, 'kokoro', 'af_heart')
    expect(first.sentenceOffsets).toEqual([{ start: 0, end: 11 }])
    expect(first.textLength).toBe('Alpha beta.'.length)
  })

  it('does not match a rendition belonging to a different voice', async () => {
    const m = await bookManifest(USER, BOOK, 'kokoro', 'bm_george')
    expect(m.every((e) => e.storageKey === null)).toBe(true)
  })

  it("treats another user's book as nonexistent", async () => {
    await expect(bookManifest(OTHER, BOOK, 'kokoro', 'af_heart')).rejects.toThrow(
      NotFoundError,
    )
  })
})
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run lib/player/__tests__/manifest.test.ts`
Expected: FAIL — `Cannot find module '../manifest'`.

- [ ] **Step 3: Implement**

Create `lib/player/manifest.ts`:

```ts
import { and, asc, eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { books, chunks, audioRenditions, type SentenceOffset } from '@/lib/db/schema'
import { NotFoundError } from '@/lib/pipeline/ingest'

export type ManifestEntry = {
  chunkId: string
  chunkIndex: number
  chapterId: string
  /** null means this chunk has no audio for this (provider, voice) yet. */
  storageKey: string | null
  durationMs: number | null
  textLength: number
  sentenceOffsets: SentenceOffset[]
}

/**
 * Everything the player needs about one book, in playback order.
 *
 * Ungenerated chunks are included with null audio rather than filtered out:
 * the scrubber has to render them as a distinct "not yet generated" region,
 * and dropping them would silently shorten the timeline and misplace every
 * position after the first gap.
 *
 * The ownership check is a separate query on purpose. Folding it into the
 * join would make "book you don't own" and "book with no chunks" both return
 * an empty array, and the caller could not answer 404 for the first without
 * also 404-ing a legitimately empty book.
 */
export async function bookManifest(
  userId: string,
  bookId: string,
  providerId: string,
  voiceId: string,
): Promise<ManifestEntry[]> {
  const [book] = await db
    .select({ id: books.id })
    .from(books)
    .where(and(eq(books.id, bookId), eq(books.userId, userId)))
    .limit(1)
  if (!book) throw new NotFoundError('Book not found')

  const rows = await db
    .select({
      chunkId: chunks.id,
      chunkIndex: chunks.index,
      chapterId: chunks.chapterId,
      rawText: chunks.rawText,
      normalizedText: chunks.normalizedText,
      sentenceOffsets: chunks.sentenceOffsets,
      storageKey: audioRenditions.storageKey,
      durationMs: audioRenditions.durationMs,
    })
    .from(chunks)
    // Left join, not inner: a chunk without audio still occupies its place
    // in the timeline.
    .leftJoin(
      audioRenditions,
      and(
        eq(audioRenditions.chunkId, chunks.id),
        eq(audioRenditions.providerId, providerId),
        eq(audioRenditions.voiceId, voiceId),
      ),
    )
    .where(eq(chunks.bookId, bookId))
    .orderBy(asc(chunks.index))

  return rows.map((r) => ({
    chunkId: r.chunkId,
    chunkIndex: r.chunkIndex,
    chapterId: r.chapterId,
    storageKey: r.storageKey ?? null,
    durationMs: r.durationMs ?? null,
    // The spoken text is the normalized text when it exists - that is what
    // was actually sent to the TTS provider, so it is what the elapsed time
    // must be apportioned across.
    textLength: (r.normalizedText ?? r.rawText).length,
    sentenceOffsets: r.sentenceOffsets,
  }))
}
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run lib/player/__tests__/manifest.test.ts`
Expected: PASS (6 tests)

- [ ] **Step 5: Verify and commit**

```bash
npm run verify
git add lib/player/manifest.ts lib/player/__tests__/manifest.test.ts
git commit -m "feat: build a per-book audio manifest for the player"
```

---

### Task 3: Manifest endpoint

**Files:**
- Create: `app/api/books/[id]/manifest/route.ts`
- Test: `app/api/books/__tests__/manifest-route.test.ts`

**Why:** The book page can pass the manifest as a server prop on first load, but generation runs while the user is on the page (22 of 448 done at time of writing). Without a refresh endpoint the player would never notice chunks that finished after page load.

**Interfaces:**
- Consumes: `bookManifest` (Task 2), `requireUserId`, `isUnauthorized`, `ttsProviderId`, `defaultVoiceForProvider`.
- Produces: `GET /api/books/:id/manifest?voice=<voiceId>` → `200 {entries: ManifestEntry[]}` | `401` | `404`.

- [ ] **Step 1: Write the failing test**

Create `app/api/books/__tests__/manifest-route.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach } from 'vitest'

const mocks = vi.hoisted(() => ({
  requireUserId: vi.fn(),
  bookManifest: vi.fn(),
}))

vi.mock('@/lib/auth', () => ({ requireUserId: mocks.requireUserId }))
vi.mock('@/lib/player/manifest', () => ({ bookManifest: mocks.bookManifest }))

import { GET } from '@/app/api/books/[id]/manifest/route'
import { NotFoundError } from '@/lib/pipeline/ingest'

const params = Promise.resolve({ id: 'book-1' })
const req = (url = 'http://localhost/api/books/book-1/manifest') => new Request(url)

beforeEach(() => {
  mocks.requireUserId.mockReset()
  mocks.bookManifest.mockReset()
})

describe('GET /api/books/[id]/manifest', () => {
  it('answers 401 when signed out', async () => {
    const err = new Error('Unauthorized')
    err.name = 'UnauthorizedError'
    mocks.requireUserId.mockRejectedValue(err)
    const res = await GET(req(), { params })
    expect(res.status).toBe(401)
  })

  it('returns the manifest entries for the owner', async () => {
    mocks.requireUserId.mockResolvedValue('u1')
    mocks.bookManifest.mockResolvedValue([
      { chunkId: 'c0', chunkIndex: 0, chapterId: 'ch', storageKey: 'k', durationMs: 100, textLength: 5, sentenceOffsets: [] },
    ])
    const res = await GET(req(), { params })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      entries: [
        { chunkId: 'c0', chunkIndex: 0, chapterId: 'ch', storageKey: 'k', durationMs: 100, textLength: 5, sentenceOffsets: [] },
      ],
    })
  })

  it("answers 404 for a book the user does not own", async () => {
    mocks.requireUserId.mockResolvedValue('u2')
    mocks.bookManifest.mockRejectedValue(new NotFoundError('Book not found'))
    const res = await GET(req(), { params })
    expect(res.status).toBe(404)
  })

  it('passes the requested voice through to the manifest query', async () => {
    mocks.requireUserId.mockResolvedValue('u1')
    mocks.bookManifest.mockResolvedValue([])
    await GET(req('http://localhost/api/books/book-1/manifest?voice=bm_george'), { params })
    expect(mocks.bookManifest).toHaveBeenCalledWith('u1', 'book-1', expect.any(String), 'bm_george')
  })
})
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run app/api/books/__tests__/manifest-route.test.ts`
Expected: FAIL — module `@/app/api/books/[id]/manifest/route` not found.

- [ ] **Step 3: Implement**

Create `app/api/books/[id]/manifest/route.ts`:

```ts
import { NextResponse } from 'next/server'
import { requireUserId } from '@/lib/auth'
import { isUnauthorized } from '@/lib/api/validation'
import { bookManifest } from '@/lib/player/manifest'
import { ttsProviderId } from '@/lib/adapters'
import { defaultVoiceForProvider } from '@/lib/adapters/tts/voices'
import { NotFoundError } from '@/lib/pipeline/ingest'

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  let userId: string
  try {
    userId = await requireUserId()
  } catch (err) {
    if (isUnauthorized(err)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Authentication check failed' }, { status: 500 })
  }

  const { id } = await params
  const providerId = ttsProviderId()
  // An empty ?voice= must not beat the default: `|| default` rather than
  // `?? default`, because searchParams.get returns '' for `?voice=`.
  const voiceId =
    new URL(request.url).searchParams.get('voice')?.trim() ||
    defaultVoiceForProvider(providerId)

  try {
    const entries = await bookManifest(userId, id, providerId, voiceId)
    return NextResponse.json({ entries })
  } catch (err) {
    if (err instanceof NotFoundError) {
      return NextResponse.json({ error: 'Book not found' }, { status: 404 })
    }
    return NextResponse.json({ error: 'Failed to load manifest' }, { status: 500 })
  }
}
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run app/api/books/__tests__/manifest-route.test.ts && npx vitest run app/__tests__/auth-coverage.test.ts`
Expected: PASS — including auth-coverage, which now sees the new `route.ts` and requires `requireUserId(`.

- [ ] **Step 5: Verify and commit**

```bash
npm run verify
git add app/api/books/[id]/manifest/route.ts app/api/books/__tests__/manifest-route.test.ts
git commit -m "feat: serve the book manifest so the player can refresh"
```

---

### Task 4: Global timeline math

**Files:**
- Create: `lib/player/timeline.ts`
- Test: `lib/player/__tests__/timeline.test.ts`

**Why:** Seeking needs a single global timeline built from summed durations, mapping a scrub position to `(chunkIndex, offsetWithinChunk)`. Ungenerated chunks have no real duration, so they get an estimate — otherwise the scrubber would jump around as chunks finish.

**Estimate constant:** measured from real output — one chunk of 1452 characters produced 26.184 s of audio, so **18 ms per character**. Do not guess a different number.

**Interfaces:**
- Consumes: `ManifestEntry` from `@/lib/player/manifest` (Task 2).
- Produces:
  ```ts
  export const MS_PER_CHAR = 18
  export type TimelineSlot = {
    chunkIndex: number; chunkId: string; chapterId: string
    startMs: number; durationMs: number
    generated: boolean; storageKey: string | null
    textLength: number; sentenceOffsets: SentenceOffset[]
  }
  export type Timeline = { slots: TimelineSlot[]; totalMs: number }
  export function buildTimeline(entries: ManifestEntry[]): Timeline
  export function timeToPosition(t: Timeline, ms: number): { chunkIndex: number; offsetMs: number }
  export function positionToTime(t: Timeline, chunkIndex: number, offsetMs: number): number
  export function nextGeneratedIndex(t: Timeline, from: number): number | null
  ```
  Tasks 6, 7, 9, 11 and 13 depend on these exact names.

- [ ] **Step 1: Write the failing test**

Create `lib/player/__tests__/timeline.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import {
  buildTimeline, timeToPosition, positionToTime, nextGeneratedIndex, MS_PER_CHAR,
} from '../timeline'
import type { ManifestEntry } from '../manifest'

const entry = (over: Partial<ManifestEntry> & { chunkIndex: number }): ManifestEntry => ({
  chunkId: `c${over.chunkIndex}`,
  chapterId: 'ch0',
  storageKey: null,
  durationMs: null,
  textLength: 100,
  sentenceOffsets: [],
  ...over,
})

const generated = (i: number, ms: number) =>
  entry({ chunkIndex: i, durationMs: ms, storageKey: `k${i}` })

describe('buildTimeline', () => {
  it('lays chunks end to end with cumulative start times', () => {
    const t = buildTimeline([generated(0, 1000), generated(1, 2000), generated(2, 500)])
    expect(t.slots.map((s) => s.startMs)).toEqual([0, 1000, 3000])
    expect(t.totalMs).toBe(3500)
  })

  it('estimates a duration for an ungenerated chunk from its character count', () => {
    // Without an estimate the scrubber would resize every time a chunk
    // finished, and every position after the first gap would shift.
    const t = buildTimeline([entry({ chunkIndex: 0, textLength: 1452 })])
    expect(t.slots[0].durationMs).toBe(1452 * MS_PER_CHAR)
    expect(t.slots[0].generated).toBe(false)
  })

  it('marks generated chunks and carries their storage key', () => {
    const t = buildTimeline([generated(0, 1000), entry({ chunkIndex: 1 })])
    expect(t.slots[0].generated).toBe(true)
    expect(t.slots[0].storageKey).toBe('k0')
    expect(t.slots[1].generated).toBe(false)
    expect(t.slots[1].storageKey).toBeNull()
  })

  it('never gives a chunk zero width, even with empty text', () => {
    // A zero-width slot is unreachable by scrubbing and makes
    // timeToPosition ambiguous at its boundary.
    const t = buildTimeline([entry({ chunkIndex: 0, textLength: 0 })])
    expect(t.slots[0].durationMs).toBeGreaterThan(0)
  })

  it('handles an empty book', () => {
    const t = buildTimeline([])
    expect(t.slots).toEqual([])
    expect(t.totalMs).toBe(0)
  })
})

describe('timeToPosition', () => {
  const t = buildTimeline([generated(0, 1000), generated(1, 2000), generated(2, 500)])

  it('maps a time inside the first chunk', () => {
    expect(timeToPosition(t, 400)).toEqual({ chunkIndex: 0, offsetMs: 400 })
  })

  it('maps a time inside a later chunk to an offset within that chunk', () => {
    expect(timeToPosition(t, 1500)).toEqual({ chunkIndex: 1, offsetMs: 500 })
  })

  it('puts a boundary time at the start of the following chunk', () => {
    expect(timeToPosition(t, 1000)).toEqual({ chunkIndex: 1, offsetMs: 0 })
  })

  it('clamps below zero to the very start', () => {
    expect(timeToPosition(t, -50)).toEqual({ chunkIndex: 0, offsetMs: 0 })
  })

  it('clamps past the end to the last chunk rather than running off', () => {
    expect(timeToPosition(t, 99_999)).toEqual({ chunkIndex: 2, offsetMs: 500 })
  })

  it('returns the start for an empty timeline', () => {
    expect(timeToPosition(buildTimeline([]), 100)).toEqual({ chunkIndex: 0, offsetMs: 0 })
  })
})

describe('positionToTime', () => {
  const t = buildTimeline([generated(0, 1000), generated(1, 2000)])

  it('round-trips with timeToPosition', () => {
    const p = timeToPosition(t, 2500)
    expect(positionToTime(t, p.chunkIndex, p.offsetMs)).toBe(2500)
  })

  it('clamps an unknown chunk index to the timeline', () => {
    expect(positionToTime(t, 99, 0)).toBe(3000)
    expect(positionToTime(t, -1, 0)).toBe(0)
  })
})

describe('nextGeneratedIndex', () => {
  it('finds the next chunk that actually has audio', () => {
    const t = buildTimeline([generated(0, 100), entry({ chunkIndex: 1 }), generated(2, 100)])
    expect(nextGeneratedIndex(t, 1)).toBe(2)
  })

  it('returns the starting index when it is itself generated', () => {
    const t = buildTimeline([generated(0, 100), generated(1, 100)])
    expect(nextGeneratedIndex(t, 1)).toBe(1)
  })

  it('returns null when nothing ahead has audio', () => {
    const t = buildTimeline([generated(0, 100), entry({ chunkIndex: 1 })])
    expect(nextGeneratedIndex(t, 1)).toBeNull()
  })
})
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run lib/player/__tests__/timeline.test.ts`
Expected: FAIL — `Cannot find module '../timeline'`.

- [ ] **Step 3: Implement**

Create `lib/player/timeline.ts`:

```ts
import type { ManifestEntry } from './manifest'
import type { SentenceOffset } from '@/lib/db/schema'

/**
 * Milliseconds of speech per character, used only to size chunks that have
 * no audio yet. Measured from real output: a 1452-character chunk produced
 * 26.184s of Kokoro audio at 24kHz, which is 18.03 ms/char.
 */
export const MS_PER_CHAR = 18

/** A slot is never narrower than this, so every chunk stays scrubbable. */
const MIN_SLOT_MS = 500

export type TimelineSlot = {
  chunkIndex: number
  chunkId: string
  chapterId: string
  startMs: number
  durationMs: number
  /** False when this chunk has no audio yet; the scrubber shades these. */
  generated: boolean
  storageKey: string | null
  textLength: number
  sentenceOffsets: SentenceOffset[]
}

export type Timeline = { slots: TimelineSlot[]; totalMs: number }

/**
 * Lays every chunk end to end on one global timeline.
 *
 * Ungenerated chunks get an estimated width rather than zero. If they were
 * zero-width the scrubber would grow each time a chunk finished and every
 * saved position past the first gap would silently point somewhere else.
 */
export function buildTimeline(entries: ManifestEntry[]): Timeline {
  let cursor = 0
  const slots = entries.map((e) => {
    const durationMs =
      e.durationMs ?? Math.max(MIN_SLOT_MS, Math.round(e.textLength * MS_PER_CHAR))
    const slot: TimelineSlot = {
      chunkIndex: e.chunkIndex,
      chunkId: e.chunkId,
      chapterId: e.chapterId,
      startMs: cursor,
      durationMs,
      generated: e.storageKey !== null && e.durationMs !== null,
      storageKey: e.storageKey,
      textLength: e.textLength,
      sentenceOffsets: e.sentenceOffsets,
    }
    cursor += durationMs
    return slot
  })
  return { slots, totalMs: cursor }
}

/**
 * Maps a global time to the chunk playing at that moment.
 *
 * A time exactly on a boundary belongs to the FOLLOWING chunk, so that
 * scrubbing to the end of chunk N starts chunk N+1 instead of replaying the
 * last millisecond of N.
 */
export function timeToPosition(
  timeline: Timeline,
  ms: number,
): { chunkIndex: number; offsetMs: number } {
  const { slots } = timeline
  if (slots.length === 0) return { chunkIndex: 0, offsetMs: 0 }
  if (ms <= 0) return { chunkIndex: slots[0].chunkIndex, offsetMs: 0 }

  const last = slots[slots.length - 1]
  if (ms >= timeline.totalMs) {
    return { chunkIndex: last.chunkIndex, offsetMs: last.durationMs }
  }

  for (const slot of slots) {
    if (ms < slot.startMs + slot.durationMs) {
      return { chunkIndex: slot.chunkIndex, offsetMs: ms - slot.startMs }
    }
  }
  return { chunkIndex: last.chunkIndex, offsetMs: last.durationMs }
}

/** The inverse of timeToPosition, clamped to the timeline. */
export function positionToTime(
  timeline: Timeline,
  chunkIndex: number,
  offsetMs: number,
): number {
  const { slots } = timeline
  if (slots.length === 0) return 0
  const slot = slots.find((s) => s.chunkIndex === chunkIndex)
  if (!slot) return chunkIndex < slots[0].chunkIndex ? 0 : timeline.totalMs
  const clamped = Math.max(0, Math.min(offsetMs, slot.durationMs))
  return slot.startMs + clamped
}

/**
 * The first chunk at or after `from` that has audio, or null if none does.
 * Playback uses this to step over chunks that failed or are not generated
 * yet rather than stalling on them (spec section 10).
 */
export function nextGeneratedIndex(timeline: Timeline, from: number): number | null {
  for (const slot of timeline.slots) {
    if (slot.chunkIndex >= from && slot.generated) return slot.chunkIndex
  }
  return null
}
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run lib/player/__tests__/timeline.test.ts`
Expected: PASS (16 tests)

- [ ] **Step 5: Verify and commit**

```bash
npm run verify
git add lib/player/timeline.ts lib/player/__tests__/timeline.test.ts
git commit -m "feat: map a global scrub position to a chunk and offset"
```

---

### Task 5: Sentence highlighting math

**Files:**
- Create: `lib/player/highlight.ts`
- Test: `lib/player/__tests__/highlight.test.ts`

**Why:** Spec section 9: highlighting is sentence-level and estimated, apportioning elapsed time within a chunk across `sentenceOffsets` by character count. It re-synchronizes exactly at every chunk boundary. No provider emits word timings, so this is the ceiling.

**Interfaces:**
- Consumes: `SentenceOffset` from `@/lib/db/schema`.
- Produces: `export function activeSentenceIndex(offsets: SentenceOffset[], elapsedMs: number, durationMs: number): number` — returns `-1` when there is nothing to highlight. Task 13 depends on this.

- [ ] **Step 1: Write the failing test**

Create `lib/player/__tests__/highlight.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { activeSentenceIndex } from '../highlight'

// Three sentences of 10, 20 and 30 characters across a 60-character chunk.
const offsets = [
  { start: 0, end: 10 },
  { start: 10, end: 30 },
  { start: 30, end: 60 },
]

describe('activeSentenceIndex', () => {
  it('highlights the first sentence at the very start', () => {
    expect(activeSentenceIndex(offsets, 0, 6000)).toBe(0)
  })

  it('apportions by character count, not by sentence count', () => {
    // Half the elapsed time is character 30, which begins sentence 2.
    // Apportioning by sentence count would wrongly give sentence 1.
    expect(activeSentenceIndex(offsets, 3000, 6000)).toBe(2)
  })

  it('highlights a middle sentence', () => {
    // 25% of 60 chars = char 15, inside sentence 1 (10..30).
    expect(activeSentenceIndex(offsets, 1500, 6000)).toBe(1)
  })

  it('stays on the last sentence at the end rather than running past it', () => {
    expect(activeSentenceIndex(offsets, 6000, 6000)).toBe(2)
    expect(activeSentenceIndex(offsets, 9999, 6000)).toBe(2)
  })

  it('clamps negative elapsed time to the first sentence', () => {
    expect(activeSentenceIndex(offsets, -100, 6000)).toBe(0)
  })

  it('returns -1 when there are no sentences to highlight', () => {
    expect(activeSentenceIndex([], 1000, 6000)).toBe(-1)
  })

  it('returns the first sentence rather than dividing by zero', () => {
    // A chunk can legitimately report 0ms before its audio is measured.
    expect(activeSentenceIndex(offsets, 500, 0)).toBe(0)
  })

  it('handles offsets that do not start at zero', () => {
    const shifted = [{ start: 100, end: 110 }, { start: 110, end: 120 }]
    expect(activeSentenceIndex(shifted, 0, 1000)).toBe(0)
    expect(activeSentenceIndex(shifted, 750, 1000)).toBe(1)
  })
})
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run lib/player/__tests__/highlight.test.ts`
Expected: FAIL — `Cannot find module '../highlight'`.

- [ ] **Step 3: Implement**

Create `lib/player/highlight.ts`:

```ts
import type { SentenceOffset } from '@/lib/db/schema'

/**
 * Which sentence is being spoken `elapsedMs` into a chunk.
 *
 * Estimated, not measured: no TTS provider we can use emits word- or
 * sentence-level timestamps, and getting real ones would mean forced
 * alignment (Whisper) as an extra pipeline stage. Instead elapsed time is
 * apportioned across the chunk's characters, which assumes a roughly constant
 * speaking rate. Over a 150-250 word chunk the drift stays small, and it
 * resets exactly at each chunk boundary because every chunk recomputes from
 * its own elapsed time.
 *
 * Returns -1 when there is nothing to highlight.
 */
export function activeSentenceIndex(
  offsets: SentenceOffset[],
  elapsedMs: number,
  durationMs: number,
): number {
  if (offsets.length === 0) return -1
  // A chunk whose duration is not known yet cannot be apportioned; showing
  // the first sentence beats showing none.
  if (durationMs <= 0) return 0

  const first = offsets[0].start
  const last = offsets[offsets.length - 1].end
  const span = last - first
  if (span <= 0) return 0

  const fraction = Math.min(1, Math.max(0, elapsedMs / durationMs))
  const targetChar = first + fraction * span

  for (let i = 0; i < offsets.length; i += 1) {
    if (targetChar < offsets[i].end) return i
  }
  return offsets.length - 1
}
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run lib/player/__tests__/highlight.test.ts`
Expected: PASS (8 tests)

- [ ] **Step 5: Verify and commit**

```bash
npm run verify
git add lib/player/highlight.ts lib/player/__tests__/highlight.test.ts
git commit -m "feat: estimate the spoken sentence from elapsed time"
```

---

### Task 6: Player store

**Files:**
- Create: `stores/playerStore.ts`
- Test: `stores/__tests__/playerStore.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces:
  ```ts
  export const PLAYBACK_SPEEDS = [0.75, 1, 1.25, 1.5, 2] as const
  export type PlaybackSpeed = (typeof PLAYBACK_SPEEDS)[number]
  export type PlayerState = {
    chunkIndex: number; offsetMs: number; isPlaying: boolean
    speed: PlaybackSpeed; voiceId: string
    setPosition(chunkIndex: number, offsetMs: number): void
    setOffset(offsetMs: number): void
    play(): void; pause(): void; toggle(): void
    setSpeed(speed: PlaybackSpeed): void
    setVoice(voiceId: string): void
  }
  export const usePlayerStore: UseBoundStore<StoreApi<PlayerState>>
  ```
  Tasks 7, 9, 10, 11 and 13 depend on these.

- [ ] **Step 1: Write the failing test**

Create `stores/__tests__/playerStore.test.ts`:

```ts
import { describe, it, expect, beforeEach } from 'vitest'
import { usePlayerStore, PLAYBACK_SPEEDS } from '../playerStore'

const reset = () =>
  usePlayerStore.setState({ chunkIndex: 0, offsetMs: 0, isPlaying: false, speed: 1 })

beforeEach(reset)

describe('playerStore', () => {
  it('offers exactly the five speeds the spec fixes', () => {
    expect([...PLAYBACK_SPEEDS]).toEqual([0.75, 1, 1.25, 1.5, 2])
  })

  it('starts paused at the beginning', () => {
    const s = usePlayerStore.getState()
    expect(s.isPlaying).toBe(false)
    expect(s.chunkIndex).toBe(0)
    expect(s.offsetMs).toBe(0)
  })

  it('sets a position as one atomic move', () => {
    usePlayerStore.getState().setPosition(4, 1200)
    expect(usePlayerStore.getState().chunkIndex).toBe(4)
    expect(usePlayerStore.getState().offsetMs).toBe(1200)
  })

  it('advances the offset without disturbing the chunk', () => {
    usePlayerStore.getState().setPosition(3, 0)
    usePlayerStore.getState().setOffset(900)
    expect(usePlayerStore.getState().chunkIndex).toBe(3)
    expect(usePlayerStore.getState().offsetMs).toBe(900)
  })

  it('toggles between playing and paused', () => {
    usePlayerStore.getState().toggle()
    expect(usePlayerStore.getState().isPlaying).toBe(true)
    usePlayerStore.getState().toggle()
    expect(usePlayerStore.getState().isPlaying).toBe(false)
  })

  it('play and pause are idempotent', () => {
    usePlayerStore.getState().play()
    usePlayerStore.getState().play()
    expect(usePlayerStore.getState().isPlaying).toBe(true)
    usePlayerStore.getState().pause()
    usePlayerStore.getState().pause()
    expect(usePlayerStore.getState().isPlaying).toBe(false)
  })

  it('changes speed', () => {
    usePlayerStore.getState().setSpeed(1.5)
    expect(usePlayerStore.getState().speed).toBe(1.5)
  })

  it('rewinds to the start of the chunk when the voice changes', () => {
    // Renditions are keyed (chunkId, providerId, voiceId). A different voice
    // is a different recording with a different length, so keeping the old
    // offset would land somewhere arbitrary in the new audio.
    usePlayerStore.getState().setPosition(2, 5000)
    usePlayerStore.getState().setVoice('bm_george')
    expect(usePlayerStore.getState().voiceId).toBe('bm_george')
    expect(usePlayerStore.getState().chunkIndex).toBe(2)
    expect(usePlayerStore.getState().offsetMs).toBe(0)
  })
})
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run stores/__tests__/playerStore.test.ts`
Expected: FAIL — `Cannot find module '../playerStore'`.

- [ ] **Step 3: Implement**

Create `stores/playerStore.ts`:

```ts
import { create } from 'zustand'

/** Fixed by spec section 9. Not user-extensible. */
export const PLAYBACK_SPEEDS = [0.75, 1, 1.25, 1.5, 2] as const
export type PlaybackSpeed = (typeof PLAYBACK_SPEEDS)[number]

export type PlayerState = {
  chunkIndex: number
  offsetMs: number
  isPlaying: boolean
  speed: PlaybackSpeed
  voiceId: string
  setPosition: (chunkIndex: number, offsetMs: number) => void
  setOffset: (offsetMs: number) => void
  play: () => void
  pause: () => void
  toggle: () => void
  setSpeed: (speed: PlaybackSpeed) => void
  setVoice: (voiceId: string) => void
}

export const usePlayerStore = create<PlayerState>((set) => ({
  chunkIndex: 0,
  offsetMs: 0,
  isPlaying: false,
  speed: 1,
  voiceId: '',

  // One setter rather than two, because a seek changes both and two separate
  // updates would render an instant where the new chunk is paired with the
  // old chunk's offset.
  setPosition: (chunkIndex, offsetMs) => set({ chunkIndex, offsetMs }),
  setOffset: (offsetMs) => set({ offsetMs }),
  play: () => set({ isPlaying: true }),
  pause: () => set({ isPlaying: false }),
  toggle: () => set((s) => ({ isPlaying: !s.isPlaying })),
  setSpeed: (speed) => set({ speed }),
  // Rewinds to the start of the current chunk: a different voice is a
  // different recording of different length, so the old offset would point
  // somewhere meaningless inside it.
  setVoice: (voiceId) => set({ voiceId, offsetMs: 0 }),
}))
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run stores/__tests__/playerStore.test.ts`
Expected: PASS (8 tests)

- [ ] **Step 5: Verify and commit**

```bash
npm run verify
git add stores/playerStore.ts stores/__tests__/playerStore.test.ts
git commit -m "feat: hold player state in a zustand store"
```

---

### Task 7: The double-buffered audio engine

**Files:**
- Create: `hooks/useAudiobookPlayer.ts`
- Test: `hooks/__tests__/useAudiobookPlayer.test.tsx`

**Why:** Spec section 9 mandates two alternating HTML5 `<audio>` elements with `preservesPitch = true`: while chunk N plays on one element, chunk N+1 preloads on the other, so the gap at a chunk boundary is 50–200 ms rather than a full network fetch.

**Note on jsdom:** jsdom implements no media pipeline — `play()` is not even defined. The test therefore stubs `HTMLMediaElement.prototype.play/pause/load` and drives `timeupdate`/`ended` manually. That is the honest limit of what can be tested here; real playback is verified by hand.

**Interfaces:**
- Consumes: `Timeline`, `timeToPosition`, `positionToTime`, `nextGeneratedIndex` (Task 4); `usePlayerStore`, `PlaybackSpeed` (Task 6).
- Produces:
  ```ts
  export function useAudiobookPlayer(timeline: Timeline): {
    currentRef: RefObject<HTMLAudioElement | null>
    nextRef: RefObject<HTMLAudioElement | null>
    elapsedMs: number      // within the current chunk
    globalMs: number       // position on the whole-book timeline
    seekTo(globalMs: number): void
  }
  export function audioUrl(storageKey: string): string
  ```
  Tasks 9 and 11 depend on these.

- [ ] **Step 1: Write the failing test**

Create `hooks/__tests__/useAudiobookPlayer.test.tsx`:

```tsx
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useAudiobookPlayer, audioUrl } from '../useAudiobookPlayer'
import { buildTimeline } from '@/lib/player/timeline'
import { usePlayerStore } from '@/stores/playerStore'
import type { ManifestEntry } from '@/lib/player/manifest'

const entry = (i: number, ms: number | null): ManifestEntry => ({
  chunkId: `c${i}`, chunkIndex: i, chapterId: 'ch',
  storageKey: ms === null ? null : `key-${i}`,
  durationMs: ms, textLength: 100, sentenceOffsets: [],
})

beforeEach(() => {
  // jsdom has no media pipeline at all; these are the minimum stubs that let
  // the hook drive an <audio> element without throwing.
  HTMLMediaElement.prototype.play = vi.fn().mockResolvedValue(undefined)
  HTMLMediaElement.prototype.pause = vi.fn()
  HTMLMediaElement.prototype.load = vi.fn()
  usePlayerStore.setState({ chunkIndex: 0, offsetMs: 0, isPlaying: false, speed: 1 })
})

describe('audioUrl', () => {
  it('encodes the storage key so slashes survive the path segment', () => {
    expect(audioUrl('renditions/kokoro/af/x.mp3')).toBe(
      '/api/audio/renditions%2Fkokoro%2Faf%2Fx.mp3',
    )
  })
})

describe('useAudiobookPlayer', () => {
  const timeline = buildTimeline([entry(0, 1000), entry(1, 2000), entry(2, 1000)])

  it('reports a global position built from the chunk and its offset', () => {
    const { result } = renderHook(() => useAudiobookPlayer(timeline))
    act(() => { usePlayerStore.getState().setPosition(1, 500) })
    expect(result.current.globalMs).toBe(1500)
  })

  it('seeks to the chunk containing a global time', () => {
    const { result } = renderHook(() => useAudiobookPlayer(timeline))
    act(() => { result.current.seekTo(2500) })
    expect(usePlayerStore.getState().chunkIndex).toBe(1)
    expect(usePlayerStore.getState().offsetMs).toBe(1500)
  })

  it('applies preservesPitch so speed changes do not raise the voice', () => {
    // Web Audio was rejected precisely because its playbackRate is naive
    // resampling. If this is ever dropped, narration goes chipmunk at 1.5x.
    const { result } = renderHook(() => useAudiobookPlayer(timeline))
    act(() => { usePlayerStore.getState().setSpeed(1.5) })
    const el = result.current.currentRef.current!
    expect(el.preservesPitch).toBe(true)
    expect(el.playbackRate).toBe(1.5)
  })

  it('advances to the next chunk when the current one ends', () => {
    const { result } = renderHook(() => useAudiobookPlayer(timeline))
    act(() => { usePlayerStore.getState().setPosition(0, 0) })
    act(() => { result.current.currentRef.current!.dispatchEvent(new Event('ended')) })
    expect(usePlayerStore.getState().chunkIndex).toBe(1)
    expect(usePlayerStore.getState().offsetMs).toBe(0)
  })

  it('steps over a chunk that has no audio instead of stalling on it', () => {
    // Spec section 10: "Player steps over it". A gap must not end playback.
    const gapped = buildTimeline([entry(0, 1000), entry(1, null), entry(2, 1000)])
    const { result } = renderHook(() => useAudiobookPlayer(gapped))
    act(() => { usePlayerStore.getState().setPosition(0, 0) })
    act(() => { result.current.currentRef.current!.dispatchEvent(new Event('ended')) })
    expect(usePlayerStore.getState().chunkIndex).toBe(2)
  })

  it('stops playing at the end of the book', () => {
    const { result } = renderHook(() => useAudiobookPlayer(timeline))
    act(() => { usePlayerStore.getState().setPosition(2, 0); usePlayerStore.getState().play() })
    act(() => { result.current.currentRef.current!.dispatchEvent(new Event('ended')) })
    expect(usePlayerStore.getState().isPlaying).toBe(false)
  })

  it('keeps the store offset in step with real playback', () => {
    // If the offset only moved on seeks, the scrubber would freeze during
    // playback and the saved resume position would never advance.
    const { result } = renderHook(() => useAudiobookPlayer(timeline))
    act(() => { usePlayerStore.getState().setPosition(1, 0) })
    const el = result.current.currentRef.current!
    Object.defineProperty(el, 'currentTime', { value: 0.75, configurable: true })
    act(() => { el.dispatchEvent(new Event('timeupdate')) })
    expect(usePlayerStore.getState().offsetMs).toBe(750)
    expect(result.current.globalMs).toBe(1750)
  })

  it('preloads the following chunk while the current one plays', () => {
    const { result } = renderHook(() => useAudiobookPlayer(timeline))
    act(() => { usePlayerStore.getState().setPosition(0, 0) })
    expect(result.current.nextRef.current!.getAttribute('src')).toBe(audioUrl('key-1'))
  })
})
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run hooks/__tests__/useAudiobookPlayer.test.tsx`
Expected: FAIL — `Cannot find module '../useAudiobookPlayer'`.

- [ ] **Step 3: Implement**

Create `hooks/useAudiobookPlayer.ts`:

```ts
'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  positionToTime, timeToPosition, nextGeneratedIndex, type Timeline,
} from '@/lib/player/timeline'
import { usePlayerStore } from '@/stores/playerStore'

/**
 * Storage keys contain slashes, and a slash inside a single dynamic segment
 * would be read as extra path segments and miss the route entirely.
 */
export function audioUrl(storageKey: string): string {
  return `/api/audio/${encodeURIComponent(storageKey)}`
}

/**
 * Two alternating <audio> elements: chunk N plays on one while N+1 preloads
 * on the other. Spec section 9 chose this over Web Audio because
 * AudioBufferSourceNode.playbackRate is naive resampling that raises pitch,
 * which is unusable for narration; `preservesPitch` on a media element gives
 * browser-native pitch correction for free. The cost is 50-200ms of slop at
 * each chunk transition, which is acceptable because chunk boundaries fall on
 * paragraph breaks where a short pause reads as natural narration.
 */
export function useAudiobookPlayer(timeline: Timeline) {
  const currentRef = useRef<HTMLAudioElement | null>(null)
  const nextRef = useRef<HTMLAudioElement | null>(null)
  const [elapsedMs, setElapsedMs] = useState(0)

  const chunkIndex = usePlayerStore((s) => s.chunkIndex)
  const offsetMs = usePlayerStore((s) => s.offsetMs)
  const isPlaying = usePlayerStore((s) => s.isPlaying)
  const speed = usePlayerStore((s) => s.speed)
  const setPosition = usePlayerStore((s) => s.setPosition)
  const setOffset = usePlayerStore((s) => s.setOffset)
  const pause = usePlayerStore((s) => s.pause)

  const slot = useMemo(
    () => timeline.slots.find((s) => s.chunkIndex === chunkIndex) ?? null,
    [timeline, chunkIndex],
  )
  const nextSlot = useMemo(() => {
    const i = nextGeneratedIndex(timeline, chunkIndex + 1)
    return i === null ? null : timeline.slots.find((s) => s.chunkIndex === i) ?? null
  }, [timeline, chunkIndex])

  // Lazily create both elements once. They are not rendered as JSX because
  // React would reconcile their `src` and fight the manual preloading below.
  useEffect(() => {
    if (!currentRef.current) currentRef.current = new Audio()
    if (!nextRef.current) nextRef.current = new Audio()
    const els = [currentRef.current, nextRef.current]
    for (const el of els) {
      el.preload = 'auto'
      el.preservesPitch = true
    }
    return () => {
      for (const el of els) {
        el.pause()
        el.removeAttribute('src')
      }
    }
  }, [])

  // Point the active element at the current chunk.
  useEffect(() => {
    const el = currentRef.current
    if (!el || !slot) return
    const url = slot.generated && slot.storageKey ? audioUrl(slot.storageKey) : null
    if (!url) return
    if (el.getAttribute('src') !== url) {
      el.setAttribute('src', url)
      el.load()
    }
    el.currentTime = offsetMs / 1000
    // offsetMs intentionally excluded: including it would re-seek the element
    // on every timeupdate, which is what produces stuttering playback.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slot])

  // Preload the following chunk on the idle element.
  useEffect(() => {
    const el = nextRef.current
    if (!el) return
    const url = nextSlot?.storageKey ? audioUrl(nextSlot.storageKey) : null
    if (url && el.getAttribute('src') !== url) {
      el.setAttribute('src', url)
      el.load()
    }
  }, [nextSlot])

  useEffect(() => {
    const el = currentRef.current
    if (!el) return
    el.preservesPitch = true
    el.playbackRate = speed
  }, [speed])

  useEffect(() => {
    const el = currentRef.current
    if (!el) return
    if (isPlaying) void el.play()
    else el.pause()
  }, [isPlaying, slot])

  useEffect(() => {
    const el = currentRef.current
    if (!el) return

    const onTime = () => {
      const ms = el.currentTime * 1000
      setElapsedMs(ms)
      // The store's offset is the single source of truth for "where are we",
      // so it has to track real playback, not just seeks. Without this,
      // globalMs freezes at the last seek and both the scrubber and the
      // saved resume position silently stop moving while audio plays.
      setOffset(ms)
    }
    const onEnded = () => {
      // Step over chunks with no audio rather than stalling: a book being
      // generated has holes, and stopping at the first one would make the
      // player look broken.
      const next = nextGeneratedIndex(timeline, chunkIndex + 1)
      if (next === null) {
        pause()
        return
      }
      setPosition(next, 0)
    }

    el.addEventListener('timeupdate', onTime)
    el.addEventListener('ended', onEnded)
    return () => {
      el.removeEventListener('timeupdate', onTime)
      el.removeEventListener('ended', onEnded)
    }
  }, [timeline, chunkIndex, setPosition, setOffset, pause])

  const seekTo = useCallback(
    (globalMs: number) => {
      const p = timeToPosition(timeline, globalMs)
      setPosition(p.chunkIndex, p.offsetMs)
      setElapsedMs(p.offsetMs)
    },
    [timeline, setPosition],
  )

  const globalMs = positionToTime(timeline, chunkIndex, offsetMs)

  return { currentRef, nextRef, elapsedMs, globalMs, seekTo }
}
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run hooks/__tests__/useAudiobookPlayer.test.tsx`
Expected: PASS (9 tests)

- [ ] **Step 5: Verify and commit**

```bash
npm run verify
git add hooks/useAudiobookPlayer.ts hooks/__tests__/useAudiobookPlayer.test.tsx
git commit -m "feat: play chunks back to back with two audio elements"
```

---

### Task 8: Scrubber

**Files:**
- Create: `components/player/Scrubber.tsx`
- Test: `components/player/__tests__/Scrubber.test.tsx`

**Interfaces:**
- Consumes: `Timeline` (Task 4).
- Produces: `export function Scrubber({ timeline, globalMs, onSeek }: { timeline: Timeline; globalMs: number; onSeek: (ms: number) => void })`. Task 9 uses it.

- [ ] **Step 1: Write the failing test**

Create `components/player/__tests__/Scrubber.test.tsx`:

```tsx
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { Scrubber } from '../Scrubber'
import { buildTimeline } from '@/lib/player/timeline'
import type { ManifestEntry } from '@/lib/player/manifest'

const entry = (i: number, ms: number | null): ManifestEntry => ({
  chunkId: `c${i}`, chunkIndex: i, chapterId: 'ch',
  storageKey: ms === null ? null : `k${i}`, durationMs: ms,
  textLength: 100, sentenceOffsets: [],
})

const timeline = buildTimeline([entry(0, 1000), entry(1, null), entry(2, 1000)])

describe('Scrubber', () => {
  it('exposes the whole-book timeline as a slider', () => {
    render(<Scrubber timeline={timeline} globalMs={0} onSeek={() => {}} />)
    const slider = screen.getByRole('slider')
    expect(slider).toHaveAttribute('aria-valuemin', '0')
    expect(slider).toHaveAttribute('aria-valuemax', String(timeline.totalMs))
  })

  it('reports the current position', () => {
    render(<Scrubber timeline={timeline} globalMs={1500} onSeek={() => {}} />)
    expect(screen.getByRole('slider')).toHaveAttribute('aria-valuenow', '1500')
  })

  it('seeks when dragged', () => {
    const onSeek = vi.fn()
    render(<Scrubber timeline={timeline} globalMs={0} onSeek={onSeek} />)
    fireEvent.change(screen.getByRole('slider'), { target: { value: '2200' } })
    expect(onSeek).toHaveBeenCalledWith(2200)
  })

  it('marks ungenerated stretches so they are visibly distinct', () => {
    // Spec section 9: chunks without renditions render as a distinct
    // "not yet generated" region rather than looking playable.
    const { container } = render(
      <Scrubber timeline={timeline} globalMs={0} onSeek={() => {}} />,
    )
    const gaps = container.querySelectorAll('[data-generated="false"]')
    expect(gaps).toHaveLength(1)
  })

  it('shows elapsed and total time in hours and minutes', () => {
    render(<Scrubber timeline={timeline} globalMs={65_000} onSeek={() => {}} />)
    expect(screen.getByText('1:05')).toBeInTheDocument()
  })

  it('renders a zero-length book without dividing by zero', () => {
    const empty = buildTimeline([])
    render(<Scrubber timeline={empty} globalMs={0} onSeek={() => {}} />)
    expect(screen.getByRole('slider')).toHaveAttribute('aria-valuemax', '0')
  })
})
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run components/player/__tests__/Scrubber.test.tsx`
Expected: FAIL — `Cannot find module '../Scrubber'`.

- [ ] **Step 3: Implement**

Create `components/player/Scrubber.tsx`:

```tsx
'use client'

import type { Timeline } from '@/lib/player/timeline'

export function formatMs(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m)
  return h > 0 ? `${h}:${mm}:${String(s).padStart(2, '0')}` : `${mm}:${String(s).padStart(2, '0')}`
}

export function Scrubber({
  timeline,
  globalMs,
  onSeek,
}: {
  timeline: Timeline
  globalMs: number
  onSeek: (ms: number) => void
}) {
  const total = timeline.totalMs
  const pct = (ms: number) => (total > 0 ? (ms / total) * 100 : 0)

  return (
    <div className="w-full">
      <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-neutral-800">
        {/*
          Ungenerated stretches are drawn as their own bands rather than left
          blank: the user is generating the book while listening, and a plain
          empty bar gives no hint that the region is pending rather than
          silent.
        */}
        {timeline.slots
          .filter((s) => !s.generated)
          .map((s) => (
            <div
              key={s.chunkId}
              data-generated="false"
              className="absolute inset-y-0 bg-neutral-700/60"
              style={{ left: `${pct(s.startMs)}%`, width: `${pct(s.durationMs)}%` }}
            />
          ))}
        <div
          className="absolute inset-y-0 left-0 bg-neutral-100"
          style={{ width: `${pct(globalMs)}%` }}
        />
      </div>

      {/*
        A native range input rather than a custom drag handler: it brings
        keyboard seeking, touch, and screen-reader support that would
        otherwise all have to be rebuilt.
      */}
      <input
        type="range"
        min={0}
        max={total}
        step={1000}
        value={Math.min(globalMs, total)}
        onChange={(e) => onSeek(Number(e.target.value))}
        aria-label="Seek"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={Math.round(globalMs)}
        className="mt-1 w-full cursor-pointer appearance-none bg-transparent"
      />

      <div className="flex justify-between text-xs tabular-nums text-neutral-500">
        <span>{formatMs(globalMs)}</span>
        <span>{formatMs(total)}</span>
      </div>
    </div>
  )
}
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run components/player/__tests__/Scrubber.test.tsx`
Expected: PASS (6 tests)

- [ ] **Step 5: Verify and commit**

```bash
npm run verify
git add components/player/Scrubber.tsx components/player/__tests__/Scrubber.test.tsx
git commit -m "feat: scrub the whole book and show ungenerated regions"
```

---

### Task 9: Speed control

**Files:**
- Create: `components/player/SpeedControl.tsx`
- Test: `components/player/__tests__/SpeedControl.test.tsx`

**Interfaces:**
- Consumes: `PLAYBACK_SPEEDS`, `PlaybackSpeed` (Task 6).
- Produces: `export function SpeedControl({ value, onChange }: { value: PlaybackSpeed; onChange: (s: PlaybackSpeed) => void })`. Task 10 uses it.

- [ ] **Step 1: Write the failing test**

Create `components/player/__tests__/SpeedControl.test.tsx`:

```tsx
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { SpeedControl } from '../SpeedControl'

describe('SpeedControl', () => {
  it('offers exactly the five speeds the spec fixes', () => {
    render(<SpeedControl value={1} onChange={() => {}} />)
    const options = screen.getAllByRole('option') as HTMLOptionElement[]
    expect(options.map((o) => o.value)).toEqual(['0.75', '1', '1.25', '1.5', '2'])
  })

  it('shows the active speed', () => {
    render(<SpeedControl value={1.5} onChange={() => {}} />)
    expect((screen.getByRole('combobox') as HTMLSelectElement).value).toBe('1.5')
  })

  it('reports a numeric speed, not a string', () => {
    const onChange = vi.fn()
    render(<SpeedControl value={1} onChange={onChange} />)
    fireEvent.change(screen.getByRole('combobox'), { target: { value: '2' } })
    expect(onChange).toHaveBeenCalledWith(2)
  })

  it('labels itself for assistive tech', () => {
    render(<SpeedControl value={1} onChange={() => {}} />)
    expect(screen.getByLabelText('Playback speed')).toBeInTheDocument()
  })
})
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run components/player/__tests__/SpeedControl.test.tsx`
Expected: FAIL — `Cannot find module '../SpeedControl'`.

- [ ] **Step 3: Implement**

Create `components/player/SpeedControl.tsx`:

```tsx
'use client'

import { PLAYBACK_SPEEDS, type PlaybackSpeed } from '@/stores/playerStore'

export function SpeedControl({
  value,
  onChange,
}: {
  value: PlaybackSpeed
  onChange: (speed: PlaybackSpeed) => void
}) {
  return (
    <label className="flex items-center gap-2 text-sm text-neutral-400">
      <span className="sr-only">Playback speed</span>
      <select
        aria-label="Playback speed"
        value={value}
        // The option value is a string; the store and the media element both
        // need a number, so convert here rather than leaking '1.5' downstream.
        onChange={(e) => onChange(Number(e.target.value) as PlaybackSpeed)}
        className="rounded-lg border border-neutral-700 bg-neutral-900 px-2 py-1 text-sm text-neutral-200"
      >
        {PLAYBACK_SPEEDS.map((s) => (
          <option key={s} value={s}>
            {s}×
          </option>
        ))}
      </select>
    </label>
  )
}
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run components/player/__tests__/SpeedControl.test.tsx`
Expected: PASS (4 tests)

- [ ] **Step 5: Verify and commit**

```bash
npm run verify
git add components/player/SpeedControl.tsx components/player/__tests__/SpeedControl.test.tsx
git commit -m "feat: choose a playback speed"
```

---

### Task 10: Player bar

**Files:**
- Create: `components/player/PlayerBar.tsx`
- Modify: `components/player/VoiceSelector.tsx` — add an optional `id` prop
- Test: `components/player/__tests__/PlayerBar.test.tsx`

**Controller ruling (pre-flight):** `VoiceSelector` currently hardcodes
`id="voice"` on its `<select>` and `htmlFor="voice"` on its `<label>`. Task 13
mounts `PlayerBar` on the book page, which already renders a `VoiceSelector`
inside `SynthesisPanel` — two nodes with the same DOM id. Add an optional
`id?: string` prop defaulting to `'voice'`, use it for both `id` and
`htmlFor`, and have `PlayerBar` pass `id="player-voice"`. Existing callers
are unaffected because the default preserves today's markup.

**Interfaces:**
- Consumes: `useAudiobookPlayer` (Task 7), `Scrubber` (Task 8), `SpeedControl` (Task 9), `usePlayerStore` (Task 6), `buildTimeline` (Task 4), `ManifestEntry` (Task 2), existing `VoiceSelector` and `KOKORO_VOICES`/`GEMINI_VOICES`.
- Produces: `export function PlayerBar({ entries, providerId, initialVoiceId }: { entries: ManifestEntry[]; providerId: string; initialVoiceId: string })`. Task 12 mounts it.

- [ ] **Step 1: Write the failing test**

Create `components/player/__tests__/PlayerBar.test.tsx`:

```tsx
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { PlayerBar } from '../PlayerBar'
import { usePlayerStore } from '@/stores/playerStore'
import type { ManifestEntry } from '@/lib/player/manifest'

const entry = (i: number, ms: number | null): ManifestEntry => ({
  chunkId: `c${i}`, chunkIndex: i, chapterId: 'ch',
  storageKey: ms === null ? null : `k${i}`, durationMs: ms,
  textLength: 100, sentenceOffsets: [],
})

beforeEach(() => {
  HTMLMediaElement.prototype.play = vi.fn().mockResolvedValue(undefined)
  HTMLMediaElement.prototype.pause = vi.fn()
  HTMLMediaElement.prototype.load = vi.fn()
  usePlayerStore.setState({ chunkIndex: 0, offsetMs: 0, isPlaying: false, speed: 1, voiceId: 'af_heart' })
})

const entries = [entry(0, 1000), entry(1, 2000)]

describe('PlayerBar', () => {
  it('starts paused and offers Play', () => {
    render(<PlayerBar entries={entries} providerId="kokoro" initialVoiceId="af_heart" />)
    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument()
  })

  it('toggles to Pause when playing', () => {
    render(<PlayerBar entries={entries} providerId="kokoro" initialVoiceId="af_heart" />)
    fireEvent.click(screen.getByRole('button', { name: 'Play' }))
    expect(screen.getByRole('button', { name: 'Pause' })).toBeInTheDocument()
  })

  it('skips back and forward a chunk at a time', () => {
    render(<PlayerBar entries={entries} providerId="kokoro" initialVoiceId="af_heart" />)
    fireEvent.click(screen.getByRole('button', { name: 'Next segment' }))
    expect(usePlayerStore.getState().chunkIndex).toBe(1)
    fireEvent.click(screen.getByRole('button', { name: 'Previous segment' }))
    expect(usePlayerStore.getState().chunkIndex).toBe(0)
  })

  it('offers the scrubber and the speed control', () => {
    render(<PlayerBar entries={entries} providerId="kokoro" initialVoiceId="af_heart" />)
    expect(screen.getByRole('slider', { name: 'Seek' })).toBeInTheDocument()
    expect(screen.getByLabelText('Playback speed')).toBeInTheDocument()
  })

  it('gives its voice selector a distinct id from the one on the page', () => {
    // SynthesisPanel renders a VoiceSelector too; duplicate DOM ids break
    // label association for both.
    const { container } = render(
      <PlayerBar entries={entries} providerId="kokoro" initialVoiceId="af_heart" />,
    )
    expect(container.querySelector('#player-voice')).not.toBeNull()
    expect(container.querySelector('#voice')).toBeNull()
  })

  it('tells the user when no audio exists yet instead of offering dead controls', () => {
    render(
      <PlayerBar entries={[entry(0, null)]} providerId="kokoro" initialVoiceId="af_heart" />,
    )
    expect(screen.getByText(/no audio yet/i)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Play' })).toBeNull()
  })
})
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run components/player/__tests__/PlayerBar.test.tsx`
Expected: FAIL — `Cannot find module '../PlayerBar'`.

- [ ] **Step 3: Implement**

Create `components/player/PlayerBar.tsx`:

```tsx
'use client'

import { useEffect, useMemo } from 'react'
import { Play, Pause, SkipBack, SkipForward } from 'lucide-react'
import { buildTimeline, nextGeneratedIndex } from '@/lib/player/timeline'
import type { ManifestEntry } from '@/lib/player/manifest'
import { useAudiobookPlayer } from '@/hooks/useAudiobookPlayer'
import { usePlayerStore } from '@/stores/playerStore'
import { Scrubber } from './Scrubber'
import { SpeedControl } from './SpeedControl'
import { VoiceSelector } from './VoiceSelector'
import { GEMINI_VOICES } from '@/lib/adapters/tts/voices'
import { KOKORO_VOICES } from '@/lib/adapters/tts/kokoro-voices'

export function PlayerBar({
  entries,
  providerId,
  initialVoiceId,
}: {
  entries: ManifestEntry[]
  providerId: string
  initialVoiceId: string
}) {
  const timeline = useMemo(() => buildTimeline(entries), [entries])
  const { globalMs, seekTo } = useAudiobookPlayer(timeline)

  const isPlaying = usePlayerStore((s) => s.isPlaying)
  const toggle = usePlayerStore((s) => s.toggle)
  const speed = usePlayerStore((s) => s.speed)
  const setSpeed = usePlayerStore((s) => s.setSpeed)
  const voiceId = usePlayerStore((s) => s.voiceId)
  const setVoice = usePlayerStore((s) => s.setVoice)
  const chunkIndex = usePlayerStore((s) => s.chunkIndex)
  const setPosition = usePlayerStore((s) => s.setPosition)

  useEffect(() => {
    if (!usePlayerStore.getState().voiceId) setVoice(initialVoiceId)
  }, [initialVoiceId, setVoice])

  const voices = providerId === 'kokoro' ? KOKORO_VOICES : GEMINI_VOICES
  const anyAudio = timeline.slots.some((s) => s.generated)

  // Nothing to play yet: offering a Play button that silently does nothing is
  // worse than saying so.
  if (!anyAudio) {
    return (
      <section className="rounded-xl border border-neutral-800 bg-neutral-900 p-4 text-sm text-neutral-400">
        No audio yet — generate some segments above and the player will appear here.
      </section>
    )
  }

  const step = (delta: number) => {
    const target = chunkIndex + delta
    if (delta > 0) {
      const next = nextGeneratedIndex(timeline, target)
      if (next !== null) setPosition(next, 0)
      return
    }
    // Backwards has no helper: walk down to the nearest generated chunk.
    for (let i = target; i >= 0; i -= 1) {
      const slot = timeline.slots.find((s) => s.chunkIndex === i)
      if (slot?.generated) {
        setPosition(i, 0)
        return
      }
    }
  }

  return (
    <section className="sticky bottom-0 z-10 rounded-xl border border-neutral-800 bg-neutral-900/95 p-4 backdrop-blur">
      {/*
        globalMs alone: the hook keeps the store's offset in step with real
        playback, so this already advances while audio plays. Adding elapsedMs
        on top would double-count the offset within the current chunk.
      */}
      <Scrubber timeline={timeline} globalMs={globalMs} onSeek={seekTo} />

      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button
          type="button"
          aria-label="Previous segment"
          onClick={() => step(-1)}
          className="rounded-lg border border-neutral-700 p-2 text-neutral-300 hover:text-neutral-100"
        >
          <SkipBack className="h-4 w-4" />
        </button>

        <button
          type="button"
          aria-label={isPlaying ? 'Pause' : 'Play'}
          onClick={toggle}
          className="rounded-lg bg-neutral-100 p-2 text-neutral-900"
        >
          {isPlaying ? <Pause className="h-5 w-5" /> : <Play className="h-5 w-5" />}
        </button>

        <button
          type="button"
          aria-label="Next segment"
          onClick={() => step(1)}
          className="rounded-lg border border-neutral-700 p-2 text-neutral-300 hover:text-neutral-100"
        >
          <SkipForward className="h-4 w-4" />
        </button>

        <SpeedControl value={speed} onChange={setSpeed} />
        {/*
          A distinct id: SynthesisPanel already renders a VoiceSelector on
          this same page, and VoiceSelector's label targets its input by id.
          Two `id="voice"` nodes on one page break label association and make
          getByLabelText ambiguous.
        */}
        <VoiceSelector
          id="player-voice"
          voices={voices}
          value={voiceId || initialVoiceId}
          onChange={setVoice}
        />
      </div>
    </section>
  )
}
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run components/player/__tests__/PlayerBar.test.tsx`
Expected: PASS (6 tests)

- [ ] **Step 5: Verify and commit**

```bash
npm run verify
git add components/player/PlayerBar.tsx components/player/VoiceSelector.tsx components/player/__tests__/PlayerBar.test.tsx
git commit -m "feat: assemble the player bar"
```

---

### Task 11: Resume position

**Files:**
- Create: `lib/player/position.ts`
- Create: `app/api/books/[id]/position/route.ts`
- Test: `lib/player/__tests__/position.test.ts`

**Why:** `playback_positions` exists in the schema and nothing reads or writes it. An audiobook that forgets where you were is not usable for an 80,000-word book.

**Interfaces:**
- Consumes: `db`, `playbackPositions`, `books`; `NotFoundError`.
- Produces:
  ```ts
  export async function getPosition(userId: string, bookId: string): Promise<{ chunkIndex: number; offsetMs: number }>
  export async function savePosition(userId: string, bookId: string, chunkIndex: number, offsetMs: number): Promise<void>
  ```
  plus `GET`/`PUT /api/books/:id/position`. Task 12 uses `getPosition`.

- [ ] **Step 1: Write the failing test**

Create `lib/player/__tests__/position.test.ts`:

```ts
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { db } from '@/lib/db'
import { books, users } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'
import { getPosition, savePosition } from '../position'
import { NotFoundError } from '@/lib/pipeline/ingest'

const USER = 'pos-user'
const OTHER = 'pos-other'
const BOOK = 'pos-book'

beforeAll(async () => {
  await db.insert(users).values([
    { id: USER, email: 'pos-user@test.local' },
    { id: OTHER, email: 'pos-other@test.local' },
  ])
  // sourceFilename is NOT NULL in the books table.
  await db.insert(books).values({
    id: BOOK, userId: USER, title: 'P', sourceFilename: 'p.epub', status: 'ready',
  })
})

afterAll(async () => {
  await db.delete(books).where(eq(books.id, BOOK))
  await db.delete(users).where(eq(users.id, USER))
  await db.delete(users).where(eq(users.id, OTHER))
})

describe('playback position', () => {
  it('starts at the beginning when nothing was ever saved', async () => {
    expect(await getPosition(USER, BOOK)).toEqual({ chunkIndex: 0, offsetMs: 0 })
  })

  it('round-trips a saved position', async () => {
    await savePosition(USER, BOOK, 12, 3400)
    expect(await getPosition(USER, BOOK)).toEqual({ chunkIndex: 12, offsetMs: 3400 })
  })

  it('overwrites rather than accumulating rows', async () => {
    // The table's primary key is (userId, bookId), so a second save must
    // upsert. A plain insert would throw on the second call.
    await savePosition(USER, BOOK, 12, 3400)
    await savePosition(USER, BOOK, 30, 10)
    expect(await getPosition(USER, BOOK)).toEqual({ chunkIndex: 30, offsetMs: 10 })
  })

  it("treats another user's book as nonexistent when saving", async () => {
    await expect(savePosition(OTHER, BOOK, 5, 0)).rejects.toThrow(NotFoundError)
  })

  it("treats another user's book as nonexistent when reading", async () => {
    await expect(getPosition(OTHER, BOOK)).rejects.toThrow(NotFoundError)
  })

  it('rejects a negative position rather than storing it', async () => {
    await expect(savePosition(USER, BOOK, -1, 0)).rejects.toThrow()
    await expect(savePosition(USER, BOOK, 0, -5)).rejects.toThrow()
  })
})
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run lib/player/__tests__/position.test.ts`
Expected: FAIL — `Cannot find module '../position'`.

- [ ] **Step 3: Implement**

Create `lib/player/position.ts`:

```ts
import { and, eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { books, playbackPositions } from '@/lib/db/schema'
import { NotFoundError } from '@/lib/pipeline/ingest'
import { ValidationError } from '@/lib/api/validation'

async function assertOwnedBook(userId: string, bookId: string): Promise<void> {
  const [book] = await db
    .select({ id: books.id })
    .from(books)
    .where(and(eq(books.id, bookId), eq(books.userId, userId)))
    .limit(1)
  // NotFound rather than Forbidden: another user's book must be
  // indistinguishable from one that does not exist.
  if (!book) throw new NotFoundError('Book not found')
}

export async function getPosition(
  userId: string,
  bookId: string,
): Promise<{ chunkIndex: number; offsetMs: number }> {
  await assertOwnedBook(userId, bookId)
  const [row] = await db
    .select({
      chunkIndex: playbackPositions.chunkIndex,
      offsetMs: playbackPositions.offsetMs,
    })
    .from(playbackPositions)
    .where(
      and(eq(playbackPositions.userId, userId), eq(playbackPositions.bookId, bookId)),
    )
    .limit(1)
  // Never listened to is a real, ordinary state - the start of the book.
  return row ?? { chunkIndex: 0, offsetMs: 0 }
}

export async function savePosition(
  userId: string,
  bookId: string,
  chunkIndex: number,
  offsetMs: number,
): Promise<void> {
  if (!Number.isInteger(chunkIndex) || chunkIndex < 0) {
    throw new ValidationError('chunkIndex must be a non-negative integer')
  }
  if (!Number.isFinite(offsetMs) || offsetMs < 0) {
    throw new ValidationError('offsetMs must be a non-negative number')
  }
  await assertOwnedBook(userId, bookId)
  await db
    .insert(playbackPositions)
    .values({ userId, bookId, chunkIndex, offsetMs: Math.round(offsetMs) })
    // The primary key is (userId, bookId), so every later save for the same
    // book is an update, not a new row.
    .onConflictDoUpdate({
      target: [playbackPositions.userId, playbackPositions.bookId],
      set: { chunkIndex, offsetMs: Math.round(offsetMs), updatedAt: new Date() },
    })
}
```

Create `app/api/books/[id]/position/route.ts`:

```ts
import { NextResponse } from 'next/server'
import { requireUserId } from '@/lib/auth'
import { isUnauthorized, ValidationError } from '@/lib/api/validation'
import { getPosition, savePosition } from '@/lib/player/position'
import { NotFoundError } from '@/lib/pipeline/ingest'

async function userOr401(): Promise<string | NextResponse> {
  try {
    return await requireUserId()
  } catch (err) {
    if (isUnauthorized(err)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Authentication check failed' }, { status: 500 })
  }
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const userId = await userOr401()
  if (typeof userId !== 'string') return userId
  const { id } = await params
  try {
    return NextResponse.json(await getPosition(userId, id))
  } catch (err) {
    if (err instanceof NotFoundError) {
      return NextResponse.json({ error: 'Book not found' }, { status: 404 })
    }
    return NextResponse.json({ error: 'Failed to read position' }, { status: 500 })
  }
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const userId = await userOr401()
  if (typeof userId !== 'string') return userId

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const { id } = await params
  const { chunkIndex, offsetMs } = (body ?? {}) as {
    chunkIndex?: unknown
    offsetMs?: unknown
  }

  try {
    await savePosition(userId, id, Number(chunkIndex), Number(offsetMs))
    return NextResponse.json({ ok: true })
  } catch (err) {
    if (err instanceof ValidationError) {
      return NextResponse.json({ error: err.message }, { status: 400 })
    }
    if (err instanceof NotFoundError) {
      return NextResponse.json({ error: 'Book not found' }, { status: 404 })
    }
    return NextResponse.json({ error: 'Failed to save position' }, { status: 500 })
  }
}
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run lib/player/__tests__/position.test.ts && npx vitest run app/__tests__/auth-coverage.test.ts`
Expected: PASS (6 tests + auth coverage)

- [ ] **Step 5: Verify and commit**

```bash
npm run verify
git add lib/player/position.ts app/api/books/[id]/position/route.ts lib/player/__tests__/position.test.ts
git commit -m "feat: remember where the listener stopped"
```

---

### Task 12: Persist position while listening

**Files:**
- Modify: `components/player/PlayerBar.tsx`
- Test: `components/player/__tests__/PlayerBar.test.tsx` (extend)

**Controller ruling (pre-flight):** making `bookId` and `initialPosition`
required breaks the tests Task 10 wrote, which render `PlayerBar` without
them. Update those tests in this task to pass `bookId="b1"` and
`initialPosition={{ chunkIndex: 0, offsetMs: 0 }}`. Do NOT make the props
optional — an optional `bookId` would silently disable position saving for
any caller that forgot it, which is the exact bug this task exists to prevent.

**Why:** Task 11 built the endpoint; nothing calls it yet. Saving on every `timeupdate` would mean ~4 writes per second per listener, so it must be throttled and must also fire when the tab goes away.

**Interfaces:**
- Consumes: `PUT /api/books/:id/position` (Task 11).
- Produces: `PlayerBar` gains required props `bookId: string` and `initialPosition: { chunkIndex: number; offsetMs: number }`. Task 13 passes them.

- [ ] **Step 1: Write the failing test**

Append to `components/player/__tests__/PlayerBar.test.tsx` (add `act` to the existing `@testing-library/react` import at the top of the file):

```tsx
describe('PlayerBar position persistence', () => {
  it('resumes from the saved position instead of the start', () => {
    render(
      <PlayerBar
        entries={entries} providerId="kokoro" initialVoiceId="af_heart"
        bookId="b1" initialPosition={{ chunkIndex: 1, offsetMs: 500 }}
      />,
    )
    expect(usePlayerStore.getState().chunkIndex).toBe(1)
    expect(usePlayerStore.getState().offsetMs).toBe(500)
  })

  it('saves the position, but not once per timeupdate', async () => {
    // Two failure modes, both pinned here: saving on every offset change
    // would be ~4 writes a second per listener, and saving never at all
    // would lose the resume point entirely. Removing the throttle fails the
    // upper bound; removing the save fails the lower one.
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) })
    vi.stubGlobal('fetch', fetchMock)
    try {
      render(
        <PlayerBar
          entries={entries} providerId="kokoro" initialVoiceId="af_heart"
          bookId="b1" initialPosition={{ chunkIndex: 0, offsetMs: 0 }}
        />,
      )
      for (let i = 0; i < 20; i += 1) {
        act(() => { usePlayerStore.getState().setOffset(i * 250) })
      }
      const puts = fetchMock.mock.calls.filter(
        (c) => (c[1] as RequestInit)?.method === 'PUT',
      )
      expect(puts.length).toBeGreaterThanOrEqual(1)
      expect(puts.length).toBeLessThan(20)
      expect(String(puts[0][0])).toBe('/api/books/b1/position')
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
```


- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run components/player/__tests__/PlayerBar.test.tsx`
Expected: FAIL — `PlayerBar` does not accept `bookId`/`initialPosition`, and nothing issues a PUT.

- [ ] **Step 3: Implement**

In `components/player/PlayerBar.tsx`, extend the props and add the persistence effect:

```tsx
export function PlayerBar({
  entries,
  providerId,
  initialVoiceId,
  bookId,
  initialPosition,
}: {
  entries: ManifestEntry[]
  providerId: string
  initialVoiceId: string
  bookId: string
  initialPosition: { chunkIndex: number; offsetMs: number }
}) {
  // ...existing body...
```

Seed the store once on mount, before the first render commits a position:

```tsx
  const didSeed = useRef(false)
  if (!didSeed.current) {
    didSeed.current = true
    usePlayerStore.setState({
      chunkIndex: initialPosition.chunkIndex,
      offsetMs: initialPosition.offsetMs,
    })
  }
```

And persist, throttled:

```tsx
  const offsetMs = usePlayerStore((s) => s.offsetMs)
  const lastSaved = useRef(0)

  useEffect(() => {
    const SAVE_EVERY_MS = 5_000
    const now = Date.now()
    if (now - lastSaved.current < SAVE_EVERY_MS) return
    lastSaved.current = now
    void fetch(`/api/books/${bookId}/position`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chunkIndex, offsetMs }),
      // A save that loses a race with navigation is not worth reporting.
    }).catch(() => {})
  }, [bookId, chunkIndex, offsetMs])

  // timeupdate fires ~4x a second; without this the last few seconds before
  // the tab closes would always be lost, which is exactly the moment a
  // listener cares about.
  useEffect(() => {
    const flush = () => {
      const s = usePlayerStore.getState()
      navigator.sendBeacon?.(
        `/api/books/${bookId}/position`,
        new Blob([JSON.stringify({ chunkIndex: s.chunkIndex, offsetMs: s.offsetMs })], {
          type: 'application/json',
        }),
      )
    }
    document.addEventListener('visibilitychange', flush)
    return () => document.removeEventListener('visibilitychange', flush)
  }, [bookId])
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run components/player/__tests__/PlayerBar.test.tsx`
Expected: PASS

- [ ] **Step 5: Verify and commit**

```bash
npm run verify
git add components/player/PlayerBar.tsx components/player/__tests__/PlayerBar.test.tsx
git commit -m "feat: save and restore listening position"
```

---

### Task 13: Mount the player and highlight the spoken sentence

**Files:**
- Modify: `app/books/[id]/page.tsx`
- Modify: `components/reader/ReaderPane.tsx`
- Test: `components/reader/__tests__/ReaderPane.test.tsx` (extend)

**Interfaces:**
- Consumes: `bookManifest` (Task 2), `getPosition` (Task 11), `PlayerBar` (Tasks 10, 12), `activeSentenceIndex` (Task 5), `usePlayerStore` (Task 6).
- Produces: the finished feature.

- [ ] **Step 1: Write the failing test**

Append to `components/reader/__tests__/ReaderPane.test.tsx`:

```tsx
import { activeSentenceIndex } from '@/lib/player/highlight'

describe('ReaderPane sentence highlighting', () => {
  const chapters = [{ id: 'ch0', index: 0, title: 'One' }]
  const chunks = [
    {
      id: 'c0', chapterId: 'ch0', index: 0,
      rawText: 'First sentence. Second sentence.',
      sentenceOffsets: [{ start: 0, end: 16 }, { start: 16, end: 32 }],
    },
  ]

  it('marks only the active sentence as current', () => {
    render(
      <ReaderPane
        chapters={chapters} chunks={chunks}
        activeChunkIndex={0} activeSentence={1}
      />,
    )
    const marks = screen.getAllByTestId('sentence')
    expect(marks[0]).not.toHaveAttribute('data-active', 'true')
    expect(marks[1]).toHaveAttribute('data-active', 'true')
  })

  it('marks nothing when the chunk is not the active one', () => {
    render(
      <ReaderPane
        chapters={chapters} chunks={chunks}
        activeChunkIndex={5} activeSentence={1}
      />,
    )
    expect(screen.queryByTestId('sentence')).not.toHaveAttribute('data-active', 'true')
  })

  it('splits a chunk on its stored sentence offsets, losing no text', () => {
    render(
      <ReaderPane chapters={chapters} chunks={chunks} activeChunkIndex={0} activeSentence={0} />,
    )
    const joined = screen.getAllByTestId('sentence').map((n) => n.textContent).join('')
    expect(joined).toBe('First sentence. Second sentence.')
  })
})
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run components/reader/__tests__/ReaderPane.test.tsx`
Expected: FAIL — `ReaderPane` takes no `activeSentence` prop and renders no `sentence` test ids.

- [ ] **Step 3: Implement**

In `components/reader/ReaderPane.tsx`, add `sentenceOffsets` to `ReaderChunk`, accept `activeSentence`, and split each chunk's text on its offsets:

```tsx
export type ReaderChunk = {
  id: string
  chapterId: string
  index: number
  rawText: string
  normalizedText?: string | null
  sentenceOffsets?: { start: number; end: number }[]
}
```

Render each paragraph as a list of `<span data-testid="sentence" data-active={...}>` slices cut from the chunk's text using its offsets. When a chunk has no offsets, render the whole text as one sentence so nothing is lost.

In `app/books/[id]/page.tsx`, load the manifest and position alongside the existing data and mount the bar:

```tsx
const [manifest, position] = await Promise.all([
  bookManifest(userId, id, providerId, defaultVoiceForProvider(providerId)),
  getPosition(userId, id),
])
```

Render `<PlayerBar entries={manifest} providerId={providerId} initialVoiceId={defaultVoiceForProvider(providerId)} bookId={id} initialPosition={position} />` below the reader grid, and pass `sentenceOffsets` through to `ReaderPane`.

Wire the highlight in a small client component that reads `usePlayerStore` and the hook's `elapsedMs`, computes `activeSentenceIndex(slot.sentenceOffsets, elapsedMs, slot.durationMs)`, and passes it to `ReaderPane`.

> **Implementer note:** this step is deliberately less prescriptive than the others because it depends on how Tasks 10 and 12 settled the "store vs. live element" question flagged in Task 10. Resolve that first, then wire this. Keep `app/books/[id]/page.tsx` a server component — only the highlight wrapper and the player are client components. Re-run `npx vitest run app/__tests__/auth-coverage.test.ts` to confirm the page still carries `requireUserIdOrRedirect(`.

- [ ] **Step 4: Run the tests**

Run: `npm test`
Expected: PASS — full suite

- [ ] **Step 5: Verify and commit**

```bash
npm run verify
git add app/books/[id]/page.tsx components/reader/ReaderPane.tsx components/reader/__tests__/ReaderPane.test.tsx
git commit -m "feat: play a book while the reader follows along"
```

---

## Manual verification

Automated tests cannot cover real audio. After Task 13, check by hand in Chrome:

1. Open a book with generated segments. The player bar appears at the bottom.
2. Press Play — audio starts within a second.
3. Let a chunk finish — the next one follows with only a short pause, no silence gap of several seconds.
4. Set speed to 1.5× — faster, and the voice is **not** higher pitched. A chipmunk voice means `preservesPitch` was lost.
5. Drag the scrubber into an ungenerated (shaded) region — playback jumps to the next chunk that has audio instead of stalling.
6. Reload the page — playback resumes near where it stopped.
7. Confirm the contents list scrolls on its own without moving the page.

## Known gaps, deliberately out of scope

- **Reader and player timelines diverge after a voice change.** `ReaderWithHighlight`
  builds its timeline from the server-rendered `entries` prop (the manifest for
  the voice the page loaded with) and never sees a voice switch. `PlayerBar`,
  on the other hand, refetches the manifest for the newly-chosen voice into
  `liveEntries` and rebuilds its own timeline from that (see the comment on
  `liveEntries` in `components/player/PlayerBar.tsx`). Symptom: pick a
  different voice mid-book, and from then on the reader keeps apportioning
  `activeSentenceIndex` against the *old* voice's chunk durations while the
  audio actually playing is the new voice's — the highlighted sentence drifts
  out of sync with what's being spoken, worse the longer the two voices'
  per-chunk durations differ. Found during the final whole-phase review
  (finding 4); deliberately not fixed alongside findings 1-3 because the real
  fix is a structural one — lifting manifest/timeline ownership out of both
  `PlayerBar` and `ReaderWithHighlight` into a single shared owner (e.g. a
  parent client component, or a small context/store slice) that both read
  from, so there is exactly one timeline per page and a voice change updates
  it in one place. That's a task-sized change with its own review, not a
  fix-wave patch riding on top of three unrelated bugs.
- **Safari.** Kokoro's WebGPU path hangs in Safari 26 (`generate()` never resolves). Generation must be done in Chrome. The player itself uses plain HTML5 audio and should work in Safari; verify, but do not fix generation here.
- **Priority synthesis on seek.** Spec section 9 says seeking into an ungenerated region should promote those chunks to the front of the synthesis queue. This plan steps over them instead. Requires the job-queue work that is not built yet.
- **Chapter-level active state.** `ChapterNav` accepts `activeId` but nothing computes it from playback position.

### Deliberate deviations from spec section 9

Both are recorded here so a reviewer does not read them as oversights.

- **Prefetch is N+1, not N+1 and N+2.** The spec asks for two chunks ahead, but
  the double-buffer it also mandates has exactly two elements — one playing,
  one preloading. A third buffer would be needed for N+2. At ~26s per chunk
  over a 64kbps stream, one chunk of lead time is roughly 26 seconds of
  headroom, which is ample; revisit only if real transitions stutter.
- **No decoded-buffer LRU cache.** That requirement belongs to the Web Audio
  design the spec rejected in the same section — HTML5 media elements decode
  internally and are not handed decoded buffers. The equivalent is HTTP
  caching, which `GET /api/audio/[key]` already provides via
  `cache-control: private, max-age=31536000, immutable`. Renditions are
  content-addressed by storage key, so a cached response can never be stale.
