# Elsewhere: one design language for the whole app

Ships as release `v3.0.0`. The landing page is out of scope and follows
after. Supersedes the "Banded Series Shelf" world in DESIGN.md, which is
rewritten from the finished build at the end (not before).

## 1. Why

The owner's brief: make the app feel unique, pleasant, intentional and
classy — "built thoughtfully by a serious company" — from an avid reader's
point of view. Keep the reader clean; keep the phone button placement.

What is wrong today, seen at 2504 CSS px (UHD) and in the code:

- **Two worlds in one app.** DESIGN.md still describes colour bands, 2px
  corners and "no blur, no glass". The Apple Books redesign (#213–#223)
  removed the bands but nothing replaced them: pills, `backdrop-blur` on
  the reader bar, and seven radii in use (2, 6, 12, 16, 20, 24px, full).
- **Desktop chrome is placed against the window, not the book.** The
  reader bar pins Library/Contents/Notes to the far left and Aa/Audio to
  the far right, ~1,000px from the text. The library is a fixed 64rem
  column of small type in an empty field. On a phone the same controls
  sit close to the content, which is why the phone feels right.
- **Panels and player do not match.** Contents, Notes, Aa, the expanded
  player card and the Studio were each styled on their own.
- **Chrome speaks like a dashboard.** 11px uppercase tracked labels.
- **No identity.** The product is called "Audiobook" and has no mark.

## 2. Direction: Clothbound Edition

Every book is a bound edition. It gets a **cloth** — a colour taken from
its cover, snapped to a curated, contrast-measured set of ~12 book-cloth
swatches — and that cloth dresses the book everywhere it appears: its
spine and cover on the shelf, its store page, its player, and a thin
headband along the reader's top edge. The app around the books stays
quiet. Colour comes from the books, at full strength, and only there.
That is how this avoids the cream-plus-serif look every reading app ships.

Three objects carry the world, and nothing else is decoration:

- **The ribbon** — the one mark for *where you stopped*. On a cover in the
  library, on the current chapter in Contents, on the scrubber, and as the
  "Back to the narration" control. Replaces percentage pills.
- **Endpapers** — one patterned sheet, tinted by cloth, used for sign-in,
  empty states and loading.
- **Foil** — a flat gold, only for the wordmark and spine titles. No
  gradient, no shine.

Kept from the directions that were not chosen:

- One layout grid tied to the reading measure places every control.
- Chrome steps back by dimming, never by moving; the text being read never
  moves (existing rule, kept).
- Covers sit at one exact scale on a shared shelf line.
- Colour lives on edges and lights; anything you read is achromatic.

Rejected: Prompt Desk (theatre), Gridded Specimen (cold for hours of
reading), the Apple Books standard played straight (indistinguishable).

## 3. Name and brand constants

The product is **Elsewhere** — what a book does when it works.

- `lib/brand.ts` holds every user-visible brand string: `name`,
  `shortName` (≤ 12 chars, PWA), `tagline`, `legalName`. Every current
  hard-coded "Audiobook" brand use reads from it (layout metadata,
  manifest, sign-in, settings, Studio, PDF notes export, SignOutConfirm,
  InstallApp, OG image).
- **Internal identifiers never read from brand.** The IndexedDB name
  `'audiobook-audio'` (`lib/audio/browser-store.ts`), the `audiobook:*`
  event names (`lib/player/rendition-events.ts`), storage keys and cache
  names are a compatibility contract: renaming the database would silently
  drop every reader's local audio. A comment marks them, and a test fails
  if any of them is derived from `lib/brand.ts`.
- The common noun "audiobook" in copy is not the brand and stays prose.
- **The wordmark is live text** (Literata, display optical size) so the
  constant renames it. The only artwork is the ribbon-flag mark, which
  carries no lettering — it is the app icon too. The OG image is generated
  in code and reads the constant. Installed PWAs pick up a rename when the
  device next refreshes the manifest.

## 4. The system

| Part | Decision | Replaces |
|---|---|---|
| Type | Literata for everything — body, and its display optical size for wordmark and headings. Archivo only for numerals/readouts, sentence case. | 11px uppercase tracked Archivo labels |
| Radii | Three: `3px` controls and covers, `12px` anything floating, full for the player pill and icon buttons | seven values |
| Surfaces | One `Sheet` primitive for Contents, Notes, Aa, the expanded player, the Studio, More, and Listbox popovers: same edge, one shadow token, one header (title left, close right), one open motion — from its anchor on desktop, from the bottom on a phone. Solid, no blur. | per-component styling, `backdrop-blur` |
| Scale | Root type, controls and containers grow with the viewport in steps to UHD. Library container widens; the fixed 64rem column goes. | fixed `max-w-5xl` |
| Colour | Reader: restrained — cloth only on the headband, play button and ribbon. Library, store, studio: committed — cloth fields own covers, spines and the "Continue reading" hero. State colours stay in chrome, always with a word or shape. | series bands (already removed) |
| Copy | Sentence case, short, warm: "Continue reading", "Making audio · 42%". | uppercase band words |

**Cloth swatches** are measured, not picked: each must hold On-Cloth text
at ≥ 4.5:1 and stay ≥ 3:1 against every one of the six reader grounds as
an edge. `theme-tokens.test.ts` (or a sibling) holds every row. A cover's
dominant colour is quantised and snapped to the nearest swatch at upload;
a book without a cover takes a swatch from a hash of its title.

**Storage:** one new nullable column, `books.cloth`, filled at upload and
backfilled for existing books. Additive only — older releases ignore it.

## 5. Surfaces, in build order (one PR each)

1. **Foundations.** Tokens (radii, shadow, fluid type scale, cloth set
   with contrast tests), `Sheet`, `lib/brand.ts` and the rename, the
   ribbon and endpaper components, `books.cloth` migration + backfill,
   remove blur.
2. **Reader and player.**
   - Desktop: the bar is laid on the text column's edges, not the
     window's — at 2504px, Contents and Aa sit beside the text.
   - Headband in the book's cloth along the top edge.
   - Ribbon as the place mark and "Back to the narration".
   - Panels and the expanded player card move onto `Sheet`.
   - **Phone: today's button placement is kept**; restyle only.
3. **Library.** Covers on a shared shelf line at one scale; a compact
   spine view for large shelves; ribbon on books in progress; "Continue
   reading" as the hero in its book's cloth. Opening a book: the cover
   grows into the page (view transition; none under reduced motion).
4. **Store and store book page.** Gutenberg books without cover art get a
   generated cloth binding (title, author, foil) instead of a blank tile.
5. **Studio.** On `Sheet`; amber for making, green for ready, each with
   its word.
6. **Settings, sign-in, logs.** Endpapers on sign-in; same grid and type
   throughout.
7. **Finish.** Design review against this spec, DESIGN.md rewritten from
   the build, tag `v3.0.0`, add it to `switch-release.yml` and RELEASES.md.

## 6. States and ranges

- Library: 0 books (endpapers + "Add an EPUB"), 1 book, ~200 books
  (spine view).
- Covers: missing art → title-hashed cloth.
- Long and non-Latin titles on spines and covers.
- Every state readable in greyscale, in all six themes.

## 7. Constraints

- Accessible-name contract (`Play`, `Pause`, `Seek`, `Previous passage`,
  `Next passage`, `Playback speed`, `#player-voice`) unchanged.
- Six reader themes plus Auto unchanged.
- Fonts self-hosted through `next/font`; no new paid dependency.
- No rendition, key or stored-format change: existing audio plays as
  before (see "audio survives updates").
- Additive-only schema, so `use-release.sh v2.0.0` stays safe.
