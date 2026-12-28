# PDF: from Beta to a supported format

Owner's brief of 2026-11-10: turn the experimental PDF parsing into a full
capability, for the PDFs college students and corporate professionals use at
work. Content is extracted from the PDF and shown in the reader the app
already has, so a PDF looks and behaves like every other format.

## 1. What the owner asked for

1. PDFs that students and professionals actually carry: papers, textbook
   chapters, reports, filings, contracts, memos, exported slide decks.
2. **Extract, then reflow.** The existing reader shows the text. There is no
   page-image view of the PDF.
3. The library choice was left to this spec (pdfjs-dist was suggested).
4. Scanned PDFs (OCR) are **in the plan, after PDF loses its Beta tag**:
   first said to be later, then added the same day once the cost for a
   300-page book looked bearable (§6a).

## 2. Where it stands

`lib/pdf/layout.ts` (133 lines) sorts a page's glyph runs top to bottom,
splits paragraphs on line gaps and drops anything in the top or bottom 6% of
the page. `lib/pdf/open.ts` turns that into `blocks` of `p` and `h2` only.

What that costs a reader:

- A two-column page is read straight across both columns.
- A table is a run of loose words.
- Figures are dropped (`loadImage` returns null).
- Footnotes are read in the middle of the prose above them.
- No lists, bold, italic, links or sub-headings.
- A header that sits lower than 6% is narrated on every page; body text
  that sits higher is lost.
- A PDF with no outline is cut into "Pages 1–10", "Pages 11–20".
- A PDF emits no `html`, so it takes the blocks-only path through the
  reader instead of the one every other format uses.

## 3. Decisions

| # | Decision | Chosen | Rejected, and why |
|---|---|---|---|
| D1 | PDF engine | **pdfjs-dist** (Apache-2.0, already vendored at 6.3 through `scripts/vendor-foliate.mjs`) | **mupdf.js**: AGPL, so a paid Artifex licence or an open-sourced app. **Server ML** (Docling, Marker, MinerU): see D2. **In-browser layout models** (PP-DocLayout, DocLayout-YOLO): 75–210 MB to download; the YOLO one is AGPL |
| D2 | Where parsing runs | **In the browser**, as now | A server parser: the app says the file never leaves the reader's machine, and layout models are heavy CPU on the VPS. The extractor's output (§5.1) is the seam a server parser could later fill |
| D3 | What the extractor emits | **Plain semantic HTML per chapter**, fed through `cleanSection` → `walkSection` like any foliate format | More block kinds built by hand in `open.ts`: a second renderer path to keep in step with the first |
| D4 | Tagged PDFs | **Use the structure tree when it is trustworthy** (§5.3), geometry otherwise | Geometry only: throws away the headings, lists, tables and reading order that Word, Google Docs and InDesign already wrote down |
| D5 | Tables that cannot be rebuilt | **Shown as a picture of the region, skipped by the voice** | Best-effort text: a garbled table read aloud is the worst outcome here |
| D6 | Formulas | **Shown as a picture, not spoken** | Recovering MathML from glyph positions: unreliable without a model |
| D7 | Books already in libraries | **Untouched.** The new extractor runs on new uploads only | Re-extracting: changes the chunks, which orphans audio, marks and notes |
| D8 | The chunker, rendition keys, storage keys | **Unchanged** | — |
| D9 | Scanned PDFs | **OCR in the browser, as step 10**, after Beta comes off, behind a measurement gate (§6a). Until then, refused or skipped with today's notice | OCR before Beta comes off: it would hold a supported format hostage to the hardest case. A server OCR: D2 |
| D10 | Original page view | **None** | Owner's brief. Noted in §9 as the fallback this gives up |

D1, D2, D5, D6, D7 and D10 are this spec's calls, shown to the owner on
2026-11-10 and not objected to. That OCR is in the plan is the owner's;
its place and its gate (D9) are this spec's.

`pdf_oxide` (WASM, MIT/Apache, XY-cut reading order built in) is the one
alternative worth an hour against the corpus once §4 exists. Adopt it only
if it clearly beats §5.2 on reading order; its benchmarks are its own.

## 4. The corpus and the score (first, before any extractor work)

Every later step is judged by this. Without it, "better" is an opinion
about whichever PDF was opened last.

**Corpus.** The owner's own folder of 19 PDFs (given 2026-11-10), read
from `$PDF_CORPUS_DIR` or `corpus/pdfs/`. Nothing from it is committed:
the books are the owner's, as with the EPUB survey's `/corpus/`.

| Kind | In the folder |
|---|---|
| Two-column papers | 2 arXiv papers |
| Single-column papers | 3 arXiv papers (one maths-heavy, one with footnotes) |
| Two-column textbook | 1 medical textbook: tables, sidebars, 1,028 pages |
| Engineering and science textbooks | 3: matrices, display equations, tables, dash lists |
| Scan with an OCR text layer | 1 physics textbook, 497 pages, noisy text |
| Academic monographs | 2, with running heads and no outline |
| Programming book | 1, mostly code listings |
| Trade non-fiction and memoir | 5, plain prose, drop caps, chapter openers |
| Illustrated children's book | 1, a picture on every page |
| Web-printed textbook | 1, header and footer on every page, 1,540 pages, 98 MB |

**Not in the folder yet**, and wanted before the steps that need them:
a tagged PDF (none of the 19 is tagged, so §5.3 has nothing to be scored
on), a Word or Google Docs export, a slide deck, a contract or filing, and
a password-protected file.

**Expectations**, one small JSON per document under
`corpus/pdf/expect/` (git-ignored with the rest), written by hand from
rendered pages (`npm run pdf:score -- --render`), never from the
extraction they judge:

- `inOrder`: short snippets that must appear, in this order.
- `absent`: strings that must not appear (the running head with its page
  number, the arXiv watermark, a site's footer).
- `headings`: headings that must come out as headings; with
  `headingsComplete`, the whole list, which also gives precision.
- `starts`: snippets that must begin a paragraph of their own.
- `notes`: snippets that must be in a footnote's note, and not in the text.
- `tables`, `figures`, `footnotes`: counts, where known.

The first set covers two or three pages a document. It is enough to show
what is broken and too thin to prove a document right: each step adds
pages for the thing it fixes (a table page for step 7, a footnote page for
step 5).

**Score**, per document: share of `inOrder` snippets found; share of
adjacent pairs in the right order; occurrences of `absent` strings;
heading recall (and precision where the list is complete); counts.
`npm run pdf:score` (`scripts/pdf-score.mts`) prints the table, writes
`corpus/pdf/report.md`, and exits non-zero when a document falls under the
baseline kept by `--record`.

**Baseline, 2026-11-10**, the extractor as shipped in v0.9.1:

| | Result |
|---|---|
| Opens without error | 19 of 19 |
| Time | 6 s for the 1,028-page textbook; text extraction is not the cost |
| Reading order | 100% on 15 single-column documents; 78% and 86% on the two-column papers, 82% on the two-column textbook, 80% on the page of matrices and tables |
| Running heads and watermarks | leak in 10 of the 12 documents that have one |
| Headings | recognised in 2 of 13 documents that were given any |
| Tables, figures, footnotes, lists, code | none, by construction |
| Tagged | 0 of 19 |

So the order of §6 holds: columns and furniture first, then structure.

**After step 2** (21 PDFs; the owner added two):

| | Result |
|---|---|
| Reading order | 100% on 20 documents; 90% on one two-column paper, where a figure at the head of a column interrupts a sentence (step 6) |
| Running heads and watermarks | none left, in any of the 13 documents that have one |
| Paragraph starts (`starts`, new) | 100% on 6 of the 8 documents given any; the misses are a heading set in the size of its text and bold terms over bullets (step 3) |
| Plain prose taken for columns | 0 pages (it was 266 of 381 in one memoir until the gutter was judged by the line) |

The expectations did not catch that last fault: reading order still scored
100% while most pages of a memoir were being cut in two. What caught it was
counting, per document, the pages on which more than one column is found.
A sampled expectation shows what is broken where someone looked; a count
over every page shows what nobody looked at. Later steps want one of each.

**After step 3:**

| | Result |
|---|---|
| Headings recognised | 100% in all 16 documents given any (it was 2 of 13) |
| Paragraph starts | 100% in all 10 documents given any |
| Reading order, running heads | unchanged from step 2 |
| Lists, listings, bold and italic, sub- and superscripts, web links | present; counted per document in the score's cache, not yet scored against expectations |
| Time | 16 s for the 1,028-page textbook (6 s before): links are asked of every page |

The per-document counts again caught what the expectations could not: a
scan's text layer read as 378 listings and 18,000 sub- and superscripts, a
symbol font read as inline code, and one link laid over every page of a
book. Each is fixed and the scan has a regression test.

**After step 5:** 60 footnotes in five documents are given to the markers
that cite them, out of the text and opening as notes; the one given an
expectation (`notes`, new) passes. A footnote is taken only when the page
cites it and it reads as words: the first cut also took the scales under
sixty charts in each of two textbooks, small numbers at the foot of a
column. The browser check found a fault older than this work: a paper's
upload failed because a formula's unmapped glyphs arrive as NUL characters,
which the database refuses. Control characters are now dropped as runs are
read.

**After step 6:** reading order is 100% on all 21 documents: the sentence a
chart interrupted is joined across it. Pictures are found from each page's
drawing operations (11 s for the 1,540-page textbook), set in reading order
with their captions, and the words drawn over them left out of the text. In
a browser a paper's three figures were cut at 60–130 KB each. Two textbooks
reach the allowance of 300 pictures. A scan's page-wide image is not a
figure, and reading a scan's drawing decodes that image on every page (36 s
against 2 s), so a book whose first twelve pages are each under one is no
longer read for pictures.

**After step 6, vectors** (21 PDFs): reading order, headings, starts and
leaks are unchanged (100% throughout, no leaks). Figures found per document,
before and after: Guyton and Hall 117 to 300 (the allowance; 975 boxes
found), a statistics text 3 to 58, a paper's budget plots 0 to 12, building
physics 140 to 182; another paper's eight-panel heat-map figure is one
picture with one caption where it was eight. About 125,000 characters of axis labels and
scales are out of Guyton's text. Cost: 0.7 s of the 17 s it takes to open
Guyton. Sampled by eye (Guyton 72, 110, 152, 164, 229, 250, 379, 492, 835;
building physics 46, 174; a Julia book's table pages): the false positives
found were ruled tables drawn with heavy pens and two figures set edge to
edge in neighbouring columns that were joined into one; both are fixed and
each has a test. The rest of the pictures found were figures.

**After step 7** (21 PDFs): reading order, headings, starts and leaks are
unchanged (100% throughout, no leaks, nothing under its recorded baseline).
Tables and display equations are found per page and counted per document
(real tables rebuilt as `<table>`; tables and equations shown as pictures):

| | Tables | Table pictures | Equation pictures |
|---|--:|--:|--:|
| Gray's Anatomy (1,540 pp) | 153 | 2 | 0 |
| Guyton and Hall (1,028 pp) | 85 | 3 | 148 |
| Building physics (392 pp) | 207 | 8 | 1,018 |
| Close-Range Photogrammetry (852 pp) | 75 | 4 | 853 |
| Sentence Comprehension (250 pp) | 22 | 0 | 54 |
| Maths paper 2611.09929 (15 pp) | 0 | 0 | 150 |
| Numbered-equation paper 2611.10095 (56 pp) | 14 | 0 | 208 |

Time: Guyton 18.6 s (17 s before), Gray's 14 s, Close-Range 7 s; the rule
lines the tables are known by come from the drawing step 6 already reads.
Checked by eye on the pages in the brief: Guyton's Table 31-3 is rebuilt
(its subscripts kept), its Table 28-4 (formulas in cells) is one picture, the
paper's equation (2) and the matrices of building physics are one picture each
with the equation number out of the text, building physics' ruled tables are
rebuilt, and no listing, running head or two-column page was taken for a table
on the pages sampled (a list of dashes, an index and a justified page each were,
and each is now refused by a rule with a test).

*Photo pages.* A page with next to no text and a picture was taken for a
scan and left out, so a memoir's plates vanished (Can't Hurt Me lost 6 full-page
photographs, 27 pictures became 34 once they were kept). A page is a scan now
only when an image runs across the whole of it; a photograph set in the page's
margins is a figure, with whatever caption it has. A full-bleed plate, with no
margin, is still read as a scan and left out (a cover is one).

*Known residuals.* A table drawn tight (no rule, columns a word space apart)
can have two columns read as one; Guyton's longer unruled tables (Table 61-2)
are pictures, not tables; a chart whose only drawing is its axes is still read
as a table of its tick labels; chemical structures are not recognised; an
equation set flush at the left margin with no number is not told from prose.
Equations and unrebuilt tables have their own allowance of 1,500 pictures
(`MAX_TEXT_PICTURES`), so that a maths textbook does not spend the 300 that
figures use; building physics needs 1,018. Past it an equation is left out of
the book, neither shown nor read.

**After the flat-outline fix:** a Packt book's 151 bookmarks sit on one
level, so the depth rule had nothing coarser to stop at and every bookmark
was a chapter (141). When no level is coarse enough the numbering decides:
entries counting up from 1 are the chapters; the publisher's notes before
them are cut one by one for the opening-pages logic, the first other entry
begins an unnumbered first chapter, and an index or appendix after the last
is a part of its own. Julia is now its preface, the Rationale, ten numbered
chapters and the index (12 expected titles found); the other 20 documents
are unchanged. The publisher's own boilerplate (www.PacktPub.com, Why
subscribe?, Errata, Piracy, Customer support) joined the shared front-matter
titles. Seen in a browser (the 11 MB file was handed to the page from the dev
server, as the Chrome tool carries 10 MB): Opening pages, Preface, the
Rationale, ten chapters and the index. A preface's own parts (what the book
covers, errata, how to reach the publisher) are its sections, not chapters.

**After step 8, chapters and page targets** (21 PDFs, 8 given `chapters`
expectations written from the books' own contents pages, 3 given `pages`):
all pass; reading order, headings, starts and leaks unchanged (100%, no
leaks). Chapters per document, before and after: Guyton and Hall 619 to 87,
building physics 144 to 7 (its outline is a flattened list whose top level is the marker
"chintro" 130 times, so it is refused and the headings read), David King 28
ten-page runs to 16, Sentence Comprehension 26 to 11, Landau 50 to 16, an
arXiv paper with no outline 1 to 7, Gray's Anatomy 114 to 124, a day-trading
book 71 to 14. Julia's flat 151-entry outline goes 60 to 141 (the repair
finds entries that did not resolve); it is left as the outline lists it.

*What was decided about a 3,029-entry outline.* Guyton's 619 chapters were
one per outline entry that resolved, 1.7 pages each, a contents list of 619
lines. An outline is now cut at the deepest level where chapters average at
least four pages (the larger of 12 and pages/4 entries): Guyton is cut at
units and chapters (87, 11 pages each), its sections stay headings in the
text. Short documents are not held to it, so a paper's sections are its
chapters. This is this spec's call, for the owner to set.

*Outline.* Used when it resolves: an entry with no destination takes the
page of its earliest section; one whose bookmark leads past its own sections
(Gray's chapter bookmarks lead to the chapter's last page) begins at them;
one that lands mid-page begins at the paragraph that carries its title,
and what stood above it stays with the chapter before. A unit and its first
chapter sharing a page give it to the chapter whose heading is on it. Not
used when it has fewer than two usable entries, when a title is over 30% of
them, or when fewer than 70% could be placed. *Headings*, without one: chapter
numbers counting up with the title under them or beside them ("CHAPTER I"),
numbered headings counting up ("3 The Core Model"), then h1 (h2 beside a
lone title), each kept only where a chapter's worth of text follows, so a
contents list's headings are not chapters. *Page runs* only after those.

*Page targets.* Each page's first words are looked for in its part's text
after the previous page's, and the target is `page-<label>` at that offset:
inside a paragraph the layout joined across the page break where that is
where the page begins; a page with no words points where the next one does.
Labels are the PDF's `getPageLabels()` (a scan's empty ones count as none).
Each page's label is kept on the block it begins in (`Block.pages`, in the
chapter's existing `blocks` jsonb: no migration), and the page indicator's
popup gains a "Printed page" box for a book that has any: type `47`, `xii`
or `p. 47` and the reader goes there through the seam every `book:` link
uses (`goToPlace`), which now also waits for a chapter that is fetched
lazily to arrive instead of stopping at its top. A page that begins
mid-paragraph goes to that paragraph, and a page in the opening pages
(roman numerals, the copyright page) opens that folded sheet. Checked in a
browser on a no-outline book cut by its headings (David King: page 100 and
page 250, the second across eleven chapters) and on a book with printed
page labels (Elder's study guide: printed 100 is file page 104 and lands on
its first words; roman "iii" opens the opening pages; a page that does not
exist says so).
A bug found on the way: a chapter opener set in the shape of the
facing pages' running head ("2   Dependencies in Sentence Comprehension") was
deleted as furniture, so a book's chapter titles were missing from its text;
heads are now also compared by height.

This forces one structural rule: **the layout layer is pure**. It takes
page models in and gives structure out, with no DOM and no canvas, so it
runs under Node with pdfjs-dist's legacy build as well as in the browser.
Cropping a figure to a canvas is the only browser-only step, and it sits
outside the layout layer.

The corpus run is not part of CI (the PDFs are not in the repo). Unit tests follow
CLAUDE.md: one per decision the layout makes, on small hand-built page
models.

## 5. The extractor

### 5.1 Shape

```
file → pdf.js → PageModel[] → layout (pure) → DocModel → HTML per chapter
                                                      ↘ figure crops (canvas)
HTML → cleanSection → walkSection → Part { text, blocks, html, targets }
```

`PageModel`: page size and rotation; text runs with box, font name, size,
bold/italic (from the font's name and descriptor), and the marked-content id
they sit in; ruling lines and filled rectangles from the operator list;
image placements; link annotations.

`DocModel`: an ordered list of elements — heading (level), paragraph, list
item, table, figure (with caption), note, page break — each with the page
it came from and inline marks and links.

`DocModel` is the seam named in D2. Anything that can produce one can
replace everything to its left.

Pages are read one at a time and released (`page.cleanup()`), so a
500-page textbook does not hold 500 operator lists. Budget: a 500-page
text PDF opens in under a minute on a mid-range laptop, with the progress
bar moving throughout.

### 5.2 Geometry path (untagged PDFs)

In this order, each feeding the next:

1. **Lines and words** from runs: baseline clustering as now, with gap-based
   spaces, ligatures expanded, rotation applied.
2. **Running heads and feet** by repetition: a line whose text (digits
   normalised) recurs at the same position on most pages is furniture. Page
   numbers are the same test with digits wildcarded. This replaces the 6%
   band.
3. **Columns** by recursive whitespace cuts (XY-cut): find the widest empty
   vertical band, split, recurse; a full-width element (title, wide figure,
   wide table) breaks the columns above and below it.
4. **Blocks** within a column by line spacing, indent and font.
5. **Footnotes**: a block at the foot of a column or page in smaller type,
   often under a short rule, opening with a marker. Matched to the
   superscript marker in the body and emitted in the shape
   `lib/epub/notes.ts` already recognises, so they open as note popups and
   are not narrated inline.
6. **Headings** by ranking the document's font sizes and weights against its
   body size, into h1–h3. Numbered headings ("2.3 Methods") set the level
   when the type does not.
7. **Lists** from bullet or number markers with a hanging indent.
8. **Paragraph joining** across lines, columns and pages: a block ending
   without sentence punctuation, followed by one starting lowercase, is one
   paragraph. Hyphenation is undone as now.
9. **Marks and links**: bold and italic runs; link annotations mapped to the
   words under them, internal ones to `book:` targets.
10. **Figures and captions**: an image placement, or a cluster of vector
    drawing with no body text, plus the "Figure 3." block beside it.
11. **Tables**: a grid of ruling lines, or three or more rows of text
    aligned on the same column edges. Confident → `<table>`. Not confident
    → D5.
12. **References**: the bibliography is kept as a list. Skipping bracketed
    citations in narration is a narration setting, not an extraction step,
    and is out of scope here.

### 5.3 Tagged path

When the PDF is marked as tagged, read `getStructTree()` with
`getTextContent({ includeMarkedContent: true })` and map roles (H1–H6, P,
L/LI, Table/TR/TH/TD, Figure, Note, Link) straight to `DocModel`.

A structure tree is often junk — every element a `P`, or half the page
untagged. Trust it for a page only when it accounts for at least 90% of
that page's text characters and uses more than one role across the
document; otherwise that page takes §5.2. Step 2 of §5.2 still runs on
tagged pages, since few producers mark headers as artifacts.

### 5.4 Chapters and page numbers

Outline when it resolves; else h1 (or h2 when there is one h1) headings;
else page runs as today. Each original page start is emitted as a target
(`page-47`) in `Part.targets`, so a "go to page" control can be added to
the reader. That control is the last step and may be cut.

### 5.5 What a reader is told

The scanned-page notice stays. Password-protected files get their own plain
sentence. A page with a table or formula shown as a picture needs no
notice: the picture is the content.

## 6. Order of work

Each is its own PR and ships under the Beta tag, so PDFs improve release by
release.

1. Corpus, expectations, `pdf:score`, and the current extractor's baseline.
   **Done** (§4).
2. `PageModel`, lines, repeated heads and feet, columns (§5.2 steps 1–4, 8).
   **Done**: `lib/pdf/layout.ts`, `columns.ts`, `furniture.ts`. Text set
   sideways is dropped (a watermark, an axis label); sub- and superscripts
   stay on their line; a drop cap rejoins its word.
3. HTML emission through `walkSection`; headings, lists, marks, links
   (steps 6, 7, 9). **Done**: `lib/pdf/fonts.ts` (bold, italic, fixed-width
   and small capitals from a font's name), `structure.ts`, `html.ts`.
   Inline sub- and superscripts are set as such, which is the part of the
   formula problem that falls here; display equations stay in step 7.
   `cleanSection` is not used: the markup is written here, every word
   escaped, and the reader sanitises stored markup as it does any book's.
   Links inside the book are left out until pages are places (step 8).
   Not seen in a browser: a listing (`<pre>`), which is stored and drawn by
   the path EPUBs already use.
4. Tagged path (§5.3).
5. Footnotes (step 5). **Done** for a footnote cited on its own page. A
   footnote with no marker found (a title's, an author's address) stays in
   the text where it was printed, and one that runs on to the next page is
   not followed there.
6. Figures and captions (step 10), with crops stored as book images.
   **Done**: `lib/pdf/figures.ts` finds the boxes of images and records
   the page's drawn paths; `lib/pdf/vectors.ts` clusters those into charts
   and diagrams (below); `open.ts` cuts both from a drawn page at assembly.
   `MAX_FIGURES` (300) is this spec's guess at an allowance, for the owner
   to set.

   *What a vector figure is.* Paths drawn in ink (white and pale tints are
   paper, not drawing) that lie within 6 points of one another make a
   region. A region is a figure when it has a curve or a slanted line in it,
   or three or more filled blocks of different heights (bars), or, with
   anything in it that is not a rule, a "Figure N" caption just below. It is
   not one when it is only rules (a header rule, an underline, a table's
   grid, however heavy the pen), when it is most of the page, when a "Table
   N" caption sits by it and it has no curve, or when two or more lines of
   prose are inside it. The short lines within 14 points of the drawing
   (scales, axis titles) are its labels and are taken into the box and left
   out of the text; a caption, a heading (type 30% larger than the body) or
   a line over 45 characters never is. Panels within 20 points of each
   other with no prose between are one figure, unless each has a caption of
   its own. A region touching an image is joined with it, and so is one too
   small to be a figure (a colour bar, a key) within 20 points of a figure;
   alone, it is not one.

   *What it does not catch.* The labels of a chart that is a raster image
   (the axis numbers sit outside the image and are still read); a flowchart
   of text boxes on a pale tint (read as prose, which reads sensibly); a
   chart whose only drawing is rules and tints; a figure drawn as more than
   6,000 paths (a map). The axis title set sideways is not in the text
   (layout drops sideways runs) and may be just outside the crop.
7. Tables and the picture fallback (step 11, D5, D6). **Done**:
   `lib/pdf/regions.ts` (shared), `tables.ts`, `equations.ts`, run after
   the columns are told apart (and a table wider than a column on the whole
   page first, since the gutter would cut it). A table is rows of cells
   breaking at wide gaps, standing on common edges (or ruled), under the
   caption "Table N" if there is one; confident, it is a `<table>`, and
   otherwise a picture whose words leave the text. A display equation is a
   line set apart (indented or centred, or numbered at the margin), made of
   symbols, with the short lines stacked round it (fractions, limits,
   matrix rows); it is a picture, its number is dropped. Pictures of text are
   cut on a clear ground as PNG and marked `pdf-ink`, which the reader
   inverts on its dark themes (`--picture-ink` in `app/globals.css`);
   figures keep their white JPEG.
8. Chapters from headings; page targets (§5.4). **Done** (§4): `lib/pdf/chapters.ts`.
9. Drop Beta: copy in five locales, landing and format pages, README,
   PRODUCT.md, DESIGN.md, `BOOK_FORMATS_PHRASE`, `FormatNote`.
10. Scanned PDFs by OCR (§6a), after its measurement gate.

## 6a. Step 10: scanned PDFs

After step 9. A scanned page is a picture of text; OCR turns it into words
with boxes, which is a `PageModel` (§5.1). So the layout layer is reused
whole: columns, headings, footnotes and furniture are found the same way,
with font size taken from line height and no bold or italic.

**Engine:** `tesseract.js` (Apache-2.0), vendored and served from the app
like the voices, in workers. Rejected: scribe.js (AGPL); PaddleOCR on
onnxruntime-web (better on poor scans, but only community ports run in a
browser today, with no numbers behind them).

**What it should cost for a 300-page book.** None of these are measured in
a browser; they are estimates from native Tesseract figures and
tesseract.js's own notes, and the gate below exists because of that.

| | Estimate |
|---|---|
| One-time download | 5–15 MB (engine plus English data), cached after |
| Per page | 1–3 s to recognise, plus under 1 s to render at 200–300 dpi |
| 300 pages, laptop, 4 workers | about 3–8 minutes |
| 300 pages, phone | 15–30 minutes or more, with the tab open |
| Memory | a few hundred MB per worker; workers capped by device |

Beside narration, which already takes longer and already needs the tab
open, that is in keeping with the app.

**Gate, before any product work:** an hour's script that runs tesseract.js
over a 300-page scan on the owner's laptop and a phone, recording time,
peak memory and word accuracy against a text PDF of the same book. Go
ahead if the laptop finishes in under 10 minutes and the text is good
enough to listen to; otherwise this step stops and comes back to the owner.

**Behaviour:**

- Offered, not automatic: "This PDF is scanned. Reading its text takes
  about N minutes on this device." Mixed PDFs OCR only their scanned pages.
- Progress by page; cancellable; a closed tab loses the run (the upload is
  not resumable mid-OCR in the first cut).
- Pages are rendered and recognised a few at a time and released.
- Words under a confidence floor are kept but a page that is mostly
  low-confidence is left out and named in the notice, as scans are today.
- English only, matching the voices.
- The corpus gains three scans: a clean book scan, a skewed photocopy and
  a two-column paper.

Not attempted: handwriting, formulas, phone photographs of pages.

## 7. When Beta comes off

This spec's proposal; the owner sets the final bar.

- No text PDF in the corpus is refused or throws.
- Reading order: median 95% across the corpus, no document under 85%.
- No running head, foot or page number in the text of 9 documents in 10.
- Heading recall 80%.
- No table read aloud as loose words: rebuilt or pictured.
- The owner reads five PDFs of their own choosing and agrees.

## 8. Releases and compatibility

- **Schema:** none expected. `books.format` stays `'pdf'`; chapters gain
  `html` through columns that exist.
- **Browser storage:** none.
- **Audio:** the chunker and all keys are untouched (D8). Old PDF books keep
  their old text (D7).
- A PDF with `html` and `format: 'pdf'` is new. Step 3 must check the
  reader's html path, `FormatNote`, and that `upgradeFormatting` still
  refuses PDFs.
- Figure crops and long chapters go through the upload's existing limits
  (`MAX_IMAGE_BYTES`, the per-chapter size the upload can send, any cap on
  pictures per book). Steps 6 and 8 must check those against the corpus's
  most figure-heavy file before raising any of them.

## 9. Not in this work

- An original-page view. The source file is not kept, so a page the
  extractor gets wrong has no fallback. Keeping the PDF's bytes in the
  browser would allow that view and re-extraction; worth revisiting
  alongside step 10, where a wrong page is likelier.
- Speaking formulas; skipping citations in narration.
- Right-to-left and vertical scripts; fillable forms; comments and
  annotations other than links.
- Re-extracting books uploaded before this.

## 10. Left to the builder

- Thresholds inside §5.2 (gap ratios, repetition share, table confidence),
  tuned against the corpus.
- Whether layout runs in a worker. pdf.js already parses in one; move the
  layout there only if the main thread stutters on the corpus's largest
  file.
- Figure crop format and scale, within `MAX_IMAGE_BYTES`.
- File layout under `lib/pdf/`.
