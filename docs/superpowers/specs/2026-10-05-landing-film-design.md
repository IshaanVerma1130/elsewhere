# Design: The Landing Film

**Date:** 2026-10-05
**Supersedes:** the section layout of `2026-10-05-landing-page-redesign-design.md`
(merged in #144). That spec's SEO, structured data, FAQ single-source and
claim-honesty rules still hold.
**Status:** Design approved in conversation; awaiting review of this document.

## 1. Why

#144 shipped a correct but conventional page: a hero, a sideways ticker,
tabs, a grid. The owner's verdict: "too basic". The product turns a book into
sound you can read along with. The page should *show* that happening, as one
continuous, scroll-driven film, the way Apple's product pages make the object
the hero and each scroll step a single claim.

Research that shaped this (2026-10-05):

- **Apple product pages.** A pinned stage, one claim per screen, and motion
  locked to scroll position (frames scrubbed on a sticky canvas).
- **The Search for Work Happiness** (findworkhappiness.com). The camera dives
  into the book cover, and its illustration becomes the world.
- **IVRESS, Porsche Motorsport.** Transitions are scenes in themselves: each
  scene *becomes* the next, as one continuous camera move.
- **Ponpon Mania.** The lightest runtime that serves the art direction wins.
- **Pacing guidance.** About three settings, 2–3 minutes to the end, and
  always a way out.

## 2. Goals

1. A visitor understands what the product does, and feels it, before reading
   a single paragraph of marketing copy.
2. Every transition demonstrates a real feature. Nothing moves for decoration
   alone.
3. Every claim is true of the code today (rule R2 of the previous spec stands).
4. It is fast (first frame needs no JavaScript), works on phones, and is
   complete for reduced-motion and screen-reader users.

## 3. Shape of the page

```
Nav (sticky)  ·  chapter rail: Book · Desk · Car  ·  "Skip the film"
┌───────────────────────────────────────────────┐
│ THE FILM: one pinned stage, 17 beats          │
│   Setting 1  The Book   (beats 1–12)          │
│   Setting 2  The Desk   (beats 13–14)         │
│   Setting 3  The Car    (beats 15–17)         │
└───────────────────────────────────────────────┘
#hear-it  Live demo (existing SampleReader, one tale only)
Reference band: comparison table · FAQ · footer CTA
```

**Kept from #144:** `LandingNav` (it gains the chapter rail), `LandingDemo`,
`LandingTechSpecs`, `LandingFaq`, `faq-content.ts`, `LandingFooterCta`,
`LandingStructuredData`, the share card and the page metadata.

**Removed:** `LandingHero`, `SpecimenSentence`, `LandingGroundSwitcher`,
`LandingMarquee`, `MarqueeFrame`, `LandingFeatureTour` and
`LandingVoiceMatrix`, with their tests and their CSS in `globals.css`
(`.marquee*`, `.tour-step`). The film tells all of what they told.

**One tale only.** The book in the film and the live demo both use *The Real
Princess* (Andersen, Project Gutenberg #25545). `LandingDemo` receives the
sample trimmed to its first chapter: that chapter, its chunks, its manifest
entries and its blocks. The trimming is a pure function in `lib/sample.ts`.
`/try`, if it uses the sample, is unchanged.

## 4. The seventeen beats

Every beat has a **caption**: one short line of real text, set as the
page-level claim for that beat. Captions are the screen-reader narrative and
the reduced-motion storyboard. "Scroll" is the share of the pin length. The
total pin is about 24 viewport heights on desktop and 18 on phones.

### Setting 1: The Book

The book is real CSS 3D: a cloth cover, a spine, and paper spreads, with
pages rotating about the spine. The page text is real HTML in Literata. A
soft pool of light is a radial gradient in the stage colours. The book tilts
by at most 4° toward the cursor (desktop only, eased).

| # | What happens | Feature shown | Caption (draft) |
|---|---|---|---|
| 1 | The book lies closed. Scrolling swings the cover open. The title page is the `h1`: "Turn the books you own into audiobooks you can read along with." | — | (the h1) |
| 2 | An `.epub` file tile drops onto the open book. It *unzips*: the tile splits and chapter sheets fly out and bind into the spine as signatures. | EPUB opened in your browser; chapters, headings and figures kept | "Drop in an EPUB. It's opened right in your browser, chapters and all." |
| 3 | The contents page. The entry "The Real Princess" stretches into a highlight, and the book flips straight to that chapter. | Chapter navigation | "Jump to any chapter." |
| 4 | The chapter pages start blank. Paragraphs *print* top to bottom with an ink pulse, one passage at a time. While page 2 is still printing, the read-along underline starts on page 1. | Narration generated on your own device, passage by passage; listen before it finishes | "Narrated on your own device, passage by passage, and you can start listening right away." |
| 5 | The underline travels word by word and the sentence is lit. On the last word of the right-hand page, the underline *pulls the page over*. | Word-by-word read-along that keeps going across pages | "Every word underlined as it's spoken." |
| 6 | A speed dial turns 0.75× → 1× → 1.5× → 2×. The pages riffle faster at each step, like a flip-book. A pitch line beside the dial stays flat. | Pitch-preserving speed, 0.75–2× | "Faster or slower, never chipmunked." |
| 7 | The riffle stops on a **cast list**, set like a play's dramatis personae. Each line is a voice name, its accent, and one sentence from the tale with a small waveform. **Tap a line to hear that voice say it.** Ribbon bookmarks down the fore-edge filter: All · American · British. | 28 voices, chosen per book | "Twenty-eight voices. Hear any of them read this line." |
| 8 | A highlighter swipes a passage in yellow. The swipe fans into five coloured tabs on the fore-edge. The pink tab opens a margin note in a reader's hand. | Five highlight colours and notes | "Mark passages in five colours. Leave yourself notes." |
| 9 | The chapter ribbons pull out of the book's spine and lay themselves along a single MP3 file tile as chapter markers. | One MP3 with chapter markers, for any player | "Export one MP3, chapters intact." |
| 10 | Four quick page curls. Each page's *underside* is a different ground (Paper → Newsprint → Warm → Ink), and the spread settles on Warm. | The four reading grounds | "Four grounds: daylight to dark." |
| 11 | The type on the spread changes from Literata to Atkinson Hyperlegible and steps up a size. | Reading face and size | "A typeface built for legibility, at the size you like." |
| 12 | A moon dial sets the sleep timer to "end of chapter". The ribbon slides to the chapter's last page, the light dims, and the ribbon keeps going off the page as **the ink line**, which starts drawing the desk scene as the camera pulls back. | Sleep timer that stops at the end of the chapter | "Fall asleep at the end of a chapter, not mid-sentence." |

### The ink line (settings 2 and 3)

Settings 2 and 3 are drawn as **one continuous ink line**: the same line the
read-along underline drew in beat 5. Scenes draw on with
`stroke-dashoffset`. A figure changes pose by its current line un-drawing
while the next pose draws on, so the motion reads as a sketch being redrawn,
not as a puppet being tweened. Fills are flat washes in the stage colours,
fading in after their outlines. The person is seen from behind or in profile
and is never a detailed face. Scenes are coloured by the stage's own colour
variables.

### Setting 2: The Desk

| # | What happens | Feature shown | Caption (draft) |
|---|---|---|---|
| 13 | The line draws a person at a table with a laptop, a lamp and a window at dusk. He opens the book on the laptop. Generation fills the laptop screen chapter by chapter (a progress rule under each chapter title). | The audiobook is made on your laptop | "Make the audiobook on your laptop." |
| 14 | Generation finishes with a tick. He closes the lid, picks up his keys and walks out of frame: three poses redrawing into each other. Outside the window it is now night, and the stage colours animate Warm → Ink. | (bridge) | — |

### Setting 3: The Car

The car is drawn from inside, from the back seat: the two front seats, the
dashboard with a small infotainment screen, a phone holder on the vent, and
the windscreen with the night road beyond. **Nobody reads while driving:**
the phone shows the player, never the book's text, and it is placed in the
holder before the car moves.

| # | What happens | Feature shown | Caption (draft) |
|---|---|---|---|
| 15 | Over-the-shoulder from the back seat: he opens the site on his phone, and the same book is in his library with its audio ready. He taps play. | The audio is saved to your account and plays on any device you sign in on | "It's already on your phone." |
| 16 | He puts the phone in the holder and pulls away; the road's centre line starts to run. The camera settles in the middle of the back seat, looking at the dashboard screen, where the book title and chapter **scroll right to left** like any track. | Plays through the car over Bluetooth, with the title on the car's screen and the lock screen (Media Session, §4a) | "Plays through your car." |
| 17 | The camera pans to the phone, which grows to fill the viewport, then zooms back out. The laptop slides in beside it, the same book open on both screens. The pair dissolves into the live demo below (`#hear-it`). | One library on laptop and phone; your place is kept across devices | "One library, on your laptop and your phone." |

**Beat 17 hand-off.** The phone and laptop screens are live-HTML replicas
(the PlayerBar at phone size, and the reader at laptop size). The final frame
matches the demo's top edge in position and colour. The pin then releases
and the page scrolls normally into `#hear-it`. Nothing autoplays.

## 4a. Prerequisite: Media Session support

Beat 16 is only true if the player publishes what it is playing. Today
nothing in the code calls `navigator.mediaSession`, so a car or lock screen
shows the browser's name or nothing. This ships first, as its own pull
request (`feat/media-session`), in the shared player
(`hooks/useAudiobookPlayer.ts` or its owner), so it covers the signed-in
GlobalPlayer and the landing PlayerBar alike:

- `navigator.mediaSession.metadata`: title = book title, artist = author,
  album = current chapter title, artwork = the book's cover image when it has
  one (several sizes, if available). Update it when the chapter changes.
- Action handlers: `play`, `pause`, `seekbackward` and `seekforward` (using
  the player's existing skip interval), `previoustrack` and `nexttrack`
  (previous/next chapter), and `seekto`. Clear them on unmount.
- `setPositionState` with duration, position and playbackRate, kept in step
  with the player's timeline.
- `playbackState` mirrors the player (`playing` / `paused` / `none`).
- Feature-detect: no-op where `mediaSession` is absent.
- One test: when a book plays, metadata carries the book and chapter titles,
  and the `nexttrack` handler moves to the next chapter.

The car's screen showing the title depends on the car and phone (Bluetooth
AVRCP metadata). The caption says "Plays through your car", and the FAQ may
add "Lock screen and car controls work where your phone supports them."

## 5. Art direction

- **Palette.** Only `app/globals.css` tokens. The stage defines its own
  `--stage-*` colour variables, initialised from the visitor's current ground.
  GSAP tweens them for beat 9 (the curl undersides use the four grounds'
  literal hex values, as `ThemeSwatches` does) and for the Warm→Ink lighting
  shift in beat 14. **The visitor's own `data-theme` and localStorage are
  never changed.**
- **Type.** Archivo for captions and UI; Literata on the book's pages;
  Atkinson Hyperlegible for beat 10 only (already self-hosted by `next/font`,
  `preload: false`).
- **Illustration.** SVG line art drawn by hand in code: strokes 1.25–1.5px at
  1×, `vector-effect: non-scaling-stroke` so lines stay crisp when the camera
  zooms. Lines that "draw on" use `stroke-dasharray`. agy (Gemini 3.8 Flash
  High) may be used for composition reference sketches of the desk and car,
  which are not shipped. **Fallback:** if the line-art night road through the
  windscreen reads as thin, one painted night-road plate (agy, about 120 KB WebP) may sit behind the
  windscreen. The plan decides after the first scene review.
- **Motion vocabulary.** Eases are `power2.inOut` for camera moves,
  `power3.out` for objects settling, and a short `back.out(1.4)` only for the
  EPUB tile landing. No bounce elsewhere.
- **Sound.** Off until the visitor taps something that makes sound (a cast
  line in beat 7, or the demo). Sound never starts from scrolling.

## 6. Architecture

```
components/landing/film/
  Film.tsx              client; the pinned stage; lazy-loads GSAP after first
                        paint; owns the master timeline; renders FilmStill when
                        reduced motion is set
  FilmStill.tsx         server-safe; the 17 captions with a still final frame
                        for each beat (reduced motion, and no-JS)
  ChapterRail.tsx       Book · Desk · Car progress rail and beat names;
                        "Skip the film" link to #hear-it
  timeline.ts           pure: beat table (ids, pin share, captions), and
                        progress-to-beat mapping
  book/Book3D.tsx       cover, spine, spreads; page flip driven by a 0..1 value
  book/flip.ts          pure: flip progress → rotateY and curl-shadow opacity
  book/spreads/*.tsx    title, contents, chapter pages, cast list,
                        marginalia, typography spread
  scenes/DeskScene.tsx  SVG
  scenes/CarScene.tsx   SVG (back-seat view; the dashboard screen
                        title marquee is live HTML)
  scenes/inkLine.ts     pure: draw-on and pose-redraw helpers
                        (dash offsets per path length)
  scenes/PhoneScreen.tsx live-HTML player replica
  scenes/LaptopScreen.tsx live-HTML reader + generation replica
  beats/*.ts            one file per beat: build(tl, refs) adds that beat's
                        tweens under its label
hooks/useVoiceSample.ts  shared voice-clip playback: pauses the book, stops
                        when the book plays, releases on unmount. Used by the
                        cast list and VoiceAudition (the soundboard copy goes
                        away with LandingVoiceMatrix)
```

- **Scroll engine.** GSAP + ScrollTrigger (free since 2025, about 45 KB
  gzipped), dynamically imported only on `/`. One ScrollTrigger pins the
  stage, with `scrub: true` against the master timeline. Each beat is a
  labelled segment whose length comes from `timeline.ts`. Scrolling is native,
  with no smooth-scroll library.
- **First frame without JS.** The closed book, the `h1` title page, the
  chapter rail and "Skip the film" are server-rendered HTML and CSS. JS
  upgrades the stage once it loads.
- **Components stay dumb.** Spreads and scenes render static markup with
  refs. Only `beats/*.ts` animate them, so each beat can be built and reviewed
  on its own.

## 7. Phones (< 768px)

- The book shows **one page at a time**. A flip is a single page turning, not
  a spread.
- Scenes are reframed for portrait (the camera targets differ per breakpoint;
  the SVG `viewBox` is per breakpoint).
- Pin length is about 16 viewports. Cursor tilt is off. Beats keep their order
  and captions.
- Touch scrolling stays native, so ScrollTrigger uses `normalizeScroll: false`.

## 8. Accessibility

- The `h1` is real text from the start. Captions are real headings and
  paragraphs, in beat order, inside the film's region (`aria-label="How it
  works"`).
- The book's decorative layers, SVG scenes and the phone replica are
  `aria-hidden`. The cast list's play buttons are real buttons with names
  ("Hear Heart read this line").
- **Reduced motion.** No pin and no scrub. `FilmStill` renders each beat as
  its caption plus a still final frame (the book spread or scene at that
  beat's end state), stacked vertically.
- **Keyboard.** "Skip the film" is the first focusable element in the stage.
  The chapter rail links jump to each setting's start.
- **Contrast.** Captions sit on a scrim when over scenes, and meet 4.5:1 on
  every ground, including mid-shift in beat 14.

## 9. Performance budget

- Film JS ≤ 90 KB gzipped, GSAP included, loaded after first paint.
- No image larger than 150 KB. SVG scenes ≤ 40 KB each, uncompressed.
- Animate only `transform`, `opacity` and the stage colour variables. Apply
  `will-change` per beat, never globally.
- Target 60 fps on a mid-range phone. The verification pass records a
  Performance trace in Chrome at 4× CPU throttle and fixes any long frames
  over 50 ms.
- LCP element: the title-page `h1`.

## 10. Honesty notes (rule R2)

| Beat | Claim | Basis |
|---|---|---|
| 2 | Opened in your browser; chapters, headings and figures kept | `lib/upload/client.ts` parses in the browser; figures are stored |
| 4 | Narrated on your own device; listen before it finishes | PRODUCT.md "Operating Context"; Kokoro WebGPU/WASM in `lib/adapters/tts/kokoro-backend.ts` |
| 5 | Every word underlined as it's spoken | PRODUCT.md "Positioning": per-word durations, with an estimate fallback for older audio |
| 6 | 0.75–2×, pitch kept | `stores/playerStore.ts` speeds; `preservesPitch` in `hooks/useAudiobookPlayer.ts` |
| 7 | 28 voices | `KOKORO_VOICES.length`, never a hard-coded 28 |
| 8 | Five colours and notes | the `mark-*` tokens; `components/reader/Note*.tsx` |
| 9 | One MP3 with chapter markers | `lib/audio/export.ts`, `lib/audio/id3.ts` |
| 10 | Four grounds | `lib/theme.ts` |
| 11 | Atkinson Hyperlegible; text size | `lib/reading-settings.ts` `READING_FACES`, `READING_SIZES` |
| 12 | Sleep timer, end of chapter | `hooks/useSleepTimer.ts` `{kind:'chapter'}` |
| 13 | Generated on your laptop | PRODUCT.md: inference runs in the browser |
| 15 | Already on your phone (cloud by default) | `docs/superpowers/specs/2026-09-24-cloud-audio-storage-design.md` |
| 16 | Title on the car and lock screen | §4a Media Session, shipped before the film |
| 17 | One library; place kept across devices | `app/api/books/[id]/progress/route.ts` |

## 11. Testing

The repo bar applies: few tests, each one able to fail.

1. `timeline.ts`: progress maps to the right beat at each beat boundary, and
   pin shares sum to 1. This is pure.
2. `flip.ts`: flip progress 0, 0.5 and 1 give the expected rotation, and the
   curl shadow peaks at mid-turn. This is pure.
3. `FilmStill`: under reduced motion the page renders all 17 captions in
   order and no pinned stage.
4. Cast list: tapping a line plays that voice's clip and pauses the book
   (through `useVoiceSample`).
5. Media Session (§4a): metadata and `nexttrack`.
6. `app/__tests__/landing-page.test.tsx` is updated to the new composition:
   the h1, the film region, "Skip the film", the demo, FAQ, comparison and
   CTA.

**Craft review.** After each setting is built, the `impeccable` skill's
animate/polish pass and its finish reviewer review the motion against this
spec (easing, timing, choreography, reduced motion). It reviews the craft and
does not decide the design: where it conflicts with this spec, the spec wins.

**Browser verification** (required before the PR): desktop and 375px, all
four grounds as the starting theme, reduced motion on, the keyboard path, a
Chrome Performance trace at 4× throttle, and no horizontal overflow at any
beat.

## 12. Out of scope

- Real 3D (WebGL/three.js); video assets; scroll-scrubbed audio.
- Changes to the signed-in app, the PlayerBar, or `/try`.
- New product features. The film shows only what exists.

## 13. Risks

| Risk | Mitigation |
|---|---|
| 22 viewports is long and visitors bail | "Skip the film", the chapter rail, and beats paced at about 1.5 viewports; review the pacing in the browser after setting 1 is built |
| CSS-3D page curl looks flat | Curl shading (a gradient over the turning page) plus a back-face colour; the plan builds beat 5 first as the quality bar |
| SVG scenes look clip-art | Composition reference first, one scene reviewed before the next; painted plate fallback for the night road |
| Safari 3D quirks (backface, preserve-3d with filters) | No `filter` inside 3D contexts; test in Safari as well as Chrome |
| Long build | Slice 0 is Media Session (its own PR). Then vertical slices: engine + Setting 1, then Setting 2, then Setting 3, then cleanup, each reviewed in the browser before the next |

## 14. Amendment (2026-10-06): highlights instead of the live demo

Decided with the owner once the film's book setting was built. Like Apple's
product pages, everything after the film should summarise, not
re-demonstrate.

**Page shape after the film:**

```
THE FILM (17 beats) → "Get the highlights." loop → comparison table → FAQ → final CTA
```

- **Removed from the landing page:** `LandingDemo` (the sample reader with
  the tale's full text), along with the voice grid, hero, ticker and tour
  that §3 already removed. `SampleReader` and the `/try` page are unchanged.
  `firstTale` stays only if something still uses it; otherwise it goes.
- **Beat 17 hand-off:** the phone and laptop pair resolves into the
  highlights section's heading "Get the highlights.", which the pin's release
  scrolls into. It no longer dissolves into `#hear-it`.
- **"Skip the film"** and the nav's centre links point to `#highlights`.
  The nav's links become "How it works" (`#film`), "Highlights"
  (`#highlights`) and "FAQ" (`#faq`).

**The highlights loop** (`components/landing/highlights/`):

- **Panels.** Nine to ten panels in an endless horizontal loop (GSAP
  `horizontalLoop` pattern) that drifts slowly. Each panel has a headline,
  one line of copy and a small, quiet looping illustration in the film's
  ink-line style. The panels:
  1. read-along;
  2. narrated on your device;
  3. `KOKORO_VOICES.length` voices;
  4. pitch-kept speed 0.75–2×;
  5. highlights and notes;
  6. four grounds;
  7. sleep timer to the chapter's end;
  8. one MP3 with chapters;
  9. lock screen and car controls (Media Session);
  10. **"Hear a page"**.
- **Interaction.** Drag or flick with GSAP Draggable + InertiaPlugin, both
  free, lazy-loaded with GSAP. Previous/next buttons and the arrow keys
  move one panel. The loop pauses on hover, on focus within, and with a
  visible pause/play button (WCAG 2.2.2). Panels are a list (`role="list"`)
  and the duplicate clones are `aria-hidden` and inert.
- **Reduced motion and no-JS:** a static wrapping grid of the same panels.
- **"Hear a page."** One panel with a play button. It plays the sample's
  real narration (`/sample/audio/1.mp3`, which starts "There was once a
  Prince…") for about 15 seconds over two or three lines of that text. The
  sentence is lit, and an underline estimates the spoken word by spreading
  the passage's measured duration across its characters. This is the app's
  own fallback for audio without word timings (PRODUCT.md "Positioning"),
  so the panel's copy must not claim exact word timing. It uses
  `useVoiceSample`-style rules: it never plays over anything else, it pauses
  the book, and it stops on unmount or when it scrolls out of view.
- **Honesty:** spec §10 applies to every panel's copy.

**MotionPath:** GSAP's MotionPathPlugin is approved for routes in the film
(the ink line's travel, the walk-out, sheets and ribbons, the phone into its
mount). It is lazy-loaded with GSAP.
