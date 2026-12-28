# Informative landing page: design

Date: 2026-10-21 · Status: draft for owner approval

## Intent

Release 3 (Elsewhere) shipped a much better reader than the landing page
shows. The landing page today is a 17-beat scroll-driven film
(`components/landing/film`) followed by a drifting highlights loop, a
drifting Gutenberg shelf, a comparison, an FAQ and a closing call to action.
The film was a good idea at the time, but it is too long. A new visitor who
scrolls fast gets held and frustrated, and it does not catch attention in
the first seconds.

The new page has two jobs, in the owner's words:

1. Make a newcomer understand, **within five seconds**, that this is an
   **online book reader** that can also **turn their books into audiobooks
   at no extra charge**.
2. Make them **attracted to the reader's UI**, and the demos on the page
   are what does that.

It also has to rank: copy and headings are written for the searches people
actually make ("read epub online", "epub to audiobook free", "mobi reader
online", "read along audiobook").

References studied: elevenreader.io (an actionable hero, keyword-plain
section headings, a long search-shaped FAQ) and screen.movie (short
benefit headline, one or two lines, demo, CTA every few sections, spec tag
strip, numbered footnotes on claims).

## Goals

- A hero that is a **live, playable reader page**: the real sample book
  (`public/sample`, Andersen's *Two Fairy Tales*) reading itself aloud, the
  current word marked exactly as the app marks it.
- Short feature sections, each a few seconds of looping demo, that **never
  hijack or hold scroll**.
- Every claim on the page is **true and checkable**. Anything that could
  read as a negative carries a numbered footnote to a Notes block.
- Works as well on a phone as on a desktop.
- Better SEO: one clear h1, keyword-plain h2s, crawlable text for every
  demo, an expanded FAQ feeding FAQPage JSON-LD.

## Non-goals

- No pricing section; there is no paid tier yet (paywall comes later).
- No testimonials or ratings: there are none to cite, and fabricated ones
  are out.
- No recorded video. The owner chose coded demos.
- No change to the signed-in experience. A signed-in visitor still
  redirects to `/library`.

## Anti-goals (a failure even if it technically works)

- **A demo that differs from the app.** Demos MUST look and behave like the
  real UI. Example the owner gave: the app **underlines the current word
  only**; it does not highlight words or sentences. A replica that drifts
  from the product is a failure.
- Scroll-jacking, pinning, or anything that holds the visitor.
- Any overclaim: "unlimited", "human-like voices", "any language", "works
  with Kindle books", or "free" without its limits being findable.
- A competitor figure that is not sourced and dated.

## Decisions made with the owner

### Hero: option B (centred pitch, reader as the stage)

- Centred headline and sub-line, two CTAs, then a wide **reader stage**:
  the real reader, in the Pages view's two-column spread on desktop,
  playing the sample with the real player.
- Above the stage, **theme chips** the visitor can click (e.g. Paper, Warm,
  Ink) that switch the stage to the app's real themes from `lib/theme.ts`.
  They are scoped to the stage and do not change the visitor's site theme
  or saved preference.
- **No eyebrow label** above the h1 (flagged as a stock AI-SaaS pattern).
  The kicker goes into the headline or the line under it. "Free" appears in
  the h1 or directly beneath it.
- A **spec strip** of formats and features (from the owner's screenshot:
  EPUB · MOBI · AZW3 · FB2 · PDF · Comics (CBZ · CBR) · Highlights & notes ·
  Syncs across devices · Export MP3) sits in the hero. It must be an even
  grid with no orphaned last row: four columns on desktop, two on phones.
- **Mobile:** headline, sub-line, CTAs, spec strip, then the reader as a
  single column (the reader's own phone layout, no spread), with the
  player docked at the foot of the stage and the theme chips above it.
- Working copy (the builder may refine it, within the claims below):
  h1 "The online reader that reads your books to you.", sub-line along the
  lines of "EPUB, MOBI, PDF and comics in your browser, with a voice that
  follows the text word by word. Free, because the voice runs on your own
  device." Primary CTA "Start reading free" (to sign in), secondary "Browse
  free books" (to `/store`).

### Demos are the real components, not replicas

This is the builder's main constraint, and it was decided in conversation:
every demo renders the **app's actual components**, driven by scripted
state. `/try`'s `SampleReader` already does this (`ReaderWithHighlight` +
`PlayerBar`, with static audio under `/sample`). The hero reuses that path.
Feature demos use the real Aa panel, the real mark popover and note UI,
the real store card or bound edition, and so on, running a scripted loop
of a few seconds (open the panel, pick a theme, the page restyles). Where a
component cannot run outside its normal context, the builder extracts or
parameterises it so that the landing page and the app share one
implementation. A copy of its markup is not acceptable.

Each demo:
- starts when it scrolls into view and pauses off-screen;
- has a visible pause control (WCAG 2.2.2) and honours
  `prefers-reduced-motion` with a still frame of the real component;
- has its point stated in crawlable text beside it (the heading and lines),
  so nothing depends on the animation to be understood or indexed.

### Feature sections, in this order

Each one has a keyword-plain h2, one or two lines of copy, and a demo:

1. **Read-along narration:** the 22 English voices, current word
   underlined, skip by sentence, generated on your device.
2. **Make it yours:** the Aa panel: themes, typefaces, margins, the Pages
   view's two-column spread.
3. **Highlights and notes:** mark, annotate, export as PDF or Markdown.
4. **Every format:** EPUB, MOBI, AZW3, FB2, PDF, CBZ and CBR comics.
5. **Books as printed:** footnotes beside their marker, maths, tables,
   code.
6. **A free bookstore:** Project Gutenberg's public-domain books (see
   Store shelf).
7. **Take it anywhere:** MP3 export with chapter markers, lock-screen and
   car controls, your place and notes on every device.

Then: Store shelf (if not merged into 6; see below), comparison, FAQ,
closing CTA, Notes, footer.

### Store shelf, rebuilt on Gutendex

- A live row of popular free books from the app's Gutendex-backed store
  (`lib/gutenberg`), each linking to its **own store page in the app**
  (`/store/book/[id]`), not to gutenberg.org. That keeps visitors on site
  and gives search engines internal links to book pages.
- The store is behind sign-in today (`requireUserIdOrRedirect` in
  `app/store`). The owner decided the **store becomes publicly browsable
  in a separate follow-up PR** (browse and book pages public, only "Add
  to library" asks for sign-in). This landing PR links to the store pages
  anyway; until that PR lands they pass through sign-in and return to
  the book (`callbackUrl`). The landing work must not make the store
  public itself.
- A plain swipe/scroll row, not a self-drifting loop.
- Rendered with the real store card or bound-edition component.
- Must degrade gracefully when Gutendex is slow or down (fall back to a
  static list, or omit the row). The landing page must never fail or hang
  because of it.

### Comparison

- One comparison on what users care about most: **cost, limits (books and
  listening), whether it makes audio from your own books, voices,
  formats, read-along, offline/export, where it runs**, plus an honest
  "where they win" row.
- Columns: **this app, ElevenReader, Speechify, Kindle, Apple Books,
  Readest** (owner confirmed). This replaces the current set (Speechify,
  ElevenReader, NaturalReader).
- Desktop: a table, with rows revealing as they scroll in (no pinning).
  Phone: our column pinned, the competitors swiped one at a time.
- Every competitor cell is **re-verified on the vendor's own pages** at
  build time, with sources and an "as of" month. Keep the existing rule in
  `components/landing/compare/data.ts`: a claim nothing confirms is `null`
  and renders "—". Prices are written "from $X/mo".

### FAQ

- Grows from 6 to roughly 15–18 questions, phrased the way people search
  ("Can I read EPUB online for free?", "How do I turn an ebook into an
  audiobook?", "Does it work offline?", "Will my Kindle books work?", "Is
  my data private?", "Which languages are the voices?", and so on).
- Stays a single source (`faq-content.ts`) feeding both the accordion and
  the FAQPage JSON-LD.

### Footnotes for anything that reads as a negative

The pattern big companies use: a small superscript **number** beside the
claim, linking to a **Notes** block above the footer. Each note links back.
The notes are real text, so they are crawlable and readable by screen
readers. Numbers rather than asterisks, because there are several. At
minimum:

1. **Free:** 5 books per account, about 5–6 books of narration a month
   (2,600 renditions), 1 GB of audio stored on the server.
2. **PDF** is in beta.
3. **Comics** are read, not narrated.
4. **Voices** are 22 English voices (US and UK accents).
5. **Making narration** needs a recent desktop browser. Safari is known to
   hang while generating; listening works in any modern browser.
6. **DRM-free files only:** Kindle store books will not open.
7. Competitor figures: sources and the "as of" date.

## Verified facts (checked against the code on 2026-10-21)

| Claim | Source |
|---|---|
| Formats: epub, mobi, azw3, azw, fb2, fbz, cbz, cbr, pdf | `lib/book/formats.ts` |
| 22 Piper voices, all English (en_US, en_GB) | `lib/adapters/tts/piper-voices.ts` |
| New books start in HFC (male); **not Linda** | `NEW_BOOK_PIPER_VOICE` |
| Limits: 5 books, 4M characters, 2,600 renditions/month, 1 GiB cloud audio (env-overridable) | `lib/limits.ts` |
| Six themes: light, dark, warm, newsprint, night, lamplight | `lib/theme.ts` |
| MP3 export with ID3 CHAP/CTOC chapters | `lib/audio/id3.ts` |
| Notes export, PDF default, Markdown on request | `lib/export/notes-*` |
| Lock-screen/car media controls | `hooks/useMediaSession.ts` |
| Sleep timer, sentence skips | `components/player` |
| Store via Gutendex | `lib/gutenberg` |

Copy rules that follow: say "22 English voices", never "22 voices". Say
"neural voices", never "human-like". "Free" always sits beside "no
subscription" and footnote 1, never beside "unlimited". The source file is
not kept after it is opened, so do not claim the file syncs: the text,
highlights, notes and place do.

## Constraints

- Design language: Elsewhere (`DESIGN.md`), sharp and unrounded.
- Landing metadata stays landing-only (see the comment in `app/page.tsx`).
  Update the title, description and keywords to the new pitch.
- `LegalFooter` stays reachable from the home page (Google OAuth policy).
- Performance: the hero must be readable before any script runs (SSR text
  with a still frame of the reader). Audio and demo scripts load after
  first paint. Do not regress LCP with heavy hero media.
- Retire the film, its hold script and its tests, and the highlights loop
  if its content is fully covered by the feature sections. Delete code
  that is no longer used rather than leaving it orphaned.
- Tests per CLAUDE.md and the owner's test philosophy: few, one per
  decision. Candidates: the footnote marks resolve to notes, the FAQ
  JSON-LD matches the accordion, the shelf survives Gutendex being down.

## Calls made by the designer (not discussed with the owner)

- Demos may wrap the real components in a thin context or provider shim
  (stub settings, an in-memory store) rather than splitting each one into
  pure parts. If a component truly cannot run outside the app, the
  fallback is a **still frame of the real component**, never a replica.
- The hero's audio is the pre-made sample. A caption says which voice
  made it and that your own books are narrated on your device. The hero
  does not switch voices; section 1 names the range.
- "Free, because the voice runs on your own device" stays as the core
  line, with footnote 1 attached. It is true: no per-character voice bill
  is passed on, and the limits are in the note.
- Competitor research is the builder's job, on vendor pages, at build
  time, with an "as of" month. A cell nothing confirms is "—".
- CTAs repeat after section 2, after section 5, and at the close.
- `/try` stays as a shareable page. The hero reuses its components, and
  `SampleReader` is shared, not forked.
- Gutendex fallback: if the shelf fetch fails or takes longer than a short
  timeout, render the existing curated list from
  `components/landing/shelf/books.ts` with its covers.

## Left to the builder

- Exact copy within the claims and rules above.
- Which three theme chips the hero offers, and how each feature demo's
  loop is scripted.
- Whether section 6 and the Store shelf are one section or two.
- Animation details (durations, easing, reveal style), within the rules:
  no scroll-holding, reduced motion respected, pause control.
- How components are parameterised so the landing page and the app share
  them.
