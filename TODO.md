# TODO

Open work, by area. Pick anything here; if it touches the chunker, rendition
keys or stored audio, open an issue first, because those are a compatibility
contract (see [docs/chunking.md](docs/chunking.md)). Delete an item when it
is done and verified; the git log is the history.

Security problems do not go here. Report them as [SECURITY.md](SECURITY.md)
describes.

## Translations

- [ ] **Dates left in English.** `LEGAL.updated` ("24 November 2026") prints
      as is on the legal pages in every language; format it per locale.
- [ ] **English text still outside the catalogs** (found while extracting
      the languages; each is a sentence built in `lib/` or on the server and
      printed as is): `lib/billing/cleanup-message.ts`, `lib/limits.ts`
      refusals, `lib/capability` (`assess` headline and reasons),
      `lib/audio/moves.ts` and `delete-audio.ts` outcome messages,
      `lib/synthesis/run-controller.ts` (`endingMessage`), `lib/book/formats.ts`
      (`bookSizeProblem`), `lib/gutenberg/store-shelves.ts` titles. Return a
      code and let the component word it, as `useMp3Export` now does.

## Reader and player

- [ ] **A followed link does not flash in a book shown in its own markup.**
      `landExactly` in `lib/reader/places.ts` glides to the place and returns;
      only the block view sets `data-flash`. EPUB, MOBI, AZW3 and FB2 books
      give no mark of where the link landed.
- [ ] Julia listings in PDFs stay plain: highlight.js's common bundle has no Julia and auto-detection on a few lines of it guesses cpp, lua or css at relevance 1-6, so the floor in `lib/reader/code-highlight.ts` (`MIN_RELEVANCE = 5`) rightly rejects most of them. Colouring works (checked live with the floor at 0, in Paper, Night, Ink and Lamplight). To colour them, register `highlight.js/lib/languages/julia` and detect it by a `using`/`end`/`function` pattern, or have the PDF extractor name the language; the same goes for any language outside the bundle.
- [ ] **Play from the reader's word, not the passage start.** A reading save
      keeps the word (`playback_positions.char_offset`), but Play still starts
      at second 0 of the passage (`player.setPosition(chunkIndex, 0)` in
      `hooks/useKeepReadingPlace.ts`). Map the word to its sentence's start in
      the timeline and seek there. Until then a read-then-listen handoff is up
      to a passage (150 to 250 words) early.
- [ ] **The saved word is found by hit-testing a point near the top of the
      page** (`firstVisiblePoint` in `lib/reader/visible-chunk.ts`). Anything
      floating over that point (a selection popover, a sheet) makes it fall
      back to the passage start. The views already find a word by geometry
      (`lib/reader/page-anchor.ts`); use that for the save too.
- [ ] **The page counter ("84 of 462") is wrong and drifts.** Seen on the VPS after #357 (lazy chapters), Pages view, desktop: the same spot in Pride and Prejudice read 78/462, 84/462, 88/473 and 82/439 on different loads, and three page turns in Alice went from 1 of 84 to 9 of 80. The chapter is always right; the number and total are not. Likely the total/offset is estimated from the chapters loaded so far, which now differ per open. Fix by counting from the whole book's chapter lengths (`chars` per chapter is already sent), not from rendered text. Not checked whether it drifted before #357.
- [ ] **A link in a table cell with formatting inside it is still dead.**
      Only a link whose words are one plain text node gets an offset for
      clicks (`tableWords` in `lib/epub/html-to-text.ts`); `<a><i>x</i></a>`
      in a table cell has a link range but a click on it finds none.
      Gutenberg contents tables are all plain, so nothing seen so far.
- [ ] **Build the page-turn copies ahead of time.** `pageTurn()` clones the
      chapter (flat copy, lying-back slice, `stay` in a spread) inside the
      first `pointermove`; on a long chapter that is a hitch on an iPhone.
      Build them when idle after each page change, and trim the copies to
      the columns around the page.
- [ ] Smaller page-turn leftovers: the page counter and turn buttons flicker
      during a cancelled drag (`apply(next)` at drag start publishes the
      position; publish it on landing); the ResizeObserver in `Pages.tsx`
      only watches the first chapter; a placeholder previous chapter curls
      in as a blank page; a picture in the copies may decode late in Safari.

## Library, uploads and the Store

- [ ] A sentence with a formula in it, after an equation, is shown as a picture and not read. "By definition, λm(ℓ) = (1/m) Σ |Bℓ(ζm)|, hence" in 2611.09929 (page 7, below equation (21)) has an equals sign and a Greek letter, so `equationish` takes it for a labelled equation, and the sum's limit rows above it leave a clipped sliver at the foot of (21)'s picture. A rule that treats every paragraph-indented line as prose broke real displays in the building-physics and Guyton books ("From A1 to A2: ΦR,12 = …", labels inside fractions), so it needs a better test than indent; try the corpus diff (`npm run pdf:score`) before and after.
- [ ] A display equation so wide that its number sits close to it is still read as prose. Equation (24) of arXiv 2611.09929 (page 9: "(24) n∥Kn∥1 ≤ q∥Kq∥1 + …") keeps its number and symbols in the text: the number-and-gap rule in `withoutFusedNumber` (`lib/pdf/equations.ts`) needs `NUMBER_GAP` line heights between number and formula, and here the formula starts almost at the margin. Check by `corpus/pdf/dump/2611-09929v1-*.txt`; also look at the corpus `Tables` score for 2611.09896v1, which reads 0/2 against a recorded 2/2 and is not from this change, then record a new baseline (`npm run pdf:score -- --record`) once both are settled.
- [ ] Ligature glyphs with no Unicode (`lib/pdf/glyphs.ts`) are read back from the book's own words plus a short list of common ones. A word in neither (a rare name with "fi" in it) loses the glyph, as before, and a word cut between two styled spans is settled by the private-use code alone. If a book shows either, the font's glyph names (not exposed by PDF.js's main-thread font object) or a larger word list are the next step. Found with Empire of the Sikhs.
- [ ] **Take PDF out of Beta.** The Beta label is gone from the app (0.12.1);
      what is left is below. The design is
      `docs/superpowers/specs/2026-11-10-pdf-parsing-design.md`. Steps 1, 2,
      3, 5, 6 and 8 (chapters, page targets, a "Printed page" control) are done: `PDF_CORPUS_DIR=<folder of PDFs> npm
      run pdf:score` scores the extractor against 21 PDFs (expectations and
      baseline live in the git-ignored `corpus/pdf/`); columns, running heads
      and broken paragraphs are read properly; a PDF is written as HTML with
      headings, lists, listings, bold and italic, sub- and superscripts and
      web links; footnotes open as notes; and pictures that are images are
      cut from their pages and shown with their captions, and so are charts
      and diagrams drawn as paths (`lib/pdf/vectors.ts`), with their labels
      kept out of the narration. What vectors do not catch is in the spec
      (§6, step 6): a raster chart's axis labels, a flowchart of text
      boxes on a tint, a rotated axis title in the crop. Step 4 (tagged PDFs) waits on a tagged PDF in the example
      folder. Step 7, tables and display equations, is done: ruled and
      aligned tables are real tables, and what cannot be rebuilt, and every
      display equation, is a picture (residuals in the spec, §4). Step 10 is OCR for scanned PDFs (tesseract.js
      in the browser), which first needs its timing measured on a 300-page
      scan.
- [ ] **"Printed page" lands on the block, not the word.** A page that begins
      in the middle of a paragraph the layout joined across the break jumps
      to that paragraph's start (the block stores which pages begin in it).
      Exact to the word would need page markers in the stored markup. A page
      in the opening pages (roman numerals, copyright, contents) opens that
      sheet but not the row it is in.
- [ ] **PDF outlines that are flat and fine (Julia: 141 chapters of two
      pages; The Subtle Art: 50).** A flat outline cannot be cut by depth.
      Possible: when it is over the cap, keep only entries numbered
      "N."/"Chapter N" that count up, and let the rest be sections.
- [ ] **A no-outline PDF whose chapter openers are pictures** (a title set
      as an image) has no heading to cut at and falls back to ten-page runs.
- [ ] **Sweep abandoned uploads.** An upload that fails after the client's
      retries, with the cleanup delete's retries failing too (a long outage) or
      the tab closed, leaves a book in `uploaded`/`parsing` (resumable by re-adding
      the same file, but it sits in the Library until then). Add a step to
      `scripts/sweep.sh` / `storage-sweep.mts` that deletes books still in
      those states after ~6 hours via `deleteBook`, then re-run `setup.sh` on
      the box if the cron changes. Consider hiding unfinished books from
      `listBooks` meanwhile.
- [ ] **An interrupted add strands a book on "Preparing".** Adding from the Store downloads the EPUB and uploads it from the browser; leaving the page mid-add (about 35 s on the VPS, gutenberg.org is slow) leaves a row with status `uploaded` and 0 chunks that nothing resumes, and the Store page then says "In your Library" so the Add button is gone. Needs either a resume on the library card or a sweep that retries/removes rows stuck in `uploaded`.

## Narration

- [ ] **Poems a book sets in `<pre>` are never read aloud.** Project
      Gutenberg does this ("If—" and 38 others in *Rewards and Fairies*).
      They now read as text, but `htmlToText` still marks them `code`, which
      `lib/text/prepare.ts` leaves unspoken. Fixing it changes the chunker,
      so it needs your say first; `isVerse` in `lib/reader/code-highlight.ts`
      can tell them apart, and books already uploaded keep their chunks.
- [ ] **A paragraph break between two passages gets no added pause.** Piper
      and Supertonic add 600 ms where a passage has a blank line inside it,
      but a passage that ends at a paragraph has an empty tail, so the last
      sentence gets 0 ms (`pauseAfterMs`, `lib/adapters/tts/piper.ts` and
      `supertonic.ts`; `chunkText` cuts at paragraph ends from 150 words).
      Seen by running `chunkText` on sample text on 5 December, not by
      listening. Changing it changes rendition audio, so it needs the owner.
- [ ] **A non-English book read by an English voice still gets the English
      rules.** They are skipped by the voice's language (`speaksEnglish`,
      `lib/adapters/tts/engines.ts`), not the book's. This happens for a book
      with older audio in an English voice, or in a language with no voice.
- [ ] **Two English rules misfire.** "CHAPTER I AM HERE" becomes "CHAPTER One
      am HERE", and "the loss of lives in the war" is respelt "livz"
      (`lib/adapters/normalizer/rules.ts`).
- [ ] **Supertonic in other languages.** The model speaks 31 languages but the app asks it for English only (`preprocessText` in `supertonic-text.ts` and the worker pass `en`), so its ten voices are hidden for books Piper covers in another language. Wiring the book's language through, and listening to the result, would let them join those pickers.
- [ ] **"Generates on: Processor (WASM)"** in the Audio Studio's device list is English in every language (`LOCAL_BACKEND_LABEL`); only the new "Graphics card (WebGPU)" is translated.
- [ ] **Narration rules: what is still left to eSpeak.** Not covered by the
      rewrite in `lib/adapters/normalizer/`: heteronyms beyond the dozen in
      `RESPELLINGS` ("I read it yesterday", "content", "contract" as a verb),
      European decimals ("2,5"), "10k"/"4K" (said "ten kay", which is right
      for a race and a screen but not for money without a symbol), and the
      Kokoro path, which phonemizes differently and was not swept. Sweep new
      cases with `scripts/narration-say.mts` before adding a rule.
- [ ] **A root or a power can sound like a different formula.**
      `lib/epub/math-speech.ts` says "the square root of a plus b" for both
      √a + b and √(a + b) at the end of a formula, and "e to the power of x
      plus 1" for both e^x + 1 and e^(x+1). A one-symbol root or exponent
      with more after it, or a long one at the end, needs a wording that
      tells them apart. Seen by running the code on 30 November.
- [ ] **Spoken formulas are English in every language.** `speakMath` takes no
      language, so a French book's formula is worded in English.
- [ ] **Spoken formulas stop at EPUB MathML.** In a PDF, a display equation
      that is detected (`lib/pdf/equations.ts`) is shown as a picture and not
      read, and other maths is read symbol by symbol. A formula an EPUB ships
      as a picture is not read at all, alt text included.
      A book uploaded before `feat/spoken-formulas` keeps its old reading until
      it is uploaded again, by design: its audio was cut from those words.
- [ ] **Opening and closing pages still missed (found on the 21-PDF corpus,
      `PDF_CORPUS_DIR=... npm run pdf:score`).** The reader can now set where
      narration starts and ends (Audio Studio, Opening pages), but detection
      still gets these wrong: a Contents that follows a Preface stays body
      (Close-Range Photogrammetry; matter is a run at each end, so it cannot be
      front); an acknowledgments page that spills over a second page stays in the
      last chapter (Can't Hurt Me); a "References" outline entry that begins
      mid-page takes the previous chapter's last lines with it (arXiv
      2611.09929); title, praise and contents pages of a no-outline PDF whose
      first page is prose-like (David/Caleb, Sentence Comprehension); OCR'd
      books (Statistical Physics) get no index detected; every title list is
      English only, so a French or German book gets title detection from none.
      Test by running the corpus and reading the `front`/`back` rows.

## Landing, design and chrome

- [ ] **The home page's formula sample is not what the reader says.**
      `messages/*/landing.json` quotes "x equals minus b, plus or minus the
      square root of b squared minus four a c, all over two a"; the reader
      says "x equals the fraction with numerator negative b plus or minus
      ..., and denominator 2 a". Make the sample match, or the reader.
- [ ] **Align the format pages' FAQ with the home FAQ's new answers.** The
      home FAQ now says each fact once (offline, where things live, phone and
      car, why the free plan has narration). The per-format FAQs in
      `messages/en/landing.json` under `formatPage` (for example "Can I listen
      on my phone or in the car?" and "Why is narration free?", also in
      `/llms-full.txt`) still carry the older overlapping wording, in all five
      languages.
- [ ] **Liquid Glass: finish the Apple Books menu and the landing.** The
      phone menu is stacked glass capsules; Apple's also has a footer row of
      four icon pills (share, lock, bookmark...) and a Contents row that fills
      with reading progress. The landing page keeps its own warm dark palette
      (`components/landing/v5/landing.css`) and its own `.lp-btn` gloss rather
      than the glass. A bordered control with no height class (a multi-line
      row) stays a rectangle. See DESIGN.md "Known gaps".
- [ ] **Elsewhere pages: `/store`, `/welcome` and the signed-in
      `LegalFooter` still wear the old chrome.** `/pricing` has moved.
      `components/site/PageShell.tsx` is the frame to move them into;
      `LandingNav` is unused now and can go with its tests.
- [ ] **Landing: delete the v4 sections.** `app/page.tsx` no longer renders
      `components/landing/{hero,features,compare,shelf,stage,notes}`,
      `LandingNav`, `LandingFooterCta` or `LandingFormats`. Remove them with
      their tests once the new page has settled (`LandingFaq` and
      `faq-content.ts` are still used for the FAQ data).

## Infrastructure and security

- [ ] **Enforce the full CSP.** It ships report-only
      (`Content-Security-Policy-Report-Only`, `next.config.ts`). Before
      renaming it to `Content-Security-Policy`, watch the Chrome console
      with DevTools open while: generating a chapter (Piper model download
      from huggingface.co and its CDN hosts, blob workers, the MP3
      encoder), signing in (Turnstile), and opening checkout once it
      ships (Paddle). Anything reported goes into the policy first.
- [ ] **Drop `'unsafe-inline'` from `script-src`.** Needs a per-request
      nonce for Next's inline bootstrap and the theme-init script in
      `app/layout.tsx`; until then the policy mostly blocks other origins,
      not injected inline script.
