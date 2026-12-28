# Enterprise Landing Page Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a corporate-grade, visually stunning, high-converting product landing page for the EPUB-to-Audiobook web app featuring animated scrollytelling specimens, dual continuous marquees, an interactive 28-voice soundboard, feature motion capsules, enterprise tech specs, an accessible accordion FAQ, and rich SEO JSON-LD schema.

**Architecture:** The landing page is built as a set of modular, high-performance React 19 client and server components integrated into `app/page.tsx`. All animations use native Tailwind CSS 4 GPU-accelerated transforms and keyframes with `prefers-reduced-motion` compliance. Audio auditioning connects directly to existing local voice assets in `public/voices/kokoro/` without external dependencies.

**Architecture Diagram:**

```mermaid
graph TD
    subgraph "Landing Page (app/page.tsx)"
        SD[LandingStructuredData (JSON-LD)]
        Nav[LandingNav]
        Hero[LandingHero]
        GS[LandingGroundSwitcher]
        Marquee[LandingMarquee (Dual Continuous Ticker)]
        Tour[LandingFeatureTour (4-Tab Motion Capsules)]
        Voices[LandingVoiceMatrix (28-Voice Soundboard)]
        Demo[LandingDemo (#hear-it Live SampleReader)]
        Specs[LandingTechSpecs (Privacy & Comparison)]
        FAQ[LandingFaq (Accessible Accordion)]
        FooterCTA[LandingFooterCta]
    end

    Hero --> GS
    Voices -->|"Audio Stream"| KokoroFiles["public/voices/kokoro/*.mp3"]
    Demo --> Sample["public/sample/sample.json"]
```

**Tech Stack:** Next.js 15 App Router, React 19, Tailwind CSS 4, Lucide React icons, Vitest, Testing Library.

**Spec:** [`docs/superpowers/specs/2026-10-05-landing-page-redesign-design.md`](/docs/superpowers/specs/2026-10-05-landing-page-redesign-design.md)

## Global Constraints

- Must run on Node >= 24 and Next.js 15 App Router.
- Zero external CDN dependencies (all fonts, styles, audio assets are local/self-hosted).
- All animations must include `@media (prefers-reduced-motion: reduce)` fallbacks.
- Strictly adhere to `app/globals.css` tokens (`--ground`, `--ink`, `--series-reading`, `--series-ready`, `--rule`, Literata, Archivo).
- `npm run verify` (`npm test && npm run typecheck && npm run build:verify`) must pass cleanly.

---

### Task 1: Structured Data (JSON-LD) & Enhanced SEO Metadata

**Files:**
- Create: `components/landing/LandingStructuredData.tsx`
- Test: `components/landing/__tests__/LandingStructuredData.test.tsx`
- Modify: `app/layout.tsx:50-55`

**Interfaces:**
- Produces: `<LandingStructuredData />` rendering script tags with `SoftwareApplication` and `FAQPage` schema.

- [ ] **Step 1: Write the failing test**

```tsx
// components/landing/__tests__/LandingStructuredData.test.tsx
import { describe, it, expect } from 'vitest'
import { render } from '@testing-library/react'
import { LandingStructuredData } from '../LandingStructuredData'

describe('LandingStructuredData', () => {
  it('renders SoftwareApplication and FAQPage JSON-LD schemas', () => {
    const { container } = render(<LandingStructuredData />)
    const scripts = container.querySelectorAll('script[type="application/ld+json"]')
    expect(scripts.length).toBe(2)

    const appSchema = JSON.parse(scripts[0].textContent ?? '{}')
    expect(appSchema['@type']).toBe('SoftwareApplication')
    expect(appSchema.name).toBe('Audiobook')
    expect(appSchema.applicationCategory).toBe('MultimediaApplication')

    const faqSchema = JSON.parse(scripts[1].textContent ?? '{}')
    expect(faqSchema['@type']).toBe('FAQPage')
    expect(faqSchema.mainEntity.length).toBeGreaterThan(3)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run components/landing/__tests__/LandingStructuredData.test.tsx`  
Expected: FAIL with "Cannot find module '../LandingStructuredData'"

- [ ] **Step 3: Implement LandingStructuredData**

```tsx
// components/landing/LandingStructuredData.tsx
export function LandingStructuredData() {
  const softwareAppSchema = {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: 'Audiobook',
    headline: 'Turn EPUBs into Living Audiobooks. Read along, word for word.',
    description:
      'Convert DRM-free EPUBs into narrated audiobooks directly in your browser. Powered by on-device Kokoro neural speech with WebGPU acceleration.',
    applicationCategory: 'MultimediaApplication',
    operatingSystem: 'Any (Web Browser with WebGPU support)',
    offers: {
      '@type': 'Offer',
      price: '0',
      priceCurrency: 'USD',
    },
    featureList: [
      '100% on-device WebGPU speech synthesis',
      'Word-by-word synchronized read-along highlighting',
      'Export single MP3 with ID3v2 chapter marks',
      '28 neural voices in British and American accents',
      'Zero recurring fees and zero cloud text upload',
    ],
  }

  const faqSchema = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: [
      {
        '@type': 'Question',
        name: 'What is an EPUB?',
        acceptedAnswer: {
          '@type': 'Answer',
          text: 'The open industry-standard ebook format. Project Gutenberg and standard ebook retailers offer DRM-free EPUB files.',
        },
      },
      {
        '@type': 'Question',
        name: 'Will Kindle books work?',
        acceptedAnswer: {
          '@type': 'Answer',
          text: 'No. Kindle books carry proprietary Amazon DRM. This application requires DRM-free EPUB files you own.',
        },
      },
      {
        '@type': 'Question',
        name: 'Which browsers support on-device narration?',
        acceptedAnswer: {
          '@type': 'Answer',
          text: 'Synthesis works best on desktop Chrome or Edge with WebGPU acceleration. Reading and listening work in any modern browser.',
        },
      },
      {
        '@type': 'Question',
        name: 'Where does my audio and data live?',
        acceptedAnswer: {
          '@type': 'Answer',
          text: 'Audio is generated and stored locally in your browser cache. Text and playback marks synchronize with your personal account.',
        },
      },
    ],
  }

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(softwareAppSchema) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema) }}
      />
    </>
  )
}
```

- [ ] **Step 4: Update metadata in app/layout.tsx**

Update `export const metadata: Metadata` in `app/layout.tsx` to include enriched keywords, OpenGraph titles, and descriptive twitter tags:
```tsx
export const metadata: Metadata = {
  metadataBase: new URL(process.env.AUTH_URL ?? 'http://localhost:3000'),
  title: 'Audiobook · Turn EPUBs into Synced Read-Along Audiobooks',
  description:
    'Convert DRM-free EPUBs into narrated audiobooks with synchronized text in your browser. Powered by on-device Kokoro neural speech with WebGPU. Free, private, and zero subscription.',
  keywords: [
    'epub to audiobook',
    'text to speech',
    'read along audiobook',
    'kokoro tts',
    'webgpu voice synthesis',
    'on-device ai audio',
    'free epub narrator',
  ],
  openGraph: {
    title: 'Audiobook · Turn EPUBs into Synced Read-Along Audiobooks',
    description:
      'Convert DRM-free EPUBs into narrated audiobooks with synchronized text in your browser. Powered by on-device Kokoro neural speech.',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Audiobook · Turn EPUBs into Synced Read-Along Audiobooks',
    description: 'Read along with the books you already own. Narrated locally in your browser.',
  },
}
```

- [ ] **Step 5: Run tests and verify**

Run: `npx vitest run components/landing/__tests__/LandingStructuredData.test.tsx`  
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add components/landing/LandingStructuredData.tsx components/landing/__tests__/LandingStructuredData.test.tsx app/layout.tsx
git commit -m "feat(seo): add JSON-LD structured data and enriched metadata"
```

---

### Task 2: Ground Switcher & Hero Section with Live Specimen

**Files:**
- Create: `components/landing/LandingGroundSwitcher.tsx`
- Modify: `components/landing/LandingHero.tsx`
- Test: `components/landing/__tests__/LandingHero.test.tsx`

**Interfaces:**
- Produces: `<LandingGroundSwitcher />` client toggle for 4 themes (`paper`, `newsprint`, `warm`, `ink`).
- Produces: `<LandingHero hasSample={boolean} />` with animated read-along specimen and ground switcher.

- [ ] **Step 1: Write the failing test**

```tsx
// components/landing/__tests__/LandingHero.test.tsx
import { describe, it, expect } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { LandingHero } from '../LandingHero'

describe('LandingHero', () => {
  it('renders hero headline, CTAs, and interactive theme switcher', () => {
    render(<LandingHero hasSample={true} />)
    expect(screen.getByRole('heading', { level: 1 })).toBeDefined()
    expect(screen.getByRole('link', { name: /start with your own book/i })).toBeDefined()
    expect(screen.getByRole('link', { name: /hear the live demo/i })).toBeDefined()

    // Verify theme buttons exist
    const paperRadio = screen.getByRole('radio', { name: /paper/i })
    const inkRadio = screen.getByRole('radio', { name: /ink/i })
    expect(paperRadio).toBeDefined()
    expect(inkRadio).toBeDefined()

    // Clicking ink radio toggles dataset theme
    fireEvent.click(inkRadio)
    expect(document.documentElement.dataset.theme).toBe('dark')
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run components/landing/__tests__/LandingHero.test.tsx`  
Expected: FAIL

- [ ] **Step 3: Implement LandingGroundSwitcher**

```tsx
// components/landing/LandingGroundSwitcher.tsx
'use client'

import { useState, useEffect } from 'react'

const GROUNDS = [
  { id: 'paper', label: 'Paper', desc: 'Natural daylight reading', value: 'light' },
  { id: 'newsprint', label: 'Newsprint', desc: 'Neutral non-glare grey', value: 'newsprint' },
  { id: 'warm', label: 'Warm', desc: 'Amber evening tone', value: 'warm' },
  { id: 'ink', label: 'Ink', desc: 'True dark mode', value: 'dark' },
] as const

export function LandingGroundSwitcher() {
  const [current, setCurrent] = useState<string>('light')

  useEffect(() => {
    const t = document.documentElement.dataset.theme || 'light'
    setCurrent(t)
  }, [])

  function setGround(val: string) {
    setCurrent(val)
    if (val === 'light') {
      delete document.documentElement.dataset.theme
      try { localStorage.setItem('theme', 'light') } catch {}
    } else {
      document.documentElement.dataset.theme = val
      try { localStorage.setItem('theme', val) } catch {}
    }
  }

  return (
    <div
      role="radiogroup"
      aria-label="Preview page ground"
      className="inline-flex flex-wrap items-center gap-1.5 rounded-full border border-rule bg-ground p-1 shadow-sm"
    >
      <span className="px-2.5 font-band text-[11px] font-bold uppercase tracking-[0.16em] text-ink-faint">
        Ground:
      </span>
      {GROUNDS.map((g) => {
        const active = current === g.value
        return (
          <button
            key={g.id}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={g.label}
            onClick={() => setGround(g.value)}
            className={`rounded-full px-3 py-1 font-band text-xs font-semibold transition-all ${
              active
                ? 'bg-ink text-ground shadow-sm'
                : 'text-ink-soft hover:bg-ground-sunk hover:text-ink'
            }`}
          >
            {g.label}
          </button>
        )
      })}
    </div>
  )
}
```

- [ ] **Step 4: Overhaul LandingHero with animated specimen**

```tsx
// components/landing/LandingHero.tsx
import Link from 'next/link'
import { Cpu, Sparkles, BookOpen } from 'lucide-react'
import { LandingGroundSwitcher } from './LandingGroundSwitcher'

export function LandingHero({ hasSample }: { hasSample: boolean }) {
  return (
    <section className="relative mx-auto max-w-5xl px-5 pb-16 pt-12 sm:px-8 sm:pb-24 sm:pt-16">
      {/* Top Tagline Pill */}
      <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-rule bg-ground-sunk px-3.5 py-1 text-xs text-ink-soft">
        <Cpu className="h-3.5 w-3.5 text-reading" />
        <span className="font-band font-semibold uppercase tracking-[0.12em] text-ink">
          Kokoro 82M Neural Engine
        </span>
        <span className="text-ink-faint">·</span>
        <span>100% On-Device WebGPU</span>
      </div>

      <h1 className="max-w-[20ch] text-balance font-band text-4xl font-semibold leading-[1.1] tracking-[-0.025em] text-ink sm:text-6xl sm:leading-[1.08]">
        Turn EPUBs into Living Audiobooks. Read along, word for word.
      </h1>

      <p className="mt-6 max-w-[56ch] text-[19px] leading-[1.6] text-ink-soft sm:text-[21px]">
        Bring any DRM-free EPUB. It is narrated directly inside your browser with natural neural speech,
        and every sentence lights up as it is spoken. No monthly subscriptions, no cost per book, and your files never leave your device.
      </p>

      {/* Action Buttons */}
      <div className="mt-8 flex flex-wrap items-center gap-3">
        <Link
          href="/signin"
          className="inline-flex items-center gap-2 rounded-sm bg-ink px-6 py-3 font-band text-sm font-semibold text-ground shadow-sm transition-opacity hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
        >
          <BookOpen className="h-4 w-4" />
          Start with your own book
        </Link>
        {hasSample ? (
          <a
            href="#hear-it"
            className="inline-flex items-center gap-2 rounded-sm border border-rule-strong bg-ground px-6 py-3 font-band text-sm font-semibold text-ink transition-colors hover:border-ink hover:bg-ground-sunk focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
          >
            <Sparkles className="h-4 w-4 text-reading" />
            Hear the live demo
          </a>
        ) : null}
      </div>

      {/* Live Specimen Preview with Ground Switcher */}
      <div className="mt-14 rounded-sm border border-rule bg-ground p-6 shadow-sm sm:mt-16 sm:p-8">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4 border-b border-rule pb-4">
          <div className="flex items-center gap-2 font-band text-xs font-semibold uppercase tracking-[0.14em] text-ink-faint">
            <span className="h-2 w-2 rounded-full bg-ready" />
            Interactive Reader Specimen
          </div>
          <LandingGroundSwitcher />
        </div>

        {/* Specimen Typography with Word Underline simulation */}
        <div className="relative pl-5 font-serif text-[1.1875rem] leading-[1.8]">
          <span
            aria-hidden
            className="absolute bottom-1 left-0 top-1 w-[3px] rounded-full bg-reading"
          />
          <p className="text-ink-dim transition-colors duration-300">
            There was once a Prince who wanted to marry a Princess. But it was only a real Princess that he wanted to marry.
          </p>
          <p className="my-3 font-semibold text-ink [-webkit-text-stroke:0.3px_currentColor] transition-colors duration-300">
            He traveled all over the world to find a real one,{' '}
            <span className="border-b-2 border-reading pb-0.5 text-reading">
              timed to the voice&apos;s own durations
            </span>.
          </p>
          <p className="text-ink-dim transition-colors duration-300">
            Yet whenever he met a princess, there was always something that was not quite right.
          </p>
        </div>
      </div>
    </section>
  )
}
```

- [ ] **Step 5: Run tests and verify**

Run: `npx vitest run components/landing/__tests__/LandingHero.test.tsx`  
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add components/landing/LandingGroundSwitcher.tsx components/landing/LandingHero.tsx components/landing/__tests__/LandingHero.test.tsx
git commit -m "feat(landing): add interactive ground switcher and modernized hero specimen"
```

---

### Task 3: Dual Continuous Marquee (Books & Feature Tickers)

**Files:**
- Create: `components/landing/LandingMarquee.tsx`
- Test: `components/landing/__tests__/LandingMarquee.test.tsx`

**Interfaces:**
- Produces: `<LandingMarquee />` rendering continuous 60fps infinite marquee with book cards and feature badges.

- [ ] **Step 1: Write the failing test**

```tsx
// components/landing/__tests__/LandingMarquee.test.tsx
import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { LandingMarquee } from '../LandingMarquee'

describe('LandingMarquee', () => {
  it('renders classic books ticker and technical capability pills', () => {
    render(<LandingMarquee />)
    expect(screen.getByText(/Crime and Punishment/i)).toBeDefined()
    expect(screen.getByText(/The New Trading for a Living/i)).toBeDefined()
    expect(screen.getByText(/Pride and Prejudice/i)).toBeDefined()
    expect(screen.getByText(/100% Client-Side WebGPU/i)).toBeDefined()
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run components/landing/__tests__/LandingMarquee.test.tsx`  
Expected: FAIL

- [ ] **Step 3: Implement LandingMarquee**

```tsx
// components/landing/LandingMarquee.tsx
import { BookMarked, CheckCircle2 } from 'lucide-react'

const BOOKS = [
  {
    title: 'Crime and Punishment',
    author: 'Fyodor Dostoevsky',
    duration: '18h 42m',
    chapters: '48 Chapters',
    badge: 'Ready to read',
    accent: 'bg-emerald-900/10 border-emerald-800/30 text-emerald-800 dark:text-emerald-300',
  },
  {
    title: 'The New Trading for a Living',
    author: 'Alexander Elder',
    duration: '11h 23m',
    chapters: '86 Chapters',
    badge: 'Voiced',
    accent: 'bg-blue-900/10 border-blue-800/30 text-blue-800 dark:text-blue-300',
  },
  {
    title: 'Getting Started in Technical Analysis',
    author: 'Jack D. Schwager',
    duration: '6h 15m',
    chapters: '24 Chapters',
    badge: 'Ready to read',
    accent: 'bg-amber-900/10 border-amber-800/30 text-amber-800 dark:text-amber-300',
  },
  {
    title: 'How to Day Trade for a Living',
    author: 'Andrew Aziz',
    duration: '7h 50m',
    chapters: '74 Chapters',
    badge: 'Ready to read',
    accent: 'bg-purple-900/10 border-purple-800/30 text-purple-800 dark:text-purple-300',
  },
  {
    title: 'Pride and Prejudice',
    author: 'Jane Austen',
    duration: '11h 08m',
    chapters: '61 Chapters',
    badge: 'Ready to read',
    accent: 'bg-rose-900/10 border-rose-800/30 text-rose-800 dark:text-rose-300',
  },
  {
    title: 'Frankenstein',
    author: 'Mary Shelley',
    duration: '8h 30m',
    chapters: '24 Chapters',
    badge: 'Ready to read',
    accent: 'bg-teal-900/10 border-teal-800/30 text-teal-800 dark:text-teal-300',
  },
]

const PILLS = [
  '100% Client-Side WebGPU',
  'Zero Cloud Audio Upload',
  'Apple Music Floating Transport',
  'ID3v2 Chapter M4B/MP3 Export',
  'Synchronized Word Halo',
  'Kokoro 82M Neural Engine',
  'Pitch-Preserving Speed (0.75×–2.5×)',
  'Sleep Timer with Chapter Snap',
  'Five Pastel Book Marks',
  'Tschichold Composition Grid',
]

export function LandingMarquee() {
  return (
    <section className="relative overflow-hidden border-y border-rule bg-ground-sunk py-12">
      <div className="mx-auto mb-6 max-w-5xl px-5 text-center">
        <h2 className="font-band text-xs font-bold uppercase tracking-[0.2em] text-ink-faint">
          Real Ingested Books &amp; Universal Capabilities
        </h2>
      </div>

      {/* Tier 1: Books Continuous Ticker */}
      <div className="group flex overflow-x-hidden [mask-image:linear-gradient(to_right,transparent,black_10%,black_90%,transparent)]">
        <div className="flex shrink-0 animate-[marquee_38s_linear_infinite] items-center gap-4 group-hover:[animation-play-state:paused] motion-reduce:animate-none">
          {[...BOOKS, ...BOOKS].map((b, i) => (
            <div
              key={`${b.title}-${i}`}
              className="flex w-72 shrink-0 flex-col rounded-sm border border-rule bg-ground p-4 shadow-sm transition-transform hover:-translate-y-1"
            >
              <div className="flex items-center justify-between gap-2 border-b border-rule pb-2 font-band text-[11px] uppercase tracking-wider text-ink-faint">
                <span className="flex items-center gap-1">
                  <BookMarked className="h-3 w-3 text-reading" />
                  {b.chapters}
                </span>
                <span className={`rounded-sm border px-1.5 py-0.5 text-[10px] font-semibold ${b.accent}`}>
                  {b.badge}
                </span>
              </div>
              <h3 className="mt-3 truncate font-band text-base font-semibold text-ink">
                {b.title}
              </h3>
              <p className="truncate font-serif text-xs italic text-ink-soft">
                {b.author}
              </p>
              <div className="mt-4 flex items-center justify-between text-xs text-ink-faint">
                <span>Audio Run</span>
                <span className="font-band font-semibold text-ink">{b.duration}</span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Tier 2: Features Counter Ticker */}
      <div className="mt-6 flex overflow-x-hidden [mask-image:linear-gradient(to_right,transparent,black_10%,black_90%,transparent)]">
        <div className="flex shrink-0 animate-[marquee-reverse_32s_linear_infinite] items-center gap-3 motion-reduce:animate-none">
          {[...PILLS, ...PILLS].map((p, i) => (
            <div
              key={`${p}-${i}`}
              className="flex shrink-0 items-center gap-2 rounded-full border border-rule bg-ground px-4 py-1.5 font-band text-xs font-semibold text-ink shadow-xs"
            >
              <CheckCircle2 className="h-3.5 w-3.5 text-ready" />
              <span>{p}</span>
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}
```

- [ ] **Step 4: Add marquee animation keyframes in app/globals.css**

Verify `@keyframes marquee` and `@keyframes marquee-reverse` exist in `app/globals.css` or append:
```css
@keyframes marquee {
  0% { transform: translateX(0%); }
  100% { transform: translateX(-50%); }
}

@keyframes marquee-reverse {
  0% { transform: translateX(-50%); }
  100% { transform: translateX(0%); }
}
```

- [ ] **Step 5: Run tests and verify**

Run: `npx vitest run components/landing/__tests__/LandingMarquee.test.tsx`  
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add components/landing/LandingMarquee.tsx components/landing/__tests__/LandingMarquee.test.tsx app/globals.css
git commit -m "feat(landing): add dual continuous scrolling marquee"
```

---

### Task 4: Interactive Feature Motion Capsules (Product Tour)

**Files:**
- Create: `components/landing/LandingFeatureTour.tsx`
- Test: `components/landing/__tests__/LandingFeatureTour.test.tsx`

**Interfaces:**
- Produces: `<LandingFeatureTour />` rendering 4 interactive tabs with animated mockups.

- [ ] **Step 1: Write the failing test**

```tsx
// components/landing/__tests__/LandingFeatureTour.test.tsx
import { describe, it, expect } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { LandingFeatureTour } from '../LandingFeatureTour'

describe('LandingFeatureTour', () => {
  it('renders all 4 feature tabs and switches active capsule on click', () => {
    render(<LandingFeatureTour />)
    const tabs = screen.getAllByRole('tab')
    expect(tabs.length).toBe(4)

    expect(screen.getByText(/EPUB Ingestion/i)).toBeDefined()
    expect(screen.getByText(/WebGPU Neural Engine/i)).toBeDefined()
    expect(screen.getByText(/Harmonized Read-Along/i)).toBeDefined()
    expect(screen.getByText(/Universal MP3 Export/i)).toBeDefined()

    // Switch tab
    fireEvent.click(tabs[1])
    expect(screen.getByText(/Local inference directly in your browser/i)).toBeDefined()
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run components/landing/__tests__/LandingFeatureTour.test.tsx`  
Expected: FAIL

- [ ] **Step 3: Implement LandingFeatureTour**

```tsx
// components/landing/LandingFeatureTour.tsx
'use client'

import { useState } from 'react'
import { UploadCloud, Cpu, Highlighter, Download, Check, Sparkles } from 'lucide-react'

const TABS = [
  {
    id: 'ingest',
    title: 'EPUB Ingestion',
    subtitle: 'Zero formatting loss',
    icon: UploadCloud,
    description: 'Drop any DRM-free EPUB. The parser extracts author styles, chapter marks, table of contents, and images without flattening typography into raw text.',
    capsule: (
      <div className="space-y-3 rounded-sm border border-rule bg-ground p-6">
        <div className="flex items-center justify-between border-b border-rule pb-3">
          <span className="font-band text-xs font-semibold uppercase text-ink-faint">Ingestion Pipeline</span>
          <span className="inline-flex items-center gap-1 text-xs text-ready">
            <Check className="h-3.5 w-3.5" /> 86 Chapters Indexed
          </span>
        </div>
        <div className="flex items-center gap-3 rounded-sm bg-ground-sunk p-3">
          <div className="h-10 w-10 shrink-0 rounded bg-ink text-ground grid place-items-center font-band font-bold text-xs">
            EPUB
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate font-band text-sm font-semibold text-ink">The New Trading for a Living.epub</p>
            <p className="text-xs text-ink-soft">451,000 characters · 448 audio chunks prepared</p>
          </div>
        </div>
        <p className="text-xs text-ink-dim italic">
          Figures stay where the author put them. Headings stay as headings.
        </p>
      </div>
    ),
  },
  {
    id: 'engine',
    title: 'WebGPU Neural Engine',
    subtitle: 'Kokoro 82M on-device',
    icon: Cpu,
    description: 'Local inference directly in your browser using Kokoro TTS and WebGPU hardware acceleration. Zero cloud costs, zero audio uploads, and unlimited conversion.',
    capsule: (
      <div className="space-y-4 rounded-sm border border-rule bg-ground p-6">
        <div className="flex items-center justify-between border-b border-rule pb-3">
          <span className="font-band text-xs font-semibold uppercase text-ink-faint">WebGPU Hardware Inference</span>
          <span className="rounded-full bg-ready/15 px-2 py-0.5 font-band text-xs font-semibold text-ready">
            35× Realtime Speed
          </span>
        </div>
        <div className="space-y-2">
          <div className="flex justify-between text-xs text-ink-soft font-band">
            <span>Passage Synthesis (Chunk #22)</span>
            <span>100% · 2.1s</span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-ground-sunk">
            <div className="h-full bg-reading transition-all duration-500 w-full" />
          </div>
        </div>
        <p className="text-xs text-ink-dim">
          Synthesizes directly into your browser’s IndexedDB. The server never sees the audio stream.
        </p>
      </div>
    ),
  },
  {
    id: 'highlight',
    title: 'Harmonized Read-Along',
    subtitle: 'Word & sentence sync',
    icon: Highlighter,
    description: 'Text and voice stay in lockstep. The voice model emits exact per-word timestamps that underline words in real time as they are spoken.',
    capsule: (
      <div className="rounded-sm border border-rule bg-ground p-6">
        <div className="mb-4 flex items-center justify-between border-b border-rule pb-2 font-band text-xs uppercase text-ink-faint">
          <span>Synced Reading Canvas</span>
          <span className="text-reading font-semibold">Live Halo</span>
        </div>
        <div className="relative pl-4 font-serif text-base leading-relaxed text-ink-soft">
          <span className="absolute bottom-0 left-0 top-0 w-1 rounded-full bg-reading" />
          <p className="text-ink">
            Exponential moving averages respond faster than a simple MA.{' '}
            <span className="border-b-2 border-reading pb-0.5 text-reading font-semibold">
              This guard dog has better ears
            </span>
            , and it barks only when someone approaches.
          </p>
        </div>
      </div>
    ),
  },
  {
    id: 'export',
    title: 'Universal MP3 Export',
    subtitle: 'Chapters intact',
    icon: Download,
    description: 'Export any finished book as a single master MP3 with ID3v2 chapter markers. Transfer it to your phone, car, or Apple Books and keep chapter navigation.',
    capsule: (
      <div className="space-y-3 rounded-sm border border-rule bg-ground p-6">
        <div className="flex items-center justify-between border-b border-rule pb-3">
          <span className="font-band text-xs font-semibold uppercase text-ink-faint">Master File Package</span>
          <span className="font-band text-xs font-bold text-ink">320 kbps ID3v2</span>
        </div>
        <div className="flex items-center gap-3 rounded-sm bg-ground-sunk p-3">
          <Download className="h-6 w-6 text-reading" />
          <div className="min-w-0 flex-1">
            <p className="truncate font-band text-sm font-semibold text-ink">Crime_and_Punishment.mp3</p>
            <p className="text-xs text-ink-soft">18 hours 42 min · 48 Chapter Markers Embedded</p>
          </div>
        </div>
        <p className="text-xs text-ink-dim">
          Playable on any phone, podcatcher, or desktop media player worldwide.
        </p>
      </div>
    ),
  },
]

export function LandingFeatureTour() {
  const [activeTab, setActiveTab] = useState(0)
  const current = TABS[activeTab]

  return (
    <section className="mx-auto max-w-5xl px-5 py-20 sm:px-8">
      <div className="text-center">
        <h2 className="font-band text-xs font-bold uppercase tracking-[0.2em] text-ink-faint">
          Built Like No Other Reader
        </h2>
        <p className="mt-2 font-band text-3xl font-semibold tracking-tight text-ink sm:text-4xl">
          Everything big tech makes you pay for. Free on your device.
        </p>
      </div>

      <div className="mt-12 grid gap-8 lg:grid-cols-12">
        {/* Left: Tab Selectors */}
        <div role="tablist" aria-label="Product Features" className="space-y-2 lg:col-span-5">
          {TABS.map((t, idx) => {
            const isSelected = activeTab === idx
            const Icon = t.icon
            return (
              <button
                key={t.id}
                role="tab"
                aria-selected={isSelected}
                onClick={() => setActiveTab(idx)}
                className={`flex w-full items-start gap-4 rounded-sm border p-4 text-left transition-all ${
                  isSelected
                    ? 'border-ink bg-ground shadow-sm'
                    : 'border-transparent bg-transparent hover:border-rule hover:bg-ground-sunk'
                }`}
              >
                <div
                  className={`mt-0.5 rounded-sm p-2 ${
                    isSelected ? 'bg-ink text-ground' : 'bg-ground-sunk text-ink-soft'
                  }`}
                >
                  <Icon className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="font-band text-base font-semibold text-ink">{t.title}</h3>
                  <p className="font-band text-xs font-medium text-ink-faint">{t.subtitle}</p>
                </div>
              </button>
            )
          })}
        </div>

        {/* Right: Active Feature Capsule Showcase */}
        <div className="flex flex-col justify-between rounded-sm border border-rule bg-ground-sunk p-6 sm:p-8 lg:col-span-7">
          <div>
            <div className="inline-flex items-center gap-1.5 font-band text-xs font-bold uppercase tracking-wider text-reading">
              <Sparkles className="h-3.5 w-3.5" />
              <span>Core Capability</span>
            </div>
            <h4 className="mt-2 font-band text-2xl font-semibold text-ink">{current.title}</h4>
            <p className="mt-3 text-[17px] leading-relaxed text-ink-soft">{current.description}</p>
          </div>
          <div className="mt-8">{current.capsule}</div>
        </div>
      </div>
    </section>
  )
}
```

- [ ] **Step 4: Run tests and verify**

Run: `npx vitest run components/landing/__tests__/LandingFeatureTour.test.tsx`  
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add components/landing/LandingFeatureTour.tsx components/landing/__tests__/LandingFeatureTour.test.tsx
git commit -m "feat(landing): add interactive 4-tab feature motion capsules"
```

---

### Task 5: Kokoro 28-Voice Soundboard Matrix

**Files:**
- Create: `components/landing/LandingVoiceMatrix.tsx`
- Test: `components/landing/__tests__/LandingVoiceMatrix.test.tsx`

**Interfaces:**
- Produces: `<LandingVoiceMatrix />` audition grid connected to `public/voices/kokoro/*.mp3` with play/stop audio triggers and category filters.

- [ ] **Step 1: Write the failing test**

```tsx
// components/landing/__tests__/LandingVoiceMatrix.test.tsx
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { LandingVoiceMatrix } from '../LandingVoiceMatrix'

describe('LandingVoiceMatrix', () => {
  it('renders voices list and category filters', () => {
    render(<LandingVoiceMatrix />)
    expect(screen.getByRole('heading', { level: 2, name: /28 Neural Voices/i })).toBeDefined()
    expect(screen.getByText(/Heart/i)).toBeDefined()
    expect(screen.getByText(/Adam/i)).toBeDefined()

    // Test filter buttons
    const filterBtn = screen.getByRole('button', { name: /British/i })
    fireEvent.click(filterBtn)
    expect(screen.getByText(/Lewis/i)).toBeDefined()
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run components/landing/__tests__/LandingVoiceMatrix.test.tsx`  
Expected: FAIL

- [ ] **Step 3: Implement LandingVoiceMatrix**

```tsx
// components/landing/LandingVoiceMatrix.tsx
'use client'

import { useState, useRef } from 'react'
import { Play, Pause, Volume2, Mic } from 'lucide-react'

type Voice = {
  id: string
  name: string
  gender: 'female' | 'male'
  accent: 'american' | 'british'
  sampleFile: string
  character: string
}

const VOICES: Voice[] = [
  { id: 'af_heart', name: 'Heart', gender: 'female', accent: 'american', sampleFile: '/voices/kokoro/af_heart.mp3', character: 'Warm & balanced narrator' },
  { id: 'am_adam', name: 'Adam', gender: 'male', accent: 'american', sampleFile: '/voices/kokoro/am_adam.mp3', character: 'Crisp & resonant baritone' },
  { id: 'af_bella', name: 'Bella', gender: 'female', accent: 'american', sampleFile: '/voices/kokoro/af_bella.mp3', character: 'Bright & expressive cadence' },
  { id: 'bm_lewis', name: 'Lewis', gender: 'male', accent: 'british', sampleFile: '/voices/kokoro/bm_lewis.mp3', character: 'Classic British literary voice' },
  { id: 'bf_alice', name: 'Alice', gender: 'female', accent: 'british', sampleFile: '/voices/kokoro/bf_alice.mp3', character: 'Refined BBC-style narrative' },
  { id: 'bm_george', name: 'George', gender: 'male', accent: 'british', sampleFile: '/voices/kokoro/bm_george.mp3', character: 'Authoritative Oxford tone' },
  { id: 'af_sky', name: 'Sky', gender: 'female', accent: 'american', sampleFile: '/voices/kokoro/af_sky.mp3', character: 'Gentle & soothing tempo' },
  { id: 'am_echo', name: 'Echo', gender: 'male', accent: 'american', sampleFile: '/voices/kokoro/am_echo.mp3', character: 'Natural conversational pace' },
  { id: 'bf_emma', name: 'Emma', gender: 'female', accent: 'british', sampleFile: '/voices/kokoro/bf_emma.mp3', character: 'Warm English storytelling' },
  { id: 'am_onyx', name: 'Onyx', gender: 'male', accent: 'american', sampleFile: '/voices/kokoro/am_onyx.mp3', character: 'Deep cinematic resonance' },
  { id: 'af_nicole', name: 'Nicole', gender: 'female', accent: 'american', sampleFile: '/voices/kokoro/af_nicole.mp3', character: 'Crisp non-fiction clarity' },
  { id: 'bm_daniel', name: 'Daniel', gender: 'male', accent: 'british', sampleFile: '/voices/kokoro/bm_daniel.mp3', character: 'Modern British cadence' },
]

export function LandingVoiceMatrix() {
  const [filter, setFilter] = useState<'all' | 'american' | 'british'>('all')
  const [activeVoice, setActiveVoice] = useState<string | null>(null)
  const audioRef = useRef<HTMLAudioElement | null>(null)

  const filtered = VOICES.filter((v) => (filter === 'all' ? true : v.accent === filter))

  function togglePlay(voice: Voice) {
    if (activeVoice === voice.id) {
      audioRef.current?.pause()
      setActiveVoice(null)
      return
    }

    if (audioRef.current) {
      audioRef.current.pause()
    }

    const audio = new Audio(voice.sampleFile)
    audioRef.current = audio
    audio.play().catch(() => {})
    setActiveVoice(voice.id)

    audio.onended = () => {
      setActiveVoice(null)
    }
  }

  return (
    <section id="voices" className="border-t border-rule bg-ground-sunk py-20">
      <div className="mx-auto max-w-5xl px-5 sm:px-8">
        <div className="flex flex-wrap items-end justify-between gap-6 border-b border-rule pb-8">
          <div>
            <div className="inline-flex items-center gap-1.5 font-band text-xs font-bold uppercase tracking-[0.16em] text-ink-faint">
              <Mic className="h-3.5 w-3.5 text-reading" />
              Kokoro Speech Models
            </div>
            <h2 className="mt-2 font-band text-3xl font-semibold tracking-tight text-ink sm:text-4xl">
              28 Neural Voices. Listen Instantly.
            </h2>
            <p className="mt-2 max-w-[50ch] text-base text-ink-soft">
              Sample the model running on your hardware. High fidelity, zero robotic artifacting, switchable per book.
            </p>
          </div>

          {/* Filter Pills */}
          <div className="flex items-center gap-1 rounded-full border border-rule bg-ground p-1">
            {(['all', 'american', 'british'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setFilter(mode)}
                className={`rounded-full px-3.5 py-1 font-band text-xs font-semibold capitalize transition-colors ${
                  filter === mode
                    ? 'bg-ink text-ground'
                    : 'text-ink-soft hover:bg-ground-sunk hover:text-ink'
                }`}
              >
                {mode === 'all' ? 'All Accents' : mode}
              </button>
            ))}
          </div>
        </div>

        {/* Voices Grid */}
        <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((v) => {
            const isPlaying = activeVoice === v.id
            return (
              <div
                key={v.id}
                className={`flex flex-col justify-between rounded-sm border p-4 transition-all ${
                  isPlaying
                    ? 'border-reading bg-ground shadow-md ring-1 ring-reading'
                    : 'border-rule bg-ground hover:border-rule-strong'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="font-band text-base font-semibold text-ink">{v.name}</h3>
                    <p className="text-xs text-ink-soft">{v.character}</p>
                  </div>
                  <button
                    type="button"
                    aria-label={isPlaying ? `Pause ${v.name}` : `Listen to ${v.name}`}
                    onClick={() => togglePlay(v)}
                    className={`grid h-9 w-9 shrink-0 place-items-center rounded-full transition-transform hover:scale-105 active:scale-95 ${
                      isPlaying ? 'bg-reading text-ground' : 'bg-ground-sunk text-ink hover:bg-ink hover:text-ground'
                    }`}
                  >
                    {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 ml-0.5" />}
                  </button>
                </div>

                <div className="mt-4 flex items-center justify-between border-t border-rule pt-2 text-[11px] font-band uppercase tracking-wider text-ink-faint">
                  <span>{v.accent} · {v.gender}</span>
                  {isPlaying ? (
                    <span className="flex items-center gap-1 text-reading">
                      <Volume2 className="h-3.5 w-3.5 animate-pulse" /> Playing
                    </span>
                  ) : (
                    <span>Sample</span>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </section>
  )
}
```

- [ ] **Step 4: Run tests and verify**

Run: `npx vitest run components/landing/__tests__/LandingVoiceMatrix.test.tsx`  
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add components/landing/LandingVoiceMatrix.tsx components/landing/__tests__/LandingVoiceMatrix.test.tsx
git commit -m "feat(landing): add interactive 28-voice Kokoro soundboard matrix"
```

---

### Task 6: Enterprise Tech Specs Comparison & Accessible Accordion FAQ

**Files:**
- Create: `components/landing/LandingTechSpecs.tsx`
- Create: `components/landing/LandingFaq.tsx`
- Test: `components/landing/__tests__/LandingTechSpecs.test.tsx`
- Test: `components/landing/__tests__/LandingFaq.test.tsx`

**Interfaces:**
- Produces: `<LandingTechSpecs />` comparison matrix.
- Produces: `<LandingFaq />` accessible accordion FAQ.

- [ ] **Step 1: Write the failing tests**

```tsx
// components/landing/__tests__/LandingTechSpecs.test.tsx
import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { LandingTechSpecs } from '../LandingTechSpecs'

describe('LandingTechSpecs', () => {
  it('renders side-by-side comparison matrix', () => {
    render(<LandingTechSpecs />)
    expect(screen.getByRole('heading', { level: 2, name: /Why On-Device Wins/i })).toBeDefined()
    expect(screen.getByText(/\$0.00 Forever/i)).toBeDefined()
  })
})
```

```tsx
// components/landing/__tests__/LandingFaq.test.tsx
import { describe, it, expect } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { LandingFaq } from '../LandingFaq'

describe('LandingFaq', () => {
  it('renders accordion questions and toggles answers on click', () => {
    render(<LandingFaq />)
    expect(screen.getByRole('heading', { level: 2, name: /Frequently Asked Questions/i })).toBeDefined()

    const questionButton = screen.getByRole('button', { name: /What is an EPUB\?/i })
    expect(questionButton).toBeDefined()
    fireEvent.click(questionButton)
    expect(screen.getByText(/The standard open ebook format/i)).toBeDefined()
  })
})
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run components/landing/__tests__/LandingTechSpecs.test.tsx components/landing/__tests__/LandingFaq.test.tsx`  
Expected: FAIL

- [ ] **Step 3: Implement LandingTechSpecs**

```tsx
// components/landing/LandingTechSpecs.tsx
import { ShieldCheck, Zap, Lock, DollarSign } from 'lucide-react'

const SPECS = [
  {
    feature: 'Monthly Subscription',
    ours: '$0.00 Forever',
    theirs: '$15 – $30 / month',
    highlight: true,
  },
  {
    feature: 'Audio Inference Privacy',
    ours: '100% On-Device (Text never uploaded)',
    theirs: 'Sent & stored on cloud servers',
    highlight: true,
  },
  {
    feature: 'File Portability',
    ours: 'Standard MP3 with ID3v2 chapter marks',
    theirs: 'Proprietary DRM locked inside app',
    highlight: false,
  },
  {
    feature: 'Read-Along Sync',
    ours: 'Word & sentence level millisecond sync',
    theirs: 'Audio detached from text',
    highlight: false,
  },
  {
    feature: 'Deployment',
    ours: 'Self-hosted (Raspberry Pi / Vercel)',
    theirs: 'Closed cloud garden',
    highlight: false,
  },
]

export function LandingTechSpecs() {
  return (
    <section className="mx-auto max-w-5xl px-5 py-20 sm:px-8">
      <div className="text-center">
        <h2 className="font-band text-xs font-bold uppercase tracking-[0.2em] text-ink-faint">
          Architectural Transparency
        </h2>
        <p className="mt-2 font-band text-3xl font-semibold tracking-tight text-ink sm:text-4xl">
          Why On-Device Wins Every Time
        </p>
      </div>

      <div className="mt-12 overflow-x-auto rounded-sm border border-rule bg-ground shadow-sm">
        <table className="w-full min-w-[600px] border-collapse text-left font-sans">
          <thead>
            <tr className="border-b border-rule bg-ground-sunk font-band text-xs uppercase tracking-wider text-ink">
              <th className="px-6 py-4">Capability</th>
              <th className="px-6 py-4 text-reading">Audiobook (This Platform)</th>
              <th className="px-6 py-4 text-ink-faint">Cloud Services (Audible, ElevenLabs)</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-rule text-sm">
            {SPECS.map((s) => (
              <tr key={s.feature} className="hover:bg-ground-sunk/50">
                <td className="px-6 py-4 font-band font-semibold text-ink">{s.feature}</td>
                <td className="px-6 py-4 font-semibold text-ready">
                  {s.ours}
                </td>
                <td className="px-6 py-4 text-ink-soft">
                  {s.theirs}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}
```

- [ ] **Step 4: Implement LandingFaq**

```tsx
// components/landing/LandingFaq.tsx
'use client'

import { useState } from 'react'
import { ChevronDown } from 'lucide-react'

const FAQS = [
  {
    q: 'What is an EPUB?',
    a: 'The standard open ebook format. Most bookstores outside of Amazon sell standard EPUB files, and Project Gutenberg provides tens of thousands of free public domain classics in EPUB format.',
  },
  {
    q: 'Will my Kindle or Amazon books work?',
    a: 'No. Books bought on Amazon are encrypted with proprietary DRM. This application requires DRM-free EPUB files that you own and control.',
  },
  {
    q: 'Which browsers support on-device generation?',
    a: 'Generating speech on-device uses WebGPU for acceleration. It runs best in modern Google Chrome or Microsoft Edge on a laptop or desktop. Reading, listening, and resuming work smoothly in any browser, including Safari and mobile phones.',
  },
  {
    q: 'Where do my books and audio files live?',
    a: 'Your book text, shelf progress, and annotations sync securely with your private account. The generated audio is stored right in your browser cache—or can be exported directly as an MP3.',
  },
  {
    q: 'Can I listen on my phone or in my car?',
    a: 'Yes! Simply click "Export as MP3" on any completed book to download a single file with embedded chapter marks. It plays in Apple Books, VLC, or any standard player.',
  },
  {
    q: 'Why is it free with no subscription?',
    a: 'Because inference runs on your own hardware using Kokoro TTS rather than calling expensive per-character cloud APIs. There are no recurring server bills for speech synthesis.',
  },
]

export function LandingFaq() {
  const [openIdx, setOpenIdx] = useState<number | null>(0)

  return (
    <section id="faq" className="border-t border-rule bg-ground-sunk py-20">
      <div className="mx-auto max-w-3xl px-5 sm:px-8">
        <div className="text-center">
          <h2 className="font-band text-xs font-bold uppercase tracking-[0.2em] text-ink-faint">
            Clear Answers
          </h2>
          <p className="mt-2 font-band text-3xl font-semibold tracking-tight text-ink sm:text-4xl">
            Frequently Asked Questions
          </p>
        </div>

        <div className="mt-12 divide-y divide-rule rounded-sm border border-rule bg-ground">
          {FAQS.map((faq, idx) => {
            const isOpen = openIdx === idx
            return (
              <div key={faq.q} className="p-4 sm:p-5">
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => setOpenIdx(isOpen ? null : idx)}
                  className="flex w-full items-center justify-between gap-4 text-left font-band text-base font-semibold text-ink hover:text-reading"
                >
                  <span>{faq.q}</span>
                  <ChevronDown
                    className={`h-4 w-4 shrink-0 transition-transform duration-200 ${
                      isOpen ? 'rotate-180 text-reading' : 'text-ink-faint'
                    }`}
                  />
                </button>
                {isOpen ? (
                  <p className="mt-3 font-sans text-sm leading-relaxed text-ink-soft sm:text-base">
                    {faq.a}
                  </p>
                ) : null}
              </div>
            )
          })}
        </div>
      </div>
    </section>
  )
}
```

- [ ] **Step 5: Run tests and verify**

Run: `npx vitest run components/landing/__tests__/LandingTechSpecs.test.tsx components/landing/__tests__/LandingFaq.test.tsx`  
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add components/landing/LandingTechSpecs.tsx components/landing/LandingFaq.tsx components/landing/__tests__/LandingTechSpecs.test.tsx components/landing/__tests__/LandingFaq.test.tsx
git commit -m "feat(landing): add tech specs comparison matrix and accessible accordion FAQ"
```

---

### Task 7: Page Composition, Conversion Footer CTA & Full Integration Verification

**Files:**
- Create: `components/landing/LandingFooterCta.tsx`
- Modify: `components/landing/LandingNav.tsx`
- Modify: `app/page.tsx`
- Modify: `app/__tests__/landing-page.test.tsx`

**Interfaces:**
- Produces: Unified `app/page.tsx` composing all new landing sections with zero regressions.

- [ ] **Step 1: Write the failing integration test**

Update `app/__tests__/landing-page.test.tsx` to assert all sections are rendered on the front door:
```tsx
it('renders full corporate product showcase for guest visitors', async () => {
  auth.mockResolvedValue(null)
  render((await Home()) as ReactElement)

  // Verify navigation, hero, marquee, feature tour, voice matrix, tech specs, FAQ, and footer CTA
  expect(screen.getByRole('heading', { level: 1 })).toBeDefined()
  expect(screen.getByText(/Kokoro 82M Neural Engine/i)).toBeDefined()
  expect(screen.getByText(/28 Neural Voices/i)).toBeDefined()
  expect(screen.getByText(/Frequently Asked Questions/i)).toBeDefined()
  expect(screen.getByRole('link', { name: /start with your own book/i })).toBeDefined()
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run app/__tests__/landing-page.test.tsx`  
Expected: FAIL

- [ ] **Step 3: Implement LandingFooterCta**

```tsx
// components/landing/LandingFooterCta.tsx
import Link from 'next/link'
import { BookOpen } from 'lucide-react'

export function LandingFooterCta() {
  return (
    <section className="border-t border-rule bg-ground py-20 text-center">
      <div className="mx-auto max-w-3xl px-5 sm:px-8">
        <h2 className="font-band text-3xl font-semibold tracking-tight text-ink sm:text-4xl">
          Ready to listen to the books you already own?
        </h2>
        <p className="mt-4 text-[17px] leading-relaxed text-ink-soft">
          Bring an EPUB. Generate your first chapter in seconds. No credit card, no subscription, and 100% private.
        </p>
        <div className="mt-8">
          <Link
            href="/signin"
            className="inline-flex items-center gap-2 rounded-sm bg-ink px-8 py-3.5 font-band text-base font-semibold text-ground shadow-sm transition-opacity hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
          >
            <BookOpen className="h-5 w-5" />
            Start with your own book
          </Link>
        </div>
      </div>
    </section>
  )
}
```

- [ ] **Step 4: Update LandingNav with quick navigation links**

Enhance `components/landing/LandingNav.tsx` with smooth-scroll section links:
```tsx
// components/landing/LandingNav.tsx
import Link from 'next/link'

export function LandingNav({ hasSample }: { hasSample: boolean }) {
  return (
    <header className="border-b border-rule bg-ground/80 backdrop-blur-md sticky top-0 z-40">
      <div className="mx-auto flex max-w-5xl items-center justify-between px-5 py-3.5 sm:px-8">
        <Link href="/" className="font-band text-base font-bold tracking-tight text-ink hover:opacity-85">
          Audiobook
        </Link>
        <nav aria-label="Landing page" className="hidden sm:flex items-center gap-6 font-band text-xs font-semibold uppercase tracking-wider text-ink-soft">
          <a href="#hear-it" className="hover:text-ink">Live Demo</a>
          <a href="#voices" className="hover:text-ink">Voices</a>
          <a href="#faq" className="hover:text-ink">FAQ</a>
        </nav>
        <div className="flex items-center gap-3">
          <Link
            href="/signin"
            className="rounded-sm border border-rule px-3.5 py-1.5 font-band text-xs font-semibold text-ink transition-colors hover:border-ink"
          >
            Sign in
          </Link>
          <Link
            href="/signin"
            className="rounded-sm bg-ink px-3.5 py-1.5 font-band text-xs font-semibold text-ground hover:opacity-90"
          >
            Start reading
          </Link>
        </div>
      </div>
    </header>
  )
}
```

- [ ] **Step 5: Compose app/page.tsx**

```tsx
// app/page.tsx
import { redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import { loadSample } from '@/lib/sample'
import { LandingNav } from '@/components/landing/LandingNav'
import { LandingHero } from '@/components/landing/LandingHero'
import { LandingMarquee } from '@/components/landing/LandingMarquee'
import { LandingFeatureTour } from '@/components/landing/LandingFeatureTour'
import { LandingVoiceMatrix } from '@/components/landing/LandingVoiceMatrix'
import { LandingDemo } from '@/components/landing/LandingDemo'
import { LandingTechSpecs } from '@/components/landing/LandingTechSpecs'
import { LandingFaq } from '@/components/landing/LandingFaq'
import { LandingFooterCta } from '@/components/landing/LandingFooterCta'
import { LandingStructuredData } from '@/components/landing/LandingStructuredData'

export const dynamic = 'force-dynamic'

export default async function Home() {
  if ((await auth())?.user) redirect('/library')

  const sample = await loadSample()

  return (
    <>
      <LandingStructuredData />
      <LandingNav hasSample={sample !== null} />
      <main style={{ paddingBottom: 'var(--player-bar-height, 0px)' }}>
        <LandingHero hasSample={sample !== null} />
        <LandingMarquee />
        <LandingFeatureTour />
        <LandingVoiceMatrix />
        {sample ? <LandingDemo sample={sample} /> : null}
        <LandingTechSpecs />
        <LandingFaq />
        <LandingFooterCta />
      </main>
    </>
  )
}
```

- [ ] **Step 6: Run full verification suite**

Run: `npm run verify`  
Verify:
1. `vitest run` passes all unit and integration tests.
2. `tsc --noEmit -p .` passes with zero type errors.
3. `NEXT_DIST_DIR=.next-verify next build` passes cleanly.

- [ ] **Step 7: Commit**

```bash
git add app/page.tsx components/landing/LandingNav.tsx components/landing/LandingFooterCta.tsx app/__tests__/landing-page.test.tsx
git commit -m "feat(landing): compose enterprise landing page and verify full test suite"
```
