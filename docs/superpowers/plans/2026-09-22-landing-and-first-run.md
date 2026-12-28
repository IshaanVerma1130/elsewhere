# Landing page and first run — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give a stranger arriving at the domain a real landing page instead
of an auth wall, and give a signed-in stranger with an empty shelf somewhere
to go.

**Architecture:** `app/page.tsx` stops being a bare redirect and branches on
the session: signed in still goes to `/library`, signed out gets a marketing
page assembled from small server components under `components/landing/`. The
live sample is one section of that page, rendering the real `SampleReader`
rather than a cut-down demo — with the transport held back until the visitor
first presses play, so a floating bar never appears over a page nobody has
touched. Separately, the empty shelf gains a route to `/try` and the word
"segments" leaves every user-facing string.

**Tech Stack:** Next.js App Router (server components by default), React 19,
Tailwind v4 (`@theme inline` in `app/globals.css`), Zustand (`stores/playerStore.ts`),
Vitest + Testing Library, Auth.js via `lib/auth.ts`.

**Spec:** `docs/superpowers/specs/2026-09-22-uiux-pass-design.md` — phase 1
only (§4). Phase 2 (§5) gets its own plan.

## Global Constraints

Every task's requirements implicitly include all of these.

- **No invented evidence.** `PRODUCT.md` records that no marketing copy,
  testimonials, screenshots, press or customer evidence of any kind exists.
  No testimonials, no logos, no user counts, no figure not measured from
  this codebase.
- **No uptime promise.** `docs/pre-launch-checklist.md` §13: the Raspberry
  Pi's uptime is not something to promise strangers.
- **Never the word "forever" attached to "free".** A paywall is intended
  later. "Free" is true today; "free forever" is a promise that would have
  to be broken.
- **Nothing brags about the model.** The model is plumbing; the subject is
  the book.
- **Colour is never the only carrier of state.** Any status prints its word.
- **"segments" is forbidden in user-facing strings.** The word is
  **passage**. Code, comments, tests, the schema and log event names keep
  saying chunk — this is a user-facing string change only.
- **Competitors are not named.** State what this does, not what they do.
- **Accessible by construction:** visible focus, real controls, an
  accessible name on every icon, both grounds legible.
- **Every feature reachable at 375px**, even where generating is not.
- `npm run build:verify`, never bare `npm run build`, and never while a dev
  server is up. It sets `NEXT_DIST_DIR=.next-verify` so it cannot collide.
- **Check exit codes directly. Never pipe a command whose status matters** —
  `npm run typecheck | tail -5` reports `tail`'s success.
- **`gh` is not on PATH.** Call it as `/opt/homebrew/bin/gh`.
- **Never commit to `main`.** Branch, push, PR, merge with `--merge`. Never
  pass `--delete-branch`.
- **Tests:** one per decision the code makes. Before keeping a test, mutate
  the code and confirm it fails. If it passes, delete it.

---

## File Structure

**Branch 1 — `feat/landing-page`**

| File | Responsibility |
|---|---|
| `app/page.tsx` (modify) | Branch on the session; compose the landing page |
| `components/landing/LandingNav.tsx` (create) | The signed-out header. Not `TopBand` — that hard-codes a "Library" link that sends a stranger to sign-in |
| `components/landing/LandingHero.tsx` (create) | Headline, subhead, two actions, and the static halo specimen |
| `components/landing/LandingPitch.tsx` (create) | Three pillars and the feature list |
| `components/landing/LandingAnswers.tsx` (create) | The desktop/phone honesty block, price, FAQ |
| `components/landing/LandingDemo.tsx` (create) | Client. The "See it work" section: heading, Play button, `SampleReader` |
| `components/sample/SampleReader.tsx` (modify) | New optional `deferTransport` prop |
| `components/player/PlayerBar.tsx` (modify) | New optional `revealed` prop |
| `app/__tests__/auth-coverage.test.ts` (modify) | `app/page.tsx` is already allowlisted — its *reason* is now wrong |
| `app/__tests__/landing-page.test.tsx` (create) | The routing decision |
| `components/sample/__tests__/SampleReader.test.tsx` (create) | The deferred transport decision |

`LegalFooter` is **not** added — `app/layout.tsx` already renders it on
every page.

**Branch 2 — `feat/first-run-shelf`**

| File | Responsibility |
|---|---|
| `app/library/page.tsx` (modify) | Empty state: route to `/try`, and the word |
| `components/library/BookCard.tsx` (modify) | Footer: chapters for an unstarted book, not a chunk count |
| `lib/pipeline/ingest.ts` (modify) | `listBooks` returns a chapter count |
| `app/books/[id]/page.tsx` (modify) | Running-head eyebrow |
| `components/synthesis/SynthesisPanel.tsx` (modify) | Error strings |
| `components/player/PlayerBar.tsx` (modify) | The "no audio yet" string |
| `components/library/__tests__/BookCard.test.tsx` (create) | The footer decision |
| `app/__tests__/no-segments-in-copy.test.ts` (create) | The word, as a standing invariant |

---

# Branch 1 — `feat/landing-page`

- [ ] **Setup: branch off the latest main**

```bash
git fetch origin main
git checkout -b feat/landing-page origin/main
```

---

### Task 1: `/` routes by session

**Files:**
- Modify: `app/page.tsx`
- Modify: `app/__tests__/auth-coverage.test.ts:17`
- Test: `app/__tests__/landing-page.test.tsx`

**Interfaces:**
- Consumes: `auth()` from `@/lib/auth` (already exported alongside
  `handlers`, `signIn`, `signOut`); `loadSample(): Promise<SampleBundle | null>`
  from `@/lib/sample`.
- Produces: `app/page.tsx` default export `Home(): Promise<JSX.Element>`,
  which either throws Next's redirect or returns the landing tree. Tasks 2–4
  add the sections it composes.

- [ ] **Step 1: Write the failing test**

Create `app/__tests__/landing-page.test.tsx`:

```tsx
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import type { ReactElement } from 'react'

const auth = vi.fn()
const redirect = vi.fn()

vi.mock('@/lib/auth', () => ({ auth: () => auth() }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => redirect(url) }))
// The bundle is read off disk by the real loader. Not what this file is about.
vi.mock('@/lib/sample', () => ({ loadSample: async () => null }))
// Reads matchMedia on mount, which jsdom does not provide and
// vitest.setup.ts does not stub (it stubs ResizeObserver only). Not what
// this file is about.
vi.mock('@/components/chrome/ThemeToggle', () => ({ ThemeToggle: () => null }))
// Mounts the real reader and the real transport, which own audio elements
// and an IntersectionObserver. Task 4 tests that component directly.
vi.mock('@/components/landing/LandingDemo', () => ({
  LandingDemo: () => <div data-testid="demo" />,
}))

import Home from '../page'

beforeEach(() => {
  auth.mockReset()
  redirect.mockReset()
})

describe('the front door', () => {
  it('sends someone who already has a shelf to it', async () => {
    auth.mockResolvedValue({ user: { email: 'reader@example.com' } })
    await Home()
    expect(redirect).toHaveBeenCalledWith('/library')
  })

  it('pitches the product to a stranger rather than an auth wall', async () => {
    // `/` redirected to `/library`, which redirected to `/signin`. The first
    // thing anyone arriving at the domain saw was a sign-in card warning
    // about an allowlist.
    auth.mockResolvedValue(null)
    render((await Home()) as ReactElement)
    expect(redirect).not.toHaveBeenCalled()
    expect(screen.getByRole('link', { name: /sign in/i })).toBeDefined()
  })
})
```

- [ ] **Step 2: Run it and watch it fail**

```bash
npx vitest run app/__tests__/landing-page.test.tsx
```

Expected: FAIL. `Home()` currently calls `redirect('/library')`
unconditionally, so the second test finds no sign-in link.

- [ ] **Step 3: Rewrite `app/page.tsx`**

Replace the whole file:

```tsx
import { redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import { loadSample } from '@/lib/sample'
import { LandingNav } from '@/components/landing/LandingNav'
import { LandingHero } from '@/components/landing/LandingHero'
import { LandingDemo } from '@/components/landing/LandingDemo'
import { LandingPitch } from '@/components/landing/LandingPitch'
import { LandingAnswers } from '@/components/landing/LandingAnswers'

// Reads the session, so it cannot be prerendered.
export const dynamic = 'force-dynamic'

/**
 * The front door.
 *
 * This was a bare redirect to /library, which redirects a signed-out
 * visitor to /signin - so the first thing anyone arriving at the domain
 * met was an auth wall warning them about an allowlist. Someone who
 * already has a shelf still goes straight to it; nothing about the
 * owner's daily path changes.
 *
 * LegalFooter is not rendered here: app/layout.tsx already carries it on
 * every page, and Google's OAuth policy requires the privacy policy to be
 * reachable from the home page without signing in.
 */
export default async function Home() {
  if ((await auth())?.user) redirect('/library')

  const sample = await loadSample()

  return (
    <>
      <LandingNav />
      <main>
        <LandingHero hasSample={sample !== null} />
        {sample ? <LandingDemo sample={sample} /> : null}
        <LandingPitch />
        <LandingAnswers />
      </main>
    </>
  )
}
```

- [ ] **Step 4: Create the four section components as minimal stubs**

They are filled in by tasks 2–4. Stubs now so the module resolves and the
routing test can pass on its own.

`components/landing/LandingNav.tsx`:

```tsx
import Link from 'next/link'
import { ThemeToggle } from '@/components/chrome/ThemeToggle'

/**
 * Not TopBand. That component hard-codes a "Library" link as its first
 * element, which for a signed-out stranger is a link to the sign-in wall
 * this page exists to replace - and it renders a settings link and a sign
 * out control from the session, neither of which belongs here.
 *
 * The theme toggle does belong: both reading grounds are designed rather
 * than inverted, and someone deciding whether this is a place they want to
 * read for hours should be able to see the one they read in.
 */
export function LandingNav() {
  return (
    <header className="border-b border-rule">
      <nav className="mx-auto flex max-w-5xl items-center gap-4 px-5 py-3 sm:px-8">
        <Link
          href="/"
          className="font-band text-sm font-semibold tracking-[-0.01em] text-ink"
        >
          Audiobook
        </Link>
        <div className="flex-1" />
        <a
          href="#hear-it"
          className="font-band text-sm text-ink-soft transition-colors hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
        >
          Hear it
        </a>
        <Link
          href="/signin"
          className="font-band text-sm text-ink-soft transition-colors hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
        >
          Sign in
        </Link>
        <ThemeToggle />
      </nav>
    </header>
  )
}
```

The "Hear it" anchor targets the demo section's `id="hear-it"`, added in
Task 4. Until then it scrolls nowhere, which is harmless.

`components/landing/LandingHero.tsx`:

```tsx
export function LandingHero({ hasSample }: { hasSample: boolean }) {
  return <section data-has-sample={hasSample} />
}
```

`components/landing/LandingPitch.tsx`:

```tsx
export function LandingPitch() {
  return <section />
}
```

`components/landing/LandingAnswers.tsx`:

```tsx
export function LandingAnswers() {
  return <section />
}
```

`components/landing/LandingDemo.tsx`:

```tsx
'use client'

import type { SampleBundle } from '@/lib/sample'

export function LandingDemo({ sample }: { sample: SampleBundle }) {
  return <section data-title={sample.title} />
}
```

- [ ] **Step 5: Run the test again**

```bash
npx vitest run app/__tests__/landing-page.test.tsx
```

Expected: PASS, both tests.

- [ ] **Step 6: Fix the stale allowlist reason**

`app/page.tsx` is **already** in the `ALLOWLIST` in
`app/__tests__/auth-coverage.test.ts`, but its reason now describes
behaviour that no longer exists. Replace this line:

```ts
  'app/page.tsx', // only redirects to the gated /library
```

with:

```ts
  // Public on purpose: the landing page. It reads the session only to send
  // someone who already has a shelf to it, and renders one static bundle
  // from public/ for everyone else. No account data reaches it.
  'app/page.tsx',
```

- [ ] **Step 7: Run the guard and the typecheck**

```bash
npx vitest run app/__tests__/auth-coverage.test.ts
```

Expected: PASS.

```bash
npm run typecheck
```

Expected: exit 0. Read the exit code, do not pipe this.

- [ ] **Step 8: Commit**

```bash
git add app/page.tsx app/__tests__/landing-page.test.tsx app/__tests__/auth-coverage.test.ts components/landing/
git commit -m "feat: branch the front door on the session

/ was a bare redirect to /library, which redirects a signed-out visitor
to /signin, so the first thing anyone arriving at the domain met was an
auth wall warning them about an allowlist. Someone who already has a
shelf still goes straight to it.

The auth-coverage allowlist already carried app/page.tsx, with a reason
describing the redirect it no longer does.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 2: The hero

**Files:**
- Modify: `components/landing/LandingHero.tsx`

**Interfaces:**
- Consumes: `hasSample: boolean` from Task 1, which decides whether the
  "Hear it" action has anything to anchor to.
- Produces: nothing other tasks depend on.

The supporting visual is not a screenshot. It is three real paragraphs with
the reader's own halo applied statically — the middle one at full ink with
the stroke, its neighbours at `text-ink-dim`. That is exactly what
`ReaderPane.tsx:636` does (`inHalo(...) ? 'text-ink-dim' : 'text-ink'`) and
what `ReaderPane.tsx:175` does for the spoken sentence
(`text-ink [-webkit-text-stroke:0.3px_currentColor]`). No image asset to keep
current, no JavaScript, and it shows the product's one irreducible idea
above the fold.

The text is the opening of *The Real Princess*, verbatim from
`public/sample/sample.json` — Hans Christian Andersen, version by Alice
Corbin Henderson, Project Gutenberg #25545, public domain.

- [ ] **Step 1: Write the hero**

Replace `components/landing/LandingHero.tsx`:

```tsx
import Link from 'next/link'

/**
 * The specimen is the product's own halo, drawn statically.
 *
 * A screenshot would be an image to keep current and a lie the moment the
 * reader changes; a video cannot be read. This is the real thing in the
 * real face: one line at full ink with the stroke ReaderPane gives the
 * spoken sentence, its neighbours dimmed exactly as the halo dims them.
 * Both values are legal body colours, so it stays readable - which is the
 * whole argument for reading along rather than watching a teleprompter.
 *
 * Text: The Real Princess, Hans Christian Andersen, version by Alice
 * Corbin Henderson, Project Gutenberg #25545. Public domain, and already
 * in this repo as the sample.
 */
export function LandingHero({ hasSample }: { hasSample: boolean }) {
  return (
    <section className="mx-auto max-w-5xl px-5 pb-16 pt-14 sm:px-8 sm:pb-24 sm:pt-20">
      <h1 className="max-w-[18ch] text-balance font-band text-4xl font-semibold leading-[1.1] tracking-[-0.02em] text-ink sm:text-5xl">
        Read along with the books you already own.
      </h1>

      <p className="mt-6 max-w-[54ch] text-[19px] leading-[1.6] text-ink-soft">
        Bring an EPUB. It is narrated in your own browser, and every sentence
        lights up as it is spoken. No subscription, no cost per book, and the
        text is never sent anywhere to be read aloud.
      </p>

      <div className="mt-8 flex flex-wrap items-center gap-3">
        <Link
          href="/signin"
          className="rounded-sm bg-ink px-5 py-2.5 font-band text-sm font-semibold text-ground transition-opacity hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
        >
          Start with your own book
        </Link>
        {hasSample ? (
          <a
            href="#hear-it"
            className="rounded-sm border border-rule-strong px-5 py-2.5 font-band text-sm font-semibold text-ink transition-colors hover:border-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
          >
            Hear it first
          </a>
        ) : null}
      </div>

      {/*
        aria-hidden and not read aloud: this is a picture of the product made
        of type, and a screen reader meeting three paragraphs of a fairy tale
        in the hero would be told a story it did not ask for. The claim it
        illustrates is in the paragraph above, in words.
      */}
      <div
        aria-hidden
        className="mt-14 border-t border-rule pt-10 sm:mt-20"
      >
        <p className="max-w-[68ch] whitespace-pre-line break-words py-1 text-[1.1875rem] leading-[1.75] text-ink-dim">
          There was once a Prince who wanted to marry a Princess. But it was
          only a real Princess that he wanted to marry.
        </p>
        <p className="max-w-[68ch] whitespace-pre-line break-words py-1 text-[1.1875rem] leading-[1.75] text-ink [-webkit-text-stroke:0.3px_currentColor]">
          He traveled all over the world to find a real one.
        </p>
        <p className="max-w-[68ch] whitespace-pre-line break-words py-1 text-[1.1875rem] leading-[1.75] text-ink-dim">
          But, although there were plenty of princesses, whether they were
          real ones he could never quite make out.
        </p>
      </div>
    </section>
  )
}
```

- [ ] **Step 2: Confirm the exact wording against the sample**

The third paragraph above is trimmed from the real chunk. Print the source
and confirm the sentences appear verbatim:

```bash
python3 -c "import json; d=json.load(open('public/sample/sample.json')); print(d['chunks'][1]['rawText'][:400])"
```

Expected: the printed text contains each sentence used above, word for word.
If it does not, correct the component to match the file — the file is the
source, not this plan.

- [ ] **Step 3: Typecheck**

```bash
npm run typecheck
```

Expected: exit 0.

- [ ] **Step 4: Commit**

```bash
git add components/landing/LandingHero.tsx
git commit -m "feat: a hero that shows the halo instead of describing it

The one thing this product does that cannot be said in a sentence is
text and audio moving together. A screenshot is an asset to keep current
and a video cannot be read, so the specimen is the real halo in the real
face: one line at full ink with the stroke ReaderPane gives the spoken
sentence, its neighbours dimmed exactly as the halo dims them.

Text is the opening of The Real Princess, verbatim from the sample
bundle already in public/.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 3: The pitch and the answers

**Files:**
- Modify: `components/landing/LandingPitch.tsx`
- Modify: `components/landing/LandingAnswers.tsx`

**Interfaces:**
- Consumes: nothing.
- Produces: nothing other tasks depend on.

Every claim below is one the code makes true. Nothing here may be softened
into a number, a testimonial or an uptime promise. See Global Constraints.

- [ ] **Step 1: Write the pitch**

Replace `components/landing/LandingPitch.tsx`:

```tsx
const PILLARS = [
  {
    title: 'The book as it was set',
    body: 'Figures stay where the author put them. Headings are recovered from the book’s own styles rather than guessed at. Chapter marks are real chapter marks.',
  },
  {
    title: 'It runs on your hardware',
    body: 'The narration is made in your browser. Your book is not uploaded to a speech service, and no one bills you by the minute or by the book.',
  },
  {
    title: 'It leaves with you',
    body: 'Export any finished book as a single MP3 with chapter markers, and play it anywhere. Your highlights and notes come out too.',
  },
] as const

const FEATURES = [
  ['Read along, in step', 'The highlight follows the narration sentence by sentence, timed from the real audio rather than an estimate, so it does not drift over a nine-hour book.'],
  ['Keeps your place', 'Position survives a reload, a voice change, a failed passage and a closed tab. Come back tomorrow and carry on.'],
  ['Mark and annotate', 'Five highlight colours, underline, and notes. A passage spanning two paragraphs marks as one passage.'],
  ['Speed without the chipmunk', 'Change pace from 0.75× to 2×. Pitch is corrected, so a voice at 1.5× is the same voice.'],
  ['Sleep timer', 'Set it and it stops. It does not quietly keep playing into the night.'],
  ['28 voices', 'British and American, male and female. One voice per book, switchable.'],
  ['Paper or ink', 'Two reading grounds, each designed rather than inverted, and both legible for hours.'],
  ['Yours to export', 'One MP3, chapter markers intact, in a real player.'],
] as const

export function LandingPitch() {
  return (
    <>
      <section className="border-t border-rule">
        <div className="mx-auto grid max-w-5xl gap-10 px-5 py-16 sm:grid-cols-3 sm:px-8 sm:py-20">
          {PILLARS.map((p) => (
            <div key={p.title}>
              <h2 className="font-band text-lg font-semibold leading-snug text-ink">{p.title}</h2>
              <p className="mt-3 text-[17px] leading-relaxed text-ink-soft">{p.body}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="border-t border-rule">
        <div className="mx-auto max-w-5xl px-5 py-16 sm:px-8 sm:py-20">
          <h2 className="font-band text-sm font-semibold uppercase tracking-[0.16em] text-ink-faint">
            What you get
          </h2>
          <dl className="mt-8 grid gap-x-10 gap-y-8 sm:grid-cols-2">
            {FEATURES.map(([term, description]) => (
              <div key={term}>
                <dt className="font-band text-[15px] font-semibold text-ink">{term}</dt>
                <dd className="mt-1.5 text-[17px] leading-relaxed text-ink-soft">{description}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>
    </>
  )
}
```

- [ ] **Step 2: Write the answers**

Replace `components/landing/LandingAnswers.tsx`:

```tsx
import Link from 'next/link'

const FAQ = [
  {
    q: 'What is an EPUB?',
    a: 'The standard ebook format. Most shops that are not Amazon sell them, and Project Gutenberg gives away tens of thousands of out-of-copyright books as EPUBs.',
  },
  {
    q: 'Will my Kindle books work?',
    a: 'No. Books bought from Amazon carry DRM, and this cannot open them. Bring a DRM-free EPUB you own.',
  },
  {
    q: 'Where do my books go?',
    a: 'The text of a book is stored on the server so your library and your place in it follow you between devices. The audio is made in your browser and stays there — which is why exporting a finished book is worth doing.',
  },
  {
    q: 'Which browsers work?',
    a: 'Making narration needs WebGPU, which today means a recent Chrome or Edge on a computer. Reading, listening, marking and resuming work in any modern browser, including on a phone.',
  },
] as const

export function LandingAnswers() {
  return (
    <>
      {/*
        Said plainly and early rather than discovered after a 326MB
        download. docs/going-public.md 1.1: on-device generation is a
        desktop feature, and a mobile audience sent at it would meet a
        product whose headline feature does not work where they are.
      */}
      <section className="border-t border-rule bg-ground-sunk">
        <div className="mx-auto max-w-5xl px-5 py-16 sm:px-8 sm:py-20">
          <h2 className="max-w-[24ch] font-band text-2xl font-semibold leading-tight text-ink">
            A desktop makes the narration. Everything else works anywhere.
          </h2>
          <div className="mt-6 grid max-w-[80ch] gap-6 text-[17px] leading-relaxed text-ink-soft sm:grid-cols-2">
            <p>
              Narrating a novel is real work for your graphics card, and the
              first book on a device downloads a 326 MB speech model. Do that
              on a computer, once. Your phone will not be asked to.
            </p>
            <p>
              After that, read and listen wherever you like — mark a passage,
              change the voice, pick up where you stopped. The finished audio
              lives in the browser that made it, so export a book you want to
              keep.
            </p>
          </div>
        </div>
      </section>

      <section className="border-t border-rule">
        <div className="mx-auto max-w-5xl px-5 py-16 sm:px-8 sm:py-20">
          <h2 className="font-band text-2xl font-semibold leading-tight text-ink">
            Free, and nothing per book.
          </h2>
          <p className="mt-4 max-w-[54ch] text-[17px] leading-relaxed text-ink-soft">
            There is no subscription and no per-minute charge, because the
            narration is made on your machine rather than bought from a speech
            service. Bring as many books as you own.
          </p>
          <Link
            href="/signin"
            className="mt-7 inline-block rounded-sm bg-ink px-5 py-2.5 font-band text-sm font-semibold text-ground transition-opacity hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
          >
            Start with your own book
          </Link>
        </div>
      </section>

      <section className="border-t border-rule">
        <div className="mx-auto max-w-5xl px-5 py-16 sm:px-8 sm:py-20">
          <h2 className="font-band text-sm font-semibold uppercase tracking-[0.16em] text-ink-faint">
            Questions
          </h2>
          <dl className="mt-8 grid gap-x-10 gap-y-8 sm:grid-cols-2">
            {FAQ.map((item) => (
              <div key={item.q}>
                <dt className="font-band text-[15px] font-semibold text-ink">{item.q}</dt>
                <dd className="mt-1.5 max-w-[54ch] text-[17px] leading-relaxed text-ink-soft">
                  {item.a}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      </section>
    </>
  )
}
```

- [ ] **Step 3: Typecheck**

```bash
npm run typecheck
```

Expected: exit 0.

- [ ] **Step 4: Commit**

```bash
git add components/landing/LandingPitch.tsx components/landing/LandingAnswers.tsx
git commit -m "feat: the landing page's claims, pitch and answers

Every line is a claim the code makes true. No testimonials, no counts,
no uptime promise the Pi cannot keep, and no competitor named - their
figures go stale and this project cannot verify them, while saying what
this does lands the same point and cannot be wrong.

The desktop/phone split is stated in its own section rather than left to
be discovered after a 326MB download, per going-public.md 1.1.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 4: The demo section, with the transport held back

**Files:**
- Modify: `components/player/PlayerBar.tsx`
- Modify: `components/sample/SampleReader.tsx`
- Modify: `components/landing/LandingDemo.tsx`
- Test: `components/sample/__tests__/SampleReader.test.tsx`

**Interfaces:**
- Consumes: `SampleBundle` from `@/lib/sample`; `usePlayerStore` from
  `@/stores/playerStore` (it exports `play: () => void` and
  `isPlaying: boolean`).
- Produces:
  - `PlayerBar` gains `revealed?: boolean` (default `true`). When `false`
    the component renders `null`.
  - `SampleReader` gains `deferTransport?: boolean` (default `false`).

**Why `null` and not a hidden element.** `useAudiobookPlayer` is called
inside `PlayerBar` (line 139) and creates its two `<audio>` elements with
`new Audio()` in an effect, not as JSX — the comment at
`hooks/useAudiobookPlayer.ts:93` says why. So returning `null` after the
hooks have run keeps the whole audio engine alive while putting nothing in
the DOM: no focus trap, no `aria-hidden` on focusable controls, and
`usePublishedBarHeight` takes its documented `ref.current === null` branch
and publishes `0px`. A hidden-but-present bar would need all three handled
by hand.

- [ ] **Step 1: Write the failing test**

Create `components/sample/__tests__/SampleReader.test.tsx`:

```tsx
import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen, act } from '@testing-library/react'
import { SampleReader } from '../SampleReader'
import { usePlayerStore } from '@/stores/playerStore'
import type { SampleBundle } from '@/lib/sample'

// Shapes taken from lib/player/manifest.ts (ManifestEntry) and
// components/reader/ReaderPane.tsx (ReaderChapter, ReaderChunk), and the
// field values from a real row in public/sample/sample.json. No cast: a
// fixture that has to be cast into its own type is a fixture that has
// drifted from it.
const sample: SampleBundle = {
  title: 'Two Fairy Tales',
  author: 'Hans Christian Andersen',
  attribution: 'Public domain.',
  chapters: [{ id: 'c0', index: 0, title: 'The Real Princess', depth: 0 }],
  chunks: [{ id: 'c0-0', chapterId: 'c0', index: 0, rawText: 'There was once a Prince.' }],
  entries: [
    {
      chunkId: 'c0-0',
      chunkIndex: 0,
      chapterId: 'c0',
      storageKey: '/sample/audio/0.mp3',
      renditionId: 's0',
      durationMs: 1104,
      textLength: 24,
      sentenceOffsets: [{ start: 0, end: 24 }],
      status: 'ready',
    },
  ],
  blocks: {},
}

beforeEach(() => {
  usePlayerStore.setState({ isPlaying: false, chunkIndex: 0, offsetMs: 0 })
})

describe('the sample reader on the landing page', () => {
  it('shows no transport until something has played', () => {
    // A bar fixed to the bottom of the viewport, floating over a marketing
    // page nobody has interacted with, reads as chrome rather than as the
    // product.
    render(<SampleReader sample={sample} deferTransport />)
    expect(screen.queryByRole('region', { name: 'Player' })).toBeNull()
  })

  it('brings the transport up once playback starts, and keeps it', () => {
    render(<SampleReader sample={sample} deferTransport />)
    act(() => usePlayerStore.getState().play())
    expect(screen.getByRole('region', { name: 'Player' })).toBeDefined()

    // Pausing must not take it away again: a control that vanishes when you
    // use it cannot be used twice.
    act(() => usePlayerStore.getState().pause())
    expect(screen.getByRole('region', { name: 'Player' })).toBeDefined()
  })

  it('shows it immediately everywhere else', () => {
    // /try and every book page mount the transport unconditionally.
    render(<SampleReader sample={sample} />)
    expect(screen.getByRole('region', { name: 'Player' })).toBeDefined()
  })
})
```

- [ ] **Step 2: Run it and watch it fail**

```bash
npx vitest run components/sample/__tests__/SampleReader.test.tsx
```

Expected: FAIL on the first test — `SampleReader` takes no `deferTransport`
prop, so the transport renders immediately.

If instead it fails because the fixture does not satisfy `SampleBundle`,
widen the fixture to match `lib/sample.ts` — do not add a cast.

jsdom does not implement `HTMLMediaElement.play()`, so starting playback
logs a "not implemented" notice. That is expected and does not fail the
test: these assertions are about what renders, not about audio.

- [ ] **Step 3: Add `revealed` to `PlayerBar`**

In `components/player/PlayerBar.tsx`, add the prop to the signature
alongside `ephemeral`:

```tsx
export function PlayerBar({
  entries,
  providerId,
  initialVoiceId,
  bookId,
  chapterStarts = [],
  ephemeral = false,
  revealed = true,
  initialPosition,
```

and to the props type, next to `ephemeral`:

```tsx
  /**
   * False keeps the transport out of the DOM entirely while leaving the
   * audio engine running: useAudiobookPlayer creates its two elements with
   * new Audio() in an effect, not as JSX, so nothing about playback depends
   * on this component rendering anything. Used by the landing page, where a
   * bar fixed over a page nobody has touched yet reads as chrome.
   */
  revealed?: boolean
```

Then, **after every hook call** and immediately **before** the
`if (!anyAudio)` branch, add:

```tsx
  if (!revealed) return null
```

Placement matters: above the hooks it would break the rules of hooks; below
`anyAudio` it would render the "no audio yet" bar on the landing page.

- [ ] **Step 4: Add `deferTransport` to `SampleReader`**

Replace `components/sample/SampleReader.tsx`:

```tsx
'use client'

import { useEffect, useMemo, useState } from 'react'
import type { SampleBundle } from '@/lib/sample'
import { BookEntriesProvider } from '@/components/player/BookEntries'
import { ReaderWithHighlight } from '@/components/reader/ReaderWithHighlight'
import { PlayerBar } from '@/components/player/PlayerBar'
import { usePlayerStore } from '@/stores/playerStore'

/**
 * The sample, driven by exactly the components a real book uses.
 *
 * Not a simplified demo: a demo that is not the product teaches the
 * visitor the wrong thing, and the first time they saw the real reader
 * it would be a different, worse surprise. The only difference is where
 * the audio comes from - static files under /sample rather than the
 * route that checks who is asking.
 */
export function SampleReader({
  sample,
  /**
   * Hold the transport back until the first play. On the landing page the
   * reader is one section of a longer page, and a bar fixed to the bottom
   * of the viewport before anyone has pressed anything is chrome sitting
   * over a pitch. Once they do press play it is wanted: it follows them
   * down the rest of the page with the narration running.
   */
  deferTransport = false,
}: {
  sample: SampleBundle
  deferTransport?: boolean
}) {
  const blocks = useMemo(() => new Map(Object.entries(sample.blocks)), [sample.blocks])

  const isPlaying = usePlayerStore((s) => s.isPlaying)
  // Latched, not mirrored. A transport that disappeared on pause would be a
  // control you cannot use twice.
  const [everPlayed, setEverPlayed] = useState(false)
  useEffect(() => {
    if (isPlaying) setEverPlayed(true)
  }, [isPlaying])

  return (
    <BookEntriesProvider initial={sample.entries}>
      <ReaderWithHighlight
        chapters={sample.chapters}
        chunks={sample.chunks}
        entries={sample.entries}
        blocksByChapter={blocks}
      />
      {/* bookId is the sample's own, and no position is ever saved for it:
          there is no account to save one against. */}
      <PlayerBar
        entries={sample.entries}
        providerId="sample"
        initialVoiceId="sample"
        bookId="sample"
        initialPosition={{ chunkIndex: sample.chunks[0]?.index ?? 0, offsetMs: 0 }}
        ephemeral
        revealed={!deferTransport || everPlayed}
      />
    </BookEntriesProvider>
  )
}
```

- [ ] **Step 5: Run the test**

```bash
npx vitest run components/sample/__tests__/SampleReader.test.tsx
```

Expected: PASS, all three.

- [ ] **Step 6: Confirm the test can fail**

Temporarily change `revealed={!deferTransport || everPlayed}` to
`revealed={true}` and re-run. Expected: the first test FAILS. Put it back.
A test that cannot fail is worse than no test.

- [ ] **Step 7: Run `/try`'s own guard**

`/try` mounts `SampleReader` without the new prop, so its behaviour must be
untouched.

```bash
npx vitest run lib/__tests__/sample.test.ts components/player/__tests__/PlayerBar.test.tsx
```

Expected: PASS.

- [ ] **Step 8: Write the demo section**

Replace `components/landing/LandingDemo.tsx`:

```tsx
'use client'

import type { SampleBundle } from '@/lib/sample'
import { SampleReader } from '@/components/sample/SampleReader'
import { usePlayerStore } from '@/stores/playerStore'

/**
 * The proof, as a section rather than as the page.
 *
 * The landing page's job is to make someone want this; the demo's job is
 * to settle the one claim that cannot be settled in words, which is that
 * the text and the audio move together. So it sits below the pitch it is
 * evidence for.
 *
 * The transport is held back until this button is pressed - see
 * SampleReader's deferTransport. Pressing play here also scrolls the page
 * to centre the narrated line, because useFollowScroll scrolls the window;
 * that is why this is a full section and not a small inset.
 */
export function LandingDemo({ sample }: { sample: SampleBundle }) {
  const isPlaying = usePlayerStore((s) => s.isPlaying)
  const toggle = usePlayerStore((s) => s.toggle)

  return (
    <section id="hear-it" className="scroll-mt-4 border-t border-rule bg-ground-sunk">
      <div className="mx-auto max-w-5xl px-5 py-16 sm:px-8 sm:py-20">
        <h2 className="font-band text-2xl font-semibold leading-tight text-ink">
          Hear it, then read the rest of this page.
        </h2>
        <p className="mt-3 max-w-[58ch] text-[17px] leading-relaxed text-ink-soft">
          {sample.title} — {sample.author ?? 'Unknown author'}. Already narrated,
          so there is nothing to download and nothing to sign up for.{' '}
          {sample.attribution}
        </p>

        <button
          type="button"
          onClick={toggle}
          className="mt-6 rounded-sm bg-ink px-5 py-2.5 font-band text-sm font-semibold text-ground transition-opacity hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
        >
          {isPlaying ? 'Pause' : 'Play the first tale'}
        </button>

        <div className="mt-12 rounded-[2px] border border-rule bg-ground p-5 sm:p-8">
          <SampleReader sample={sample} deferTransport />
        </div>
      </div>
    </section>
  )
}
```

- [ ] **Step 9: Give the page room for the transport**

`usePublishedBarHeight` is called **by** `PlayerBar`, so while the bar is
unmounted the `--player-bar-height` property is never set at all — not set
to zero. Every other surface mounts the bar unconditionally, which is why
this has never mattered before. The landing page must supply the fallback.

In `app/page.tsx`, give `<main>` the padding:

```tsx
      <main style={{ paddingBottom: 'var(--player-bar-height, 0px)' }}>
```

- [ ] **Step 10: Typecheck and run the landing test**

```bash
npm run typecheck
```

Expected: exit 0.

```bash
npx vitest run app/__tests__/landing-page.test.tsx
```

Expected: PASS. (`LandingDemo` is mocked there; this confirms the mock still
matches the real export name.)

- [ ] **Step 11: Commit**

```bash
git add components/player/PlayerBar.tsx components/sample/SampleReader.tsx components/sample/__tests__/SampleReader.test.tsx components/landing/LandingDemo.tsx app/page.tsx
git commit -m "feat: the live sample as a section, transport held back

The demo settles the one claim that cannot be settled in words - text and
audio moving together - so it sits below the pitch it is evidence for
rather than standing in for a landing page.

PlayerBar gains revealed, and returns null when false. useAudiobookPlayer
creates its two elements with new Audio() in an effect rather than as JSX,
so the engine survives rendering nothing: no focus trap, no aria-hidden
over live controls, and usePublishedBarHeight takes its documented null-ref
branch. The reveal latches on first play, because a control that vanished
on pause could not be used twice.

usePublishedBarHeight is called by PlayerBar itself, so with no bar the
property is never set rather than set to zero - hence the var() fallback on
main. No other surface has hit this because they all mount the bar
unconditionally.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 5: Verify branch 1 in the running app, then ship it

**Files:** none changed unless a defect is found.

- [ ] **Step 1: Build it the safe way**

`next dev` and `next build` write incompatible artifacts to the same
directory, so building while a dev server is up corrupts it. Stop any dev
server first.

```bash
npm run build:verify
```

Expected: exit 0. Do not pipe this. A failure naming
`Cannot find module './611.js'`, `_document`, or `PageNotFoundError` for
pages that plainly exist means a dev server was running — stop it and run
again. Wiping `.next` is not the fix.

- [ ] **Step 2: Run the whole suite once before the PR**

`PlayerBar` is shared by every reading surface, so this branch is not a
single-component change.

```bash
npm test
```

Expected: exit 0.

- [ ] **Step 3: Look at it, signed out**

Start the dev server and open `/` in a private window.

Check, at desktop width and at 375px, in **both** light and dark:

- No horizontal scroll at 375px; nothing clipped.
- No transport visible before pressing Play.
- Pressing Play starts audio, the transport appears, and the highlight
  follows the narration.
- Scrolling on down the page while it plays makes the narration rail
  appear. Confirm it does not sit on top of the transport.
- The rail takes you back to the narrated line when used.
- Pausing does not remove the transport.
- No "Sign out" control anywhere. This shipped broken once on `/try`.
- Tab through the page: focus is visible on every action.
- Terms, Privacy and Copyright are reachable in the footer.
- `/try` still works exactly as before, transport visible from the start.

- [ ] **Step 4: Confirm a signed-in visitor is unaffected**

Sign in and hit `/`. Expected: straight to `/library`, no flash of the
landing page.

- [ ] **Step 5: Push and open the PR**

```bash
git push -u origin feat/landing-page
```

```bash
/opt/homebrew/bin/gh pr create --base main --title "feat: a landing page at /" --body "## Problem

\`/\` redirected to \`/library\`, which redirects a signed-out visitor to \`/signin\`. The first thing anyone arriving at the domain met was an auth wall warning them about an allowlist. Nothing anywhere pointed at \`/try\`.

## Change

\`/\` now branches on the session. Signed in still goes to \`/library\`. Signed out gets a landing page: hero, the live sample as a section, three pillars, what you get, the desktop/phone split, price, FAQ.

The hero's visual is not a screenshot — it is the reader's own halo drawn statically in Literata, so there is no image asset to keep current.

\`PlayerBar\` gains \`revealed\`, returning \`null\` when false. \`useAudiobookPlayer\` creates its audio elements with \`new Audio()\` rather than as JSX, so the engine survives rendering nothing. The reveal latches on first play.

## Verification

\`npm test\`, \`npm run typecheck\` and \`npm run build:verify\` all pass. Walked \`/\` signed out at desktop and 375px in both grounds: no horizontal scroll, no transport before first play, highlight tracks the narration, the narration rail appears on scroll and does not collide with the transport, focus visible throughout, no sign-out control. Signed in, \`/\` still goes straight to \`/library\`. \`/try\` unchanged.

🤖 Generated with [Claude Code](https://claude.com/claude-code)"
```

- [ ] **Step 6: Merge once CI is green**

```bash
/opt/homebrew/bin/gh pr checks <n>
```

Then:

```bash
/opt/homebrew/bin/gh pr merge <n> --merge
```

Never `--delete-branch`. Merged branches stay on the remote.

---

# Branch 2 — `feat/first-run-shelf`

- [ ] **Setup: branch off the latest main**

```bash
git fetch origin main
git checkout -b feat/first-run-shelf origin/main
```

---

### Task 6: A way out of the empty shelf

**Files:**
- Modify: `app/library/page.tsx:47-59`

**Interfaces:**
- Consumes: nothing new.
- Produces: nothing other tasks depend on.

No test. The decision here is a link's presence in static JSX, and a test
asserting it would restate the implementation rather than protect a
behaviour. `docs/pre-launch-checklist.md` §2 already covers it by hand.

- [ ] **Step 1: Replace the empty state**

In `app/library/page.tsx`, replace the whole `) : (` branch — the block
from the comment through the closing `</div>` — with:

```tsx
          /*
            The shelf before anything is on it. It states what this is and
            what happens next, because the allowlist may widen and the next
            person here will not have built it.

            The route out matters as much as the explanation: someone who
            signed up and has no EPUB to hand is stuck otherwise, and /try
            is a book already narrated, so it costs them nothing to see
            what they are being asked to make.
          */
          <div className="mt-12 border-t border-rule pt-10">
            <h2 className="font-band text-lg font-semibold text-ink">Nothing on the shelf yet</h2>
            <p className="mt-2 max-w-[52ch] text-[17px] leading-relaxed text-ink-soft">
              Drop in an EPUB you own and it will be split into passages, narrated in
              your browser, and laid out here to read and listen to at the same time.
              Nothing is uploaded to a third party and nothing is charged per book.
            </p>
            <Link
              href="/try"
              className="mt-5 inline-block font-band text-sm font-semibold text-reading underline underline-offset-4 hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
            >
              Hear what this is like first
            </Link>
          </div>
```

- [ ] **Step 2: Add the import**

At the top of `app/library/page.tsx`:

```tsx
import Link from 'next/link'
```

- [ ] **Step 3: Typecheck**

```bash
npm run typecheck
```

Expected: exit 0.

- [ ] **Step 4: Commit**

```bash
git add app/library/page.tsx
git commit -m "feat: give the empty shelf a way out

Someone who signs up with no EPUB to hand is stuck: the shelf explained
what would happen and offered nowhere to go. /try is a book already
narrated, so seeing what they are being asked to make costs them nothing.

Closes the pre-launch checklist item under 'Sign-up and first run'.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 7: "segments" leaves the user-facing copy

**Files:**
- Modify: `app/books/[id]/page.tsx:142`
- Modify: `components/synthesis/SynthesisPanel.tsx`
- Modify: `components/player/PlayerBar.tsx` (the "no audio yet" string)
- Modify: `components/library/BookCard.tsx` (the footer string — the count
  itself changes in Task 8)
- Test: `app/__tests__/no-segments-in-copy.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: nothing other tasks depend on.

"passage" is not a new coinage: the codebase already uses it for a marked
span — see the comments in `components/reader/ReaderPane.tsx` about a
passage's margin bar joining across paragraphs. Chunks *are* the passages.

- [ ] **Step 1: Find every user-facing instance**

```bash
grep -rn "segment" app components --include=*.tsx | grep -v __tests__
```

Read each hit and decide: a string a reader sees changes; a code comment,
identifier or test does not. At the time of writing the reader-facing ones
are the running-head eyebrow in `app/books/[id]/page.tsx`, the shelf footer
in `BookCard.tsx`, the "No audio yet — generate some segments above."
string in `PlayerBar.tsx`, and the failure counts in `SynthesisPanel.tsx`.

- [ ] **Step 2: Write the standing invariant**

Create `app/__tests__/no-segments-in-copy.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

// "segment" is the schema's word and the runner's word. It is not a word
// anybody reads a book in, and it leaked into the running head, the shelf,
// the transport and the empty shelf - so a reader was told their book had
// 448 segments. The reader-facing word is "passage".
//
// This scans JSX text and string literals only. Comments, identifiers and
// tests are free to say segment, because that is what the code means.

const ROOTS = [path.resolve(__dirname, '..'), path.resolve(__dirname, '../../components')]

function tsxFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules') continue
      out.push(...tsxFiles(full))
    } else if (entry.isFile() && entry.name.endsWith('.tsx')) {
      out.push(full)
    }
  }
  return out
}

/** Strip // and block comments so a comment saying "segment" is not a hit. */
function withoutComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '')
}

describe('the word the reader sees', () => {
  it('never says segment in copy', () => {
    const offenders: string[] = []
    for (const root of ROOTS) {
      for (const file of tsxFiles(root)) {
        const body = withoutComments(fs.readFileSync(file, 'utf8'))
        if (/segment/i.test(body)) {
          offenders.push(path.relative(process.cwd(), file))
        }
      }
    }
    expect(offenders).toEqual([])
  })
})
```

- [ ] **Step 3: Run it and watch it fail**

```bash
npx vitest run app/__tests__/no-segments-in-copy.test.ts
```

Expected: FAIL, listing the files found in Step 1.

- [ ] **Step 4: Change the strings**

`app/books/[id]/page.tsx:142` — replace:

```tsx
        eyebrow={`${book.author ?? 'Unknown author'} · ${narratedChunkIds.length} segments`}
```

with:

```tsx
        eyebrow={`${book.author ?? 'Unknown author'} · ${narratedChunkIds.length} passages`}
```

`components/player/PlayerBar.tsx` — replace:

```tsx
            No audio yet — generate some segments above.
```

with:

```tsx
            No audio yet — generate some passages above.
```

`components/library/BookCard.tsx` — replace:

```tsx
              {chunkCount} segments
```

with:

```tsx
              {chunkCount} passages
```

(Task 8 replaces this line's *content*; changing the word now keeps the
invariant green between the two commits.)

`components/synthesis/SynthesisPanel.tsx` — four reader-facing strings.
The occurrences in the comments at lines 114, 115 and 143 are the code
talking about itself and stay as they are.

Line 377:

```tsx
          {shownReady} of {total} segments have audio
```

becomes:

```tsx
          {shownReady} of {total} passages have audio
```

Line 488:

```tsx
          A run was interrupted at {ready} of {total} segments.{' '}
```

becomes:

```tsx
          A run was interrupted at {ready} of {total} passages.{' '}
```

Lines 519–521:

```tsx
          Generation stopped early: {stalled} segments in a row failed, so the
```

and

```tsx
          settings, then press Generate audio to resume — finished segments are
```

become `passages` in both.

Line 530:

```tsx
          {errors.length} segment{errors.length > 1 ? 's' : ''} failed: {errors[0]}
```

becomes:

```tsx
          {errors.length} passage{errors.length > 1 ? 's' : ''} failed: {errors[0]}
```

Line numbers are from the current file — confirm each against the Step 1
grep before editing, since an earlier edit in the same file shifts them.

- [ ] **Step 5: Run the invariant and the component tests**

```bash
npx vitest run app/__tests__/no-segments-in-copy.test.ts
```

Expected: PASS.

```bash
npx vitest run components/synthesis/__tests__/SynthesisPanel.test.tsx components/player/__tests__/PlayerBar.test.tsx
```

Expected: PASS. If a test asserted on the old wording, update the assertion
— it was pinning copy, not behaviour.

- [ ] **Step 6: Typecheck**

```bash
npm run typecheck
```

Expected: exit 0.

- [ ] **Step 7: Commit**

```bash
git add app components
git commit -m "feat: say passage, not segment

Nobody reads a book in segments. The schema's word leaked into the
running head, the shelf, the transport and the empty shelf, so a reader
was told their novel had 448 segments. Passage is not a new coinage -
the reader already uses it for a marked span that joins across
paragraphs.

Code, comments, identifiers, tests and the schema keep saying chunk,
which is what they mean. The new test scans JSX with comments stripped,
so it pins the copy without pinning the code.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 8: The shelf counts chapters, not chunks

**Files:**
- Modify: `lib/pipeline/ingest.ts:352-367`
- Modify: `app/library/page.tsx`
- Modify: `components/library/BookCard.tsx`
- Test: `components/library/__tests__/BookCard.test.tsx`

**Interfaces:**
- Consumes: `listBooks(userId)` — currently
  `Promise<(Book & { chunkCount: number })[]>`.
- Produces: `listBooks(userId)` returns
  `Promise<(Book & { chunkCount: number; chapterCount: number })[]>`.
  `BookCard` takes a new required prop `chapterCount: number` and no longer
  reads `chunkCount`.

A reader picking a book off a shelf is choosing what to carry on with, not
auditing a count. For a book they have not started, chapters is the number
that means something.

**The query needs care.** `listBooks` already `leftJoin`s `chunks` and
groups by book. Adding a second `leftJoin` to `chapters` multiplies the
rows, so both counts must become `count(distinct …)` or `chunkCount` will
silently inflate by the number of chapters.

- [ ] **Step 1: Write the failing test**

Create `components/library/__tests__/BookCard.test.tsx`:

```tsx
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { BookCard } from '../BookCard'

vi.mock('../CardDelete', () => ({ CardDelete: () => null }))

const base = {
  id: 'b1',
  title: 'Frankenstein',
  author: 'Mary Shelley',
  chapterCount: 8,
  status: 'ready',
  coverImageId: null,
}

describe('what the shelf says about a book', () => {
  it('counts chapters on a book nobody has started', () => {
    // It used to print "448 segments", which is a fact about the pipeline.
    // Someone choosing a book off a shelf wants to know how long it is in
    // the book's own terms.
    render(<BookCard {...base} />)
    expect(screen.getByText(/8 chapters/i)).toBeDefined()
  })

  it('offers the way back in once you have started it', () => {
    render(<BookCard {...base} resume={{ chapterTitle: 'Chapter 4', remainingMs: 18 * 60_000 }} />)
    expect(screen.getByText(/Chapter 4/)).toBeDefined()
    expect(screen.getByText(/18 min left/)).toBeDefined()
    expect(screen.queryByText(/8 chapters/i)).toBeNull()
  })
})
```

- [ ] **Step 2: Run it and watch it fail**

```bash
npx vitest run components/library/__tests__/BookCard.test.tsx
```

Expected: FAIL — `BookCard` has no `chapterCount` prop and renders
"8 passages" only if given `chunkCount`.

- [ ] **Step 3: Give `listBooks` a chapter count**

In `lib/pipeline/ingest.ts`, replace the body of `listBooks`:

```ts
export async function listBooks(
  userId: string,
): Promise<(Book & { chunkCount: number; chapterCount: number })[]> {
  const rows = await db
    .select({
      book: books,
      // DISTINCT on both, and not optional: joining chapters as well as
      // chunks multiplies the rows, so a plain count(chunks.id) would come
      // back as chunks * chapters and the shelf would report a book several
      // times its real length.
      chunkCount: sql<number>`count(distinct ${chunks.id})::int`,
      chapterCount: sql<number>`count(distinct ${chapters.id})::int`,
    })
    .from(books)
    .leftJoin(chunks, eq(chunks.bookId, books.id))
    .leftJoin(chapters, eq(chapters.bookId, books.id))
    .where(eq(books.userId, userId))
    .groupBy(books.id)
    .orderBy(asc(books.createdAt))

  return rows.map((r) => ({ ...r.book, chunkCount: r.chunkCount, chapterCount: r.chapterCount }))
}
```

Confirm `chapters` is imported in that file's schema import. If it is not,
add it alongside `chunks`.

- [ ] **Step 4: Change `BookCard`**

In `components/library/BookCard.tsx`, replace the `chunkCount` prop with
`chapterCount` in both the destructure and the props type:

```tsx
  /** How long the book is, in the book's own terms. */
  chapterCount: number
```

and replace the footer's else branch:

```tsx
          <div className={`${series.band} px-3 py-1.5`}>
            <p className="font-band text-[10px] font-semibold uppercase tracking-[0.12em] text-on-series tnum">
              {chapterCount === 1 ? '1 chapter' : `${chapterCount} chapters`}
            </p>
          </div>
```

- [ ] **Step 5: Update the call site**

In `app/library/page.tsx`, replace `chunkCount={book.chunkCount}` with:

```tsx
                chapterCount={book.chapterCount}
```

- [ ] **Step 6: Run the test**

```bash
npx vitest run components/library/__tests__/BookCard.test.tsx
```

Expected: PASS, both.

- [ ] **Step 7: Confirm the test can fail**

Temporarily change the footer to print `chapterCount + 1` and re-run.
Expected: the first test FAILS. Put it back.

- [ ] **Step 8: Run the ingest tests and the typecheck**

`listBooks` is shared, and its query changed.

```bash
npx vitest run lib/pipeline/__tests__/ingest.test.ts
```

Expected: PASS. If a fixture asserts on `chunkCount`, confirm the number is
unchanged — an inflated count here is exactly the bug the `distinct` guards
against.

```bash
npm run typecheck
```

Expected: exit 0.

- [ ] **Step 9: Commit**

```bash
git add lib/pipeline/ingest.ts app/library/page.tsx components/library/BookCard.tsx components/library/__tests__/BookCard.test.tsx
git commit -m "feat: the shelf counts chapters on an unstarted book

A card that says 448 passages reports the pipeline. Someone picking a
book off a shelf is choosing what to carry on with, and chapters is the
number that means something before they have started.

listBooks now joins chapters too, which multiplies the rows - so both
counts became count(distinct), or chunkCount would have come back as
chunks times chapters and every book would have looked several times its
real length.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 9: Verify branch 2 in the running app, then ship it

- [ ] **Step 1: Full suite**

`lib/pipeline/ingest.ts` is shared, so this is not a single-component
change.

```bash
npm test
```

Expected: exit 0.

- [ ] **Step 2: Build**

```bash
npm run build:verify
```

Expected: exit 0. Stop any dev server first.

- [ ] **Step 3: Look at it**

- Sign in with an account that owns nothing. The empty shelf explains
  itself and the link reaches `/try`.
- Upload a book. The shelf card says "N chapters", and N matches the
  contents list on the book page.
- Start it, come back to the shelf: the card now says
  "Continue — <chapter>, N min left".
- Nowhere in the running head, the shelf, the transport or the synthesis
  panel does the word "segment" appear.
- Both at 375px and desktop, both grounds.

- [ ] **Step 4: Push and open the PR**

```bash
git push -u origin feat/first-run-shelf
```

```bash
/opt/homebrew/bin/gh pr create --base main --title "feat: first run, and the word the reader sees" --body "## Problem

Someone who signs up with no EPUB to hand faced an empty shelf that explained what would happen and offered nowhere to go. And the schema's word leaked into the copy: the running head, the shelf, the transport and the empty shelf all said \"segments\", so a reader was told their novel had 448 of them.

## Change

The empty shelf links to \`/try\` — a book already narrated, so seeing what they are being asked to make costs them nothing.

\"segment\" becomes \"passage\" in every reader-facing string, pinned by a test that scans JSX with comments stripped, so the copy is held without holding the code. Code, comments, identifiers, tests and the schema keep saying chunk.

The shelf now counts chapters rather than chunks on a book nobody has started. \`listBooks\` joins chapters as well as chunks, which multiplies the rows — both counts became \`count(distinct …)\`, or \`chunkCount\` would have inflated to chunks × chapters.

## Verification

\`npm test\`, \`npm run typecheck\` and \`npm run build:verify\` all pass. Signed in with an account owning nothing: the empty shelf explains itself and the link reaches \`/try\`. Uploaded a book — the card's chapter count matches the contents list, and starting it swaps the footer for \"Continue — …\". No \"segment\" anywhere in the running head, shelf, transport or synthesis panel. Checked at 375px and desktop in both grounds.

🤖 Generated with [Claude Code](https://claude.com/claude-code)"
```

- [ ] **Step 5: Merge once CI is green**

```bash
/opt/homebrew/bin/gh pr checks <n>
```

```bash
/opt/homebrew/bin/gh pr merge <n> --merge
```

Never `--delete-branch`.

---

## Done when

- `/` shows a landing page to a signed-out visitor and still redirects a
  signed-in one to `/library`.
- The live sample plays from that page with no account, and the transport
  does not appear until it does.
- The empty shelf has a route to `/try`.
- No user-facing string anywhere says "segment".
- The shelf reports chapters for an unstarted book.
- Both branches are merged to `main` with their branches kept.

Phase 2 (`docs/superpowers/specs/2026-09-22-uiux-pass-design.md` §5) gets
its own plan: voice audition, chapter readiness, marks index, type size,
and the end of a book.
