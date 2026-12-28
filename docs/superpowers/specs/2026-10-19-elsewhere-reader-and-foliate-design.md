# Elsewhere reader: the book's own formatting, two views

Combines step 2 of the Elsewhere design language
(`2026-10-14-elsewhere-design-language-design.md`) with the owner's foliate
brief of 2026-10-19. Supersedes step 2 of that spec. Steps 3–6 (library,
store, studio, settings) are unchanged and follow this.

The `feat/two-column-reader` branch is used for its logic only (how foliate
is vendored, how sections are fed to it, PDF text clustering). Nothing about
its design carries over.

## 1. What the owner asked for

1. Books keep **their own formatting** — the text formatting foliate shows —
   without hand-written extraction for each kind of tag.
2. **Two views.** *Scroll*, as today, on every device. *Pages* on anything
   larger than a phone: one spread of two columns, no crease, turned a page
   at a time.
3. A **page indicator** at the bottom centre in both views (under the middle
   of the spread in Pages). Hovering it opens a slider to jump; dragging
   shows the chapter and subheading under the thumb.
4. **Frosted round previous/next buttons** in Pages, Apple-style.
5. Word-by-word underline while speaking; Back to the narration, tap a
   passage to listen, and Contents all work in both views, smoothly.
6. The book takes **the reader's theme**, never a white page on a dark one.
7. **Every format foliate opens**: EPUB, MOBI/AZW3, FB2, CBZ, and PDF.
8. The **current-line control** on the right in both views.
9. **Zoomable images**: controls inside the image, bottom right, stacked
   vertically, shown on hover, with a reset.
10. **No repeated chapter titles.**
11. In Pages, the scroll wheel never turns the page; buttons and keys do.

## 2. Decisions

| # | Decision | Chosen | Rejected, and why |
|---|---|---|---|
| D1 | Where formatting comes from | **The book's own HTML and CSS**, kept per section at upload from foliate's parser, cleaned | Rebuilding formatting from our blocks: loses it; the owner explicitly does not want tag-by-tag extraction |
| D2 | Who renders | **Our page**, the book's CSS scoped to the reading column | foliate-view's iframe: every read-along feature (underline, marks, selection, cursor, tap-to-listen, find) would have to cross into it — what sank the other attempt |
| D3 | Read-along painting | **CSS Custom Highlight API** over text ranges | Wrapping sentences in spans: rewrites the book's DOM and can reflow it; breaks the Read Plane Never Moves rule on arbitrary HTML |
| D4 | Chunker | **Unchanged** | The "DOM-semantic chunker": the flaws it claims are deliberate trade-offs (headings get their own chunk so the voice does not run a title into prose), and re-chunking would orphan audio |
| D5 | Narration text | Derived from **the same HTML** by one text walker, used at upload and in the reader | A separate extraction: text and page could disagree, and offsets would drift |
| D6 | Existing books | **Keep rendering from their blocks**; an "Upgrade formatting" action re-reads the file and keeps the audio when the text matches | Re-ingesting automatically: the source files were never kept |
| D7 | Pages engine | **CSS columns** in our page, one chapter laid out at a time, a spread translated per turn | foliate's paginator: iframe-bound (D2) |
| D8 | Formats | EPUB, MOBI/AZW3, FB2 fully; **PDF in Beta**; CBZ readable, not narratable | Text-only: owner chose all |
| D9 | Blur | **Allowed, sparingly**: the page-turn buttons and controls that float over moving text | The old ban: owner lifted it |

## 3. Upload: one path for every format

foliate-js is vendored as native ES modules under `public/vendor/foliate/`
(the branch's `vendor-foliate.mjs` logic: it must keep `import.meta.url`
resolution for its loaders and the PDF.js worker), plus `pdfjs-dist`.

In the browser, at upload:

1. `makeBook(file)` opens any format. foliate gives metadata, the contents
   tree and sections.
2. For each section, `createDocument()` gives its DOM. A **cleaner** keeps
   the structure and drops anything active or remote: scripts, event
   handlers, forms, iframes, objects, external URLs (DOMPurify, with an
   allow-list). Image `src` is rewritten to the existing image route, which
   is already keyed by the book's own href.
3. The book's CSS is collected and **cleaned**: kept for alignment, indents,
   emphasis, small caps, relative spacing, lists, tables, poetry and drop
   caps; colours, backgrounds, page-level font families and absolute font
   sizes are removed, because the reader's theme and settings own those.
   `lib/epub/css.ts`'s heading recovery still runs on it.
4. **One text walker** (`lib/book/text-walk.ts`) turns the cleaned DOM into
   the canonical chapter text: block elements separated as today, hidden and
   unspoken content skipped. It is the only definition of where a character
   offset sits in a section.
5. That text feeds the **unchanged** `prepareChapter` → `chunkText`
   pipeline; blocks (for contents, notes, figures) are derived from the same
   walk.
6. Stored, additively: `chapters.html` (cleaned section HTML) and
   `books.css` (cleaned book CSS), both nullable. Null means "a book from
   before this", which renders from blocks.

Matter (front/body/back) comes from foliate's landmarks and contents, then
the existing heuristics.

**PDF (Beta):** sections are pages; text comes from PDF.js's text content,
clustered into paragraphs (the branch's clustering logic, reviewed). No
original HTML exists, so a PDF renders from blocks like an old book. When a
page yields almost no text (a scan), the book says so plainly rather than
narrating fragments.

**CBZ:** pages are images. Readable in both views; the Studio says comics
can't be narrated, and Generate is not offered.

The upload accepts `.epub .mobi .azw3 .fb2 .fbz .cbz .pdf`.

## 4. Reading: the book's HTML in our page

- **Scoping.** The book's CSS is applied inside the reading column only: its
  selectors are prefixed at upload, and an `@layer` order puts book CSS
  under the reader's overrides (face, size, leading, margins, alignment,
  theme colours), the same precedence foliate uses.
- **Theme.** The column always paints the reader's ground and ink; book
  colours never reach it (D9 of §2's cleaning). This is what keeps a white
  page off the dark themes.
- **Offsets → ranges.** Each rendered section builds a text-node index with
  the same walker as upload. A chunk's or mark's offsets resolve to a DOM
  `Range` in O(log n).
- **Painting** (CSS Highlight API): the narrated sentence (lightness, per
  the Reader's Hue Rule), the spoken word (underline), the reader's marks
  in five colours and two styles, and search hits. Nothing in the book's
  DOM is rewritten, so nothing reflows.
- **Interaction** works off ranges: tap a passage to listen (caret position
  → offset → chunk), selection → mark popover, notes, find-in-page.
- **Old books** render from blocks, as today, and gain the same painting.
- **No repeated titles.** The reader never adds a title above a section that
  has one. For block-rendered books, a leading heading that matches the
  chapter title (normalised: case, punctuation, numbering) suppresses the
  added one.
- **Images.** Every image opens zoom in place: drag to pan, pinch on touch;
  controls inside the image's bottom-right corner — zoom in, zoom out,
  reset, stacked vertically — shown on hover and focus, and on tap on
  touch screens.

## 5. The two views

**Scroll** — today's continuous page, on the book's HTML.

**Pages** (≥ md only; the setting is hidden on phones):

- One spread: two columns, a gutter and **no crease**, sized to the reading
  area between the bar and the foot band.
- One chapter is laid out at a time with CSS columns; turning past its last
  page lays out the next. A turn slides the spread (transform only;
  crossfade under reduced motion).
- **Turning:** the frosted round buttons at the spread's outer edges (shown
  by pointer proximity, always on touch), ←/→ and PageUp/PageDown, and a
  swipe on touch. The wheel does not turn pages.
- **Narration** turns the page when the spoken sentence leaves the spread,
  with the same slide.
- **Back to the narration, Contents, tap-to-listen** resolve to a range,
  then to its page; a jump of more than a spread dips and settles, the way
  Scroll's glide already does.
- **Keys:** in Pages, ←/→ turn pages and Shift+←/→ skip sentences. Scroll
  keeps today's keys (←/→ skip sentences while playing). `[`/`]` change
  chapter in both.

## 6. Chrome (Elsewhere, applied to the reader)

Laid out on the **reading column's edges** (the spread's, in Pages), never
the window's, so a 4K window composes like a phone.

- **Top:** the running head (title · chapter, Literata, sentence case) and,
  when shown, the bar: Library, Contents, Notes at the column's left edge;
  Aa, Audio at its right. A thin headband in the book's cloth on the top
  edge.
- **Foot band**, the same composition on every device:
  - **left** — the player pill (unchanged behaviour);
  - **centre** — the page indicator: "47 of 340". Within a laid-out chapter
    the numbers are exact; across the book they are counted from the
    current characters-per-page, so they stay steady as you read and
    recount when the type changes;
  - **right** — the current-line control ("Back to the narration") with the
    ribbon, shown only while the narration is off screen. On a phone it
    stacks above the menu button.
- **Page scrubber:** hovering (or tapping) the indicator raises a popover
  with a slider over the whole book; dragging shows the chapter and the
  nearest subheading under the thumb, and releasing jumps there.
- **Panels** (Contents, Notes, Aa, the expanded player) are the one Sheet
  surface from step 1. Contents marks your place with the ribbon. Aa gains
  the Scroll/Pages choice (≥ md).
- **Blur** only on the page-turn buttons and on controls floating over
  moving text.

## 7. Delivery (one PR each, in order)

1. **Upload through foliate.** Vendoring, the cleaner, the text walker,
   `chapters.html` + `books.css`, all formats except PDF. Existing books
   untouched.
2. **HTML reader + painting.** Scroll view on the book's HTML; the Highlight
   API for narration, marks, selection, find; offset↔range; no repeated
   titles; zoomable images. Old books gain the painting.
3. **Pages.** The spread, turning, keys, narration turns, jumps.
4. **Chrome.** Column-anchored bar, headband, foot band, page indicator and
   scrubber, current line on the right, Aa's view choice.
5. **PDF (Beta) and CBZ.**
6. **Upgrade formatting** for existing books: re-supply the file; if the
   new text produces the same chunks, the HTML is attached and every chunk
   id — and so all audio and marks — is kept; if not, nothing changes and
   the reader is told why.

Then steps 3–7 of the Elsewhere spec.

## 8. Constraints

- Audio survives: chunk text and ids of existing books never change; the
  chunker is untouched; Upgrade formatting attaches only on an exact match.
- Additive schema only (`chapters.html`, `books.css`), so `v2.0.0` stays
  switchable.
- Accessible-name contract and the six themes unchanged.
- New dependencies, both free: `pdfjs-dist`, `dompurify`. foliate-js is
  vendored, not installed.
- The CSS Highlight API ships in Chrome, Edge and Safari 17.2+; Firefox
  gained it in 2025. No fallback is planned beyond reading without the
  painting.
