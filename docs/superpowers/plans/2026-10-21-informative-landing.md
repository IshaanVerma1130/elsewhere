# Informative Landing Page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the scroll-film landing page with a hero in which the real reader plays the sample, followed by seven short feature sections built from real components, a Gutendex shelf, a six-way comparison, an expanded FAQ and numbered footnotes.

**Architecture:** Every demo renders the app's own components inside a `ReaderStage`. The stage is a contained box (`contain: layout paint` plus a transform, so the `position: fixed` chrome anchors to the stage instead of the viewport). It carries a scoped theme (`data-theme-scope`) and a scroll-container context, so the reader follows narration inside the stage without scrolling the page. Demos are driven by scripted state through the existing zustand stores, and by small injection props where a component would otherwise call an API. The sample's pre-made audio plays muted when the stage is in view, and a tap unmutes it.

**Tech Stack:** Next.js App Router, React, zustand, Tailwind, CSS Custom Highlight API, GSAP (already a dependency; use only where CSS cannot do it), vitest.

**Spec:** `docs/superpowers/specs/2026-10-21-informative-landing-design.md`

## Global Constraints

- Demos MUST be the app's real components. No replica markup. Fallback is a still frame of the real component.
- The current word is **underlined only**, as the app paints it (`useWordHighlight`). The landing never lights sentences or words in any other way.
- No scroll-jacking, pinning or scroll-holding anywhere.
- Every looping demo starts in view, pauses off-screen, has a visible pause control, and shows a still frame under `prefers-reduced-motion`.
- Copy rules: "22 English voices" (never "22 voices"). "Neural voices" (never "human-like"). "Free" always sits with "no subscription" and footnote 1, never with "unlimited". Never claim the book file syncs; the text, highlights, notes and place do.
- Footnote numbers, not asterisks, link to a Notes block above the footer, and each note links back.
- Limits are quoted from `lib/limits.ts` defaults: 5 books, 2,600 renditions a month (about 5–6 books), 1 GB cloud audio.
- Design language: Elsewhere (`DESIGN.md`), sharp, unrounded. No eyebrow label above the h1.
- Hero text and a still reader frame render server-side, before any script. Audio and demo scripts load after first paint.
- The landing PR does **not** make the Store public. That is session `make-the-store-publicly`. Shelf links go to `/store/book/[id]` regardless.
- Owner's verification budget (overrides CLAUDE.md's table): directed tests only, for new logic. No local full suite. ONE `npm run build:verify` just before the PR, with its exit code checked, never piped. Verify on `localhost:3000` in the owner's own Chrome (claude-in-chrome), never the built-in pane, before the PR.
- Branch `feat/informative-landing` off `origin/main`. Commit style: lowercase imperative subject under 60 characters, and a body explaining why.

## Review Focus

1. **The sample is missing** (`loadSample()` returns null): the hero must still render (headline, CTAs, spec strip), with the stage replaced by a still frame. Owned by Task 4.
2. **Gutendex is down or slow**: the shelf falls back to the curated `components/landing/shelf/books.ts` list after a timeout, and the page never 500s or hangs. Owned by Task 9.
3. **Muted autoplay is refused** (a `play()` promise rejection, e.g. Low Power Mode on iOS): the stage stays a still frame with the play button, and no error is thrown. Owned by Task 3.
4. **The visitor's theme is not the stage's**: changing a stage chip must never change `<html data-theme>`, localStorage or the server setting. Leaving the page and opening `/library` keeps their own theme. Owned by Tasks 1 and 6.
5. **The narration follow-scroll moves the window** while the visitor reads the FAQ: inside a stage it must scroll only the stage. Owned by Task 2.

---

### Task 0: Branch and spec

- [ ] `git switch -c feat/informative-landing origin/main`
- [ ] Commit the spec and this plan: `git add docs/superpowers && git commit -m "docs: design and plan for the informative landing page"`.

### Task 1: Scoped themes

**Files:**
- Modify: `app/globals.css` (the six token blocks at about lines 104–370)
- Create: `components/landing/stage/ThemeScope.tsx`

**Interfaces:**
- Produces: `<ThemeScope theme={Theme}>{children}</ThemeScope>`, which renders `<div data-theme-scope={theme} className="bg-ground text-ink">`. `Theme` comes from `lib/theme.ts`.

- [ ] **Step 1:** In `globals.css`, give each theme block a second selector: `:root[data-theme="warm"], [data-theme-scope="warm"] { … }`, and the same for dark, newsprint, night and lamplight. Add a `[data-theme-scope="light"]` block carrying the light tokens from `:root`, so a light stage inside a dark site is light. The `prefers-color-scheme` block (`:root:not([data-theme=…])`) is left alone.
- [ ] **Step 2:** Implement `ThemeScope`.
- [ ] **Step 3:** Verify: render `<ThemeScope theme="lamplight">` on a scratch page. Its ground is `#2a2118` while `<html>` stays as it was. Remove the scratch page.
- [ ] **Step 4:** Commit `feat: let a theme apply to one element, not only the root`.

### Task 2: ReaderStage, a contained box with its own scroller

**Files:**
- Create: `components/landing/stage/ReaderStage.tsx`, `components/landing/stage/stage.css`
- Create: `lib/reader/scroll-root.ts`
- Modify: `hooks/useFollowScroll.ts` (the `window.scrollY` and `window.scrollTo` uses near line 123), plus any other reader code that reads `window.scrollY` or `innerHeight` for following (grep `window.scroll` in `components/reader` and `hooks`).
- Test: `hooks/__tests__/useFollowScroll.stage.test.ts`

**Interfaces:**
- Produces: `ScrollRootContext: React.Context<HTMLElement | null>` and `useScrollRoot(): { el: HTMLElement | null; top(): number; height(): number; scrollTo(y: number): void }` in `lib/reader/scroll-root.ts`. With `null` it behaves as `window`.
- Produces: `<ReaderStage theme={Theme} height={string} label={string}>{children}</ReaderStage>`. It is a `ThemeScope` with `contain: layout paint; transform: translateZ(0); overflow-y: auto; height`. It provides `ScrollRootContext` with its own element, and carries `role="region"` with `aria-label={label}`.

- [ ] **Step 1: Failing test** `'following narration inside a stage scrolls the stage, not the window'`: render a component using `useFollowScroll` under `ScrollRootContext.Provider value={div}`, then trigger a follow. Assert `div.scrollTop` changed and `window.scrollTo` was not called.
- [ ] **Step 2:** Run `npx vitest run hooks/__tests__/useFollowScroll.stage.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement `scroll-root.ts`, and route `useFollowScroll` (and the other uses found by the grep) through `useScrollRoot()`.
- [ ] **Step 4:** Run the test. Expected: PASS. Mutate (call `window.scrollTo` again) and confirm it fails, then restore.
- [ ] **Step 5:** Implement `ReaderStage`.
- [ ] **Step 6:** Commit `feat: a contained reader stage that scrolls itself`.

### Task 3: Muted narration, unmuted by a tap

**Files:**
- Modify: `stores/playerStore.ts`, `lib/player/generated-audio-engine.ts` (the two `new Audio()` elements, around lines 76–77)
- Test: `lib/player/__tests__/generated-audio-engine.muted.test.ts`

**Interfaces:**
- Produces: `usePlayerStore` gains `muted: boolean` (default `false`) and `setMuted(muted: boolean): void`. Both engine elements follow `muted`, including the "next" element when it swaps in.
- Produces: `playMuted(): Promise<boolean>` on the store. It sets `muted: true`, calls `play()`, and resolves `false` (setting `isPlaying: false`) when the element's `play()` rejects. It never throws.

- [ ] **Step 1: Failing test** `'a muted run stays muted across the swap to the next passage'`: engine with two stub `Audio` elements and `muted: true`. Advance to the next chunk, then assert that the now-current element has `muted === true`.
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3:** Implement, applying `el.muted` in the engine wherever it assigns `src` or swaps the elements.
- [ ] **Step 4:** Run it. Expected: PASS. Mutate and confirm it fails.
- [ ] **Step 5:** Commit `feat: play narration muted until the listener asks for sound`.

### Task 4: The hero

**Files:**
- Create: `components/landing/hero/LandingHero.tsx`, `components/landing/hero/HeroStage.tsx` (client), `components/landing/hero/SpecStrip.tsx`, `components/landing/hero/hero.css`
- Modify: `components/sample/SampleReader.tsx`, `components/player/PlayerBar.tsx`

**Interfaces:**
- Consumes: `ReaderStage`, `ThemeScope` (Tasks 1–2), `playMuted` and `setMuted` (Task 3), `NoteRef` (Task 5. Build Task 5 first if working in order, or render the marks once it lands.)
- Produces: `PlayerBar` gains `placement?: 'fixed' | 'inline'` (default `'fixed'`). `'inline'` swaps the `fixed bottom-[var(--float-bottom)] …` classes at line 704 for a sticky foot inside its container. While `muted` is true, the play/pause button reads "Listen" and calls `setMuted(false)`.
- Produces: `SampleReader` gains `placement?: 'fixed' | 'inline'` and `autoplay?: 'muted' | false`, both passed through. `/try` keeps its current behaviour (defaults).

- [ ] **Step 1:** `LandingHero` is a server component. It renders h1 "The online reader that reads your books to you." and a sub-line: "EPUB, MOBI, PDF and comics in your browser, with a voice that follows the text word by word. Free,¹ because the voice runs on your own device." Footnotes ²³ go on PDF and comics. The builder may polish the wording within the global copy rules. CTAs: "Start reading free" → `/signin`, and "Browse free books" → `/store`.
- [ ] **Step 2:** `SpecStrip` lists these items: EPUB · MOBI · AZW3 · FB2 · PDF² · Comics (CBZ · CBR)³ · Highlights & notes · Syncs across devices · Export MP3 · 22 English voices⁴. Use a CSS grid, `grid-template-columns: repeat(2, 1fr)` below `sm` and `repeat(5, 1fr)` at `lg`. Ten items keep every row full, with no orphan.
- [ ] **Step 3:** `HeroStage` (client). Three chips set the stage theme: Paper = `light`, Warm = `warm`, Ink = `dark`, drawn with `CHOICES` from `components/chrome/ThemeToggle.tsx`, so the chip swatches match the Aa panel's. Inside it, `ReaderStage` holds `SampleReader placement="inline" autoplay="muted"`. On desktop (`min-width: 1024px` and a fine pointer) it calls `useReaderView.getState().configure('sample', 'pages')`, so the spread shows. If `Pages` cannot measure inside the stage, it stays in scroll view and the fact is noted in the PR. Muted play starts when 50% of the stage is in view (IntersectionObserver) and pauses when it leaves. A caption under the stage reads "Sample narration, pre-made in {voice name}. Your own books are narrated on your device." The voice name comes from the sample's entries.
- [ ] **Step 4:** No sample: `LandingHero` receives `sample: SampleBundle | null`. When it is null, it renders the stage as a `ThemeScope` panel holding the first paragraph of copy and the CTAs, with no reader.
- [ ] **Step 5:** Mobile check at 375px: single column, chips above the stage, player at the stage foot, no horizontal scroll.
- [ ] **Step 6:** Commit `feat: a hero where the real reader plays the sample`.

### Task 5: Footnotes

**Files:**
- Create: `components/landing/notes/notes.ts`, `components/landing/notes/NoteRef.tsx`, `components/landing/notes/LandingNotes.tsx`

**Interfaces:**
- Produces: `NOTES` is a readonly array of `{ id: NoteId; body: ReactNode }`, where `NoteId = 'free' | 'pdf' | 'comics' | 'voices' | 'making' | 'drm' | 'compare'`. A note's number is its 1-based index. `<NoteRef id={NoteId} />` renders `<sup><a href="#note-{id}" id="ref-{id}" aria-label="Note {n}">{n}</a></sup>`. `<LandingNotes />` renders `<section aria-labelledby="notes-h"><h2 id="notes-h">Notes</h2><ol>…</ol></section>`, with each `<li id="note-{id}">` ending in a back-link `↩` to `#ref-{id}`. When a note is referenced more than once, it links back to the first reference.
- Note bodies, from the spec §Footnotes. Free: "Each account holds up to 5 books and can make about 5–6 books of narration a month; up to 1 GB of narration is kept on our server." PDF: "PDF reading is in beta." Comics: "Comics are read, not narrated." Voices: "22 English voices, with US and UK accents." Making: "Making narration needs a recent desktop browser. Safari is known to hang while generating; listening works in any modern browser." DRM: "Only DRM-free files open. Books bought in the Kindle store are locked to Amazon and will not." Compare: filled by Task 10.

- [ ] **Step 1:** Implement. `NoteId` is a union type, so an unknown id fails the typecheck. No test.
- [ ] **Step 2:** Commit `feat: numbered landing footnotes with back-links`.

### Task 6: FeatureSection and the demo loop

**Files:**
- Create: `components/landing/features/FeatureSection.tsx`, `components/landing/features/useDemoLoop.ts`
- Test: `components/landing/features/__tests__/useDemoLoop.test.ts`

**Interfaces:**
- Produces: `<FeatureSection id={string} title={string} lines={ReactNode} demo={ReactNode} still?: ReactNode cta?: boolean>`. It renders an `<h2>`, the lines, and the demo, wrapped in a `ReaderStage` where the demo needs one. When `cta` is set it adds the "Start reading free" button. Layout alternates text left and right on desktop, and stacks on phones.
- Produces: `useDemoLoop(steps: DemoStep[], opts?: { gapMs?: number }): { ref: RefObject<HTMLElement>; paused: boolean; toggle(): void; reduced: boolean }`, where `type DemoStep = { run(): void | Promise<void>; holdMs: number }`. It runs the steps in order and loops. It runs only while the element is ≥40% in view, the document is visible, `paused` is false and reduced motion is off. Under reduced motion it runs no steps, and the section shows `still`.

- [ ] **Step 1: Failing test** `'a demo loop stops when its section leaves the screen'`. Use fake timers and a stubbed IntersectionObserver. Assert that step 2 never runs after an exit-view callback fires mid-step-1.
- [ ] **Step 2:** Run it. Expected: FAIL. Implement it, run it. Expected: PASS. Mutate and confirm it fails.
- [ ] **Step 3:** The pause control is a real `<button aria-pressed>` labelled "Pause demo" / "Play demo", in the section's corner (WCAG 2.2.2).
- [ ] **Step 4:** Commit `feat: feature sections whose demos loop only in view`.

### Task 7: The seven feature sections

Each one is a `FeatureSection` in `components/landing/features/sections/<Name>.tsx`, with an h2 and lines as given (the builder may polish them), a demo built from the real components named, and a scripted loop through `useDemoLoop`. Each section is its own commit, `feat: landing section, <name>`. Where a component calls an API, add an injection prop with today's behaviour as its default (named below). Never fork the component.

1. **ReadAlong**: h2 "Read along as it reads to you". Lines: neural voices, the current word underlined, skip by sentence, "22 English voices⁴, made on your device⁵". Demo: a second `ReaderStage` (Ink theme) holding `SampleReader` from a later chunk, muted. The loop drives `usePlayerStore` sentence skips. Beside it, a static list of the voice names from `PIPER_VOICES`.
2. **MakeItYours**: h2 "Make the page yours". Demo: the real `SettingsPanel` inside a stage beside a sample page. Add `persist?: (s: ReadingSettings) => Promise<void>` (default: today's `PUT /api/settings/reading`) and `themeTarget?: (t: Theme) => void` (default: `useTheme`'s `choose`), so the demo saves nothing and themes only its stage. Loop: open the panel, pick Warm, enlarge the text, switch to Pages, then back. `cta`.
3. **HighlightsNotes**: h2 "Highlight, take notes, export them". Demo: the real `MarkPopover` and `NoteMarkers` over a sample page in a stage, with `marksStore` seeded in memory. Add an injection prop for the marks API (default: the current fetch). Loop: select a sentence, highlight it, add a note, show the export control with "PDF" and "Markdown". The PDF is not generated.
4. **EveryFormat**: h2 "Every format you own". Demo: the real `ClothBinding` / bound editions of shelf books, each labelled with a format: EPUB, MOBI, AZW3, FB2, PDF², CBZ/CBR³. Loop: the bindings settle onto the shelf one by one. Lines include "DRM-free files only⁶".
5. **AsPrinted**: h2 "Footnotes, maths and tables, as printed". Demo: the real `NoteAnchor`/`BookNote`, `MathView` and `TableBlock`, fed a small fixture from `components/landing/features/fixtures/printed.ts`. The fixture uses public-domain text and a formula written as MathML. Loop: open the footnote beside its marker, then close it. `cta`.
6. **FreeStore**: h2 "Thousands of free classics". This is the Gutendex shelf from Task 9. Lines name Project Gutenberg.
7. **TakeItAnywhere**: h2 "Take it anywhere". Lines: a single MP3 with real chapter markers, lock-screen and car controls, your place and notes on every device. Demo: the Studio's real export buttons (the component under `components/export`) in a stage, rendered with a stub book. A still frame is acceptable here.

Under reduced motion, each section shows its demo's first frame as `still`.

### Task 8: Page assembly, metadata, structured data

**Files:**
- Modify: `app/page.tsx`, `components/landing/LandingNav.tsx` (anchors: Features, Store, Compare, FAQ), `components/landing/LandingStructuredData.tsx`, `components/landing/LandingFooterCta.tsx`

- [ ] **Step 1:** The order is: `LandingHero`, then the seven sections, `Compare`, `LandingFaq`, `LandingFooterCta`, `LandingNotes`. Remove `FILM_HOLD_SCRIPT`, `Film`, `FilmStill`, `Highlights` and `hearAPage` from `app/page.tsx`.
- [ ] **Step 2:** Metadata. The title is "{BRAND.name} · Read ebooks online, and hear them as audiobooks, free". The description names the formats, the read-along, on-device narration, and "no subscription". Keywords add "mobi reader online", "read pdf online", "cbz reader online" and "free audiobook from ebook". Keep the landing-only comment's reasoning.
- [ ] **Step 3:** In `LandingStructuredData`, the `SoftwareApplication` (or `WebApplication`) gets `offers.price: 0` and a `featureList` drawn from the section titles. FAQPage stays fed from `faq-content.ts`.
- [ ] **Step 4:** Commit `feat: assemble the new landing page`.

### Task 9: The Gutendex shelf

**Files:**
- Create: `components/landing/shelf/LandingStoreShelf.tsx` (server)
- Modify: `components/store/StoreShelf.tsx`, `components/store/StoreCover.tsx`
- Test: `components/landing/shelf/__tests__/LandingStoreShelf.test.tsx`

**Interfaces:**
- Consumes: `cachedCatalog`, `StoreShelf`.
- Produces: `StoreShelf` gains `fallback?: ReactNode`, rendered in place of "This shelf could not load." Add `timeoutMs?: number` (it races `cachedCatalog`, and a timeout counts as `GutendexError`). `StoreCover` gains `signedOut?: boolean`, which hides the per-user controls (Add to library, Want to read) and keeps the link to `/store/book/[id]`.
- `LandingStoreShelf` renders `<StoreShelf title="Most read this month" query={{ ...DEFAULT_QUERY, sort: 'popular' }} owned={{}} saved={[]} timeoutMs={2500} fallback={<CuratedShelf />} />` inside `Suspense`, with a `ShelfSkeleton` fallback. `CuratedShelf` lists `SHELF` from `books.ts` with its covers, each linking to `/store/book/{id}`.

- [ ] **Step 1: Failing test** `'the landing shelf shows the curated books when Gutendex is down'`. Mock `cachedCatalog` to reject with `GutendexError`, then assert that a curated title from `SHELF` renders, with a link to `/store/book/{id}`.
- [ ] **Step 2:** Run it, implement, run it again (PASS), mutate and confirm it fails.
- [ ] **Step 3:** Delete the old drifting `components/landing/shelf/Shelf.tsx`, `shelf.css`, `BookCard.tsx` and its test, once nothing imports them. Keep `books.ts` and the covers.
- [ ] **Step 4:** Commit `feat: a live Gutendex shelf on the landing page`.

### Task 10: The comparison, six products

**Files:**
- Modify: `components/landing/compare/data.ts`, `Compare.tsx`, `compare.css`
- Research notes: `.superpowers/sdd/2026-10-21-landing/competitors.md` (gitignored, kept as the record)

- [ ] **Step 1: Research.** For ElevenReader, Speechify, Kindle, Apple Books and Readest, read each vendor's own pricing, help and App Store pages. For each row record the value, the URL and the date read. The rows: price (from $X/mo), book limit, listening limit, audio from your own books (y/n, how), voices, formats, read-along, offline/export, where it runs, and where they win. Nothing confirmed means `null`, which renders "—". NaturalReader leaves the table.
- [ ] **Step 2:** Update `data.ts`: `AS_OF = 'October 2026'` plus the `SOURCES` and rows. Our column comes from the spec's verified-facts table, with limits beside the price (NoteRef `free`). The `compare` note lists the sources and the as-of date.
- [ ] **Step 3:** Desktop: a `<table>` with a `<caption>`, row headers as `<th scope="row">`, and rows fading in with a CSS `animation-timeline: view()` where supported (static otherwise, never pinned). Phone (below `md`): our column stays pinned left (`position: sticky`) and the competitor columns snap-scroll one at a time (`scroll-snap-type: x mandatory`), with a "1 of 5" indicator.
- [ ] **Step 4:** Update `Compare.test.tsx` only where its assertions name NaturalReader. Do not add tests for the table markup.
- [ ] **Step 5:** Commit `feat: compare with the five apps readers actually weigh`.

### Task 11: The expanded FAQ

**Files:** Modify `components/landing/faq-content.ts`.

- [ ] **Step 1:** 16 questions in search phrasing. Keep the six that exist (revise them against the verified facts) and add these: "Can I read EPUB online for free?", "How do I turn an ebook into an audiobook?", "Which voices and languages are there?", "Does it work offline?", "Can I read MOBI, AZW3 or FB2 files?", "Can I read PDFs and comics?", "Is my data private?", "Do I need to install anything?", "How long does narration take to make?" (answer from the Studio's pace estimate, with no number the code does not back), and "What happens to my audio if I switch devices?". Answers are plain strings, because the JSON-LD reads them.
- [ ] **Step 2:** `LandingFaq.test.tsx` and `LandingStructuredData.test.tsx` must still pass. Run `npx vitest run components/landing/__tests__`.
- [ ] **Step 3:** Commit `feat: answer the questions people search for`.

### Task 12: Retire the film and the highlights loop

- [ ] **Step 1:** Delete `components/landing/film/**` (including its tests) and `components/landing/highlights/**` (including `HearAPage`, whose lit sentence does not match the app), plus `resnapHash.ts` and `keyboardFocus.ts` if nothing else imports them. Check with `grep -rn "landing/film\|landing/highlights\|resnapHash\|keyboardFocus" app components lib hooks`. Expected: no output.
- [ ] **Step 2:** Remove the film-only CSS from `app/globals.css`, if there is any (grep `film`, `stage-`).
- [ ] **Step 3:** Run `npm run typecheck`. Expected: exit 0.
- [ ] **Step 4:** Commit `refactor: retire the landing film and highlights loop`.

### Task 13: Verify, PR, merge

- [ ] **Step 1:** On `localhost:3000` (the existing dev server, never a second one), in the owner's Chrome via claude-in-chrome, signed out: the hero plays muted, the current word is underlined, "Listen" unmutes, and the chips restyle only the stage. Check every demo loops and pauses off-screen. Check the footnotes jump both ways. Turn reduced motion on with DevTools emulation and check the still frames. At a 375px width there is no horizontal scroll. Check the console for errors.
- [ ] **Step 2:** Run `npm run build:verify` once. Expected: exit 0 (check `$?`, never pipe).
- [ ] **Step 3:** Push and open a PR against `main` with `/opt/homebrew/bin/gh pr create`. The body covers the problem (the film was too slow), the approach (real components in a contained stage) and the verification. Give the PR the attribution line.
- [ ] **Step 4:** Wait 4 minutes, then confirm the `verify` run is green by parsing `gh run watch` or the run's conclusion (not `gh pr checks`' exit code). Run `/opt/homebrew/bin/gh pr merge <n> --merge`. Keep the branch.
