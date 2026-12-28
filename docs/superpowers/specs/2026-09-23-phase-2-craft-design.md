# Phase 2, the craft: design

**Status:** approved 2026-09-23. Supersedes §5 of
`docs/superpowers/specs/2026-09-22-uiux-pass-design.md` (phase 2), which
was specced but never planned or started. Phase 1 of that spec — the
landing page and the first-run shelf — shipped as #57, #58 and #59.

**Where the additions came from.** Two Figma files, "EPUB Desktop" and
"EPUB Mobile", reviewed on 2026-09-23. They are generated mockups of a
product called "Marginalia" and are **not** a source of truth: they
invent features (M4B and BibTeX export, voice personas, "154 WPM
cadence"), and several of their claims are false for this app. What
survives here is the handful of ideas that fit the product and its
architecture. Nothing in this spec should be traced back to the Figma
for detail; this document is the whole instruction.

Read before starting: `PRODUCT.md`, `DESIGN.md`, `CLAUDE.md`,
`docs/product-brief.md`.

---

## 1. The constraint that shapes all of it

**Audio lives in the browser that generated it.** On a
`AUDIO_STORAGE=browser` deployment every rendition's `storage_key` is
null; the bytes sit in that browser's IndexedDB. The server knows a
chunk *was* generated, not whether the device asking is the one holding
it. Consequences, each of which recurs below:

- Anything that says "this has audio" must be computed **in the
  browser**, from `useLocalTimeline()` (`hooks/useLocalTimeline.ts`),
  which overlays what this browser holds onto the manifest. Never from
  a server query alone.
- A phone usually has the text, the marks and the position, but no
  audio. Every feature here must be useful without audio, and must say
  so plainly where audio is what it needs.
- Server-rendered surfaces (the shelf) cannot report generation
  progress. Do not try.

---

## 2. What exists today (verified 2026-09-23, `main` at `9416bf3`)

| Area | Exists | Missing |
|---|---|---|
| First run | `components/synthesis/DeviceNotice.tsx` measures GPU, origin storage headroom and memory **before** the download (`lib/capability`), and is silent when the device is fine — deliberately. `SynthesisPanel` states the 326MB and draws a separate model-download bar. | Hearing a voice before committing to hours of it. Knowing whether this browser already holds the model. |
| Marks | `highlights` table: `colour` (5), `style` (highlight / underline), `note` (≤2000). `lib/reader/highlights.ts`, `/api/marks`, `hooks/useMarks.ts`, `components/reader/MarkPopover.tsx`. Rendered spans carry `data-mark={id}` (`ReaderPane.tsx`). Included in the account export. | Any way to find a mark again. Notes are write-only. |
| Seeking to text | `ReaderWithHighlight.tsx` turns a character offset into a time with `elapsedMsForChar` (`lib/player/highlight.ts`), then `setPosition(chunkIndex, ms)` and `play()` from `usePlayerStore`. Exact, not estimated. | — reused as-is by Listen. |
| Chapter nav | `components/reader/ChapterNav.tsx`: depth-aware list, marks the chapter being narrated via `chapterAt(starts, chunkIndex)`. Rendered `hidden md:block` in `app/books/[id]/page.tsx`. | Any audio state per chapter. **No chapter list at all below `md`.** |
| Timeline | `TimelineSlot` carries `chapterId`, `durationMs`, `generated`, `failed`. Ungenerated slots carry an **estimated** duration (`MS_PER_CHAR`). `chapterRemainingMs` exists. | — |
| Reading type | Body `READER_BODY_REM = 1.1875`, leading 1.75, headings `READER_HEADING_REM = { h1: 2.125, h2: 1.625, h3: 1.3125 }`, all hard-coded in `ReaderPane.tsx`. A test holds headings above body. `useChunkBars` re-measures on `ResizeObserver`. | Any control. |
| Settings | `user_settings`: API key columns, plus `default_voice`, `default_speed`, `default_provider`, which **nothing reads**. `/settings` reachable from the gear in `TopBand`. Theme is `localStorage` + a pre-paint script in `app/layout.tsx`. | A reason for the table to have rows. |
| Shelf | `BookCard`: 2:3 cover, whole card is one `<Link>`, top band = state word, bottom band = "Continue — chapter, N min left" from `positionsForShelf` (which already selects `chunkIndex`). Delete is a sibling of the link because a button inside an anchor is invalid. | How far through. A finished state. |
| End of book | `useAudiobookPlayer.ts` `ended` handler: `next === null` → `pause()`. Silence. | Everything in §3.5. |

---

## 3. The five branches

Independent in intent, but **merge in this order** — 2 creates a
component 3 reuses, and 4 and 5 both migrate the schema. Each is its own
branch, PR and merge per `CLAUDE.md`.

### 3.1 `feat/voice-audition` — the engine setup

**Voice clips.** **Kokoro only**: 28 voices, one committed clip each at
`public/voices/kokoro/<voiceId>.mp3`, ~3s, 64 kbps mono, ~700KB total.
Gemini gets none — its clips would have to be made through the paid
Gemini API, and the owner is not spending on APIs (decided 2026-09-23;
this reverses the earlier spec's 58). The line is **prose from
`public/sample/`** (the Andersen text), not a pangram — you are choosing
a narrator for hours of prose, and a pangram says nothing about commas,
long clauses or dialogue.

**One audition button beside the selector**, not one per voice (decided
2026-09-23). `VoiceSelector` renders a native `<select>`, and a button
cannot live inside an `<option>`; a control per voice would mean
replacing the select with a hand-built listbox, which loses the phone's
native wheel picker — and choosing a voice is the one part of generation
a phone can take part in. The button auditions the **currently selected**
voice, has a real accessible name ("Hear Sarah"), uses one reused
`<audio>` element, and shows a pressed/playing state that is not colour
alone. A missing file renders no button at all — a deployment without the
clips is valid, and so is every Gemini voice.

`docs/voice-samples.md`, mirroring `docs/sample-book.md`: the clips are
made headlessly, by `scripts/make-voice-samples.mts`, which imports the
app's own model id, backend selection, voice list and encoder rather
than restating them, so the clips sound like what a reader is actually
given. `docs/voice-samples.md` records how to run it and what to check.
Ship the control, the doc and all 28 clips.

**Model already here.** transformers.js caches the model in the Cache
API under `transformers-cache` (confirmed in the bundled
`@huggingface/transformers`). Add `lib/model-cache.ts` (`lib/capability.ts`
is a file, not a directory): `modelCached(): Promise<boolean>` — opens
that cache and looks for any request URL containing `KOKORO_MODEL_ID`
(`lib/adapters/tts/kokoro-backend.ts`) and `.onnx`. Returns false wherever `caches` is undefined or throws.
When true, `SynthesisPanel` replaces "The voice model is a 326MB
download the first time, cached afterwards" with "The voice model is
already on this device." Everything else in that paragraph stays.

**Copy correction.** `SynthesisPanel` currently says audio is generated
"and the text never leaves your browser". False: the book's text is
stored in Postgres. Replace with "the text is never sent to a voice
service". The same overclaim is in `docs/going-public.md` ("The text
never leaves the machine … architecturally true") — correct it there
too. `app/privacy/page.tsx` already knows the claim is false (see its
header comment); it is the reference for the accurate wording.
`docs/product-brief.md` says the **audio** never leaves the machine,
which is true on a browser-storage deployment; leave it.

**Not changed:** `DeviceNotice` stays silent when the device is fine.
That is a recorded decision ("a notice that appears every time says
nothing"), not an omission.

**Verify:** `VoiceSelector` and `SynthesisPanel` tests, `npm run
typecheck`. One test for `modelCached` against a stubbed `caches`: true
with a matching key, false with none, false when `caches.open` throws.

### 3.2 `feat/marks-index` — notes

**Entry.** A **Notes** button in the book page's `TopBand` children
slot (beside `HeadGenerate`), labelled with the count: "Notes · 12".
Hidden when there are no marks. Same control at every width.

**`components/chrome/Sheet.tsx`, new, shared.** A side sheet built on
the native `<dialog>` with `showModal()`: Esc closes, focus is trapped
and restored, the page behind is inert, all for free. Right-hand on
`md`+, full-height bottom sheet below. Props: `open`, `onClose`,
`title`, `children`. Flat per the Flat Material Rule — no blur, a rule
line, not a shadow stack. §3.3 reuses it; build it generically.

**The list** (`components/reader/MarksIndex.tsx`). Every mark in
**reading order** — chunk index, then `start` — not creation order,
which is what `listMarks` returns; sort client-side. Grouped under the
chapter title. Each entry: the marked text (sliced from the chunk's
`rawText`), the note if any, and the colour as **swatch + name**
("Yellow"), since the colour is never the only carrier.

**Filter.** A row of chips, one per colour that has marks, each with
its name and count ("Pink 4"), plus "All". `aria-pressed`. Local state
only.

**Jump.** Closes the sheet, releases follow mode
(`useReaderStore.setFollowing(false)`, exactly as `ChapterNav` does),
and scrolls `[data-mark="<id>"]` into view with a brief focus ring so
the eye finds it. Works with no audio.

**Listen.** Seeks to the mark's first character and plays, through the
**same** path chunk bars use: `elapsedMsForChar(sentenceOffsets, start,
durationMs)` → `setPosition` → `play`. Extract that sequence out of
`ReaderWithHighlight` into one shared function rather than copying it —
two copies of the text-to-time map is how the reader and the voice
drift apart (Product Principle 1). When the chunk has no audio **in this
browser** (`!slot.generated` in `useLocalTimeline`), Listen is disabled
with the reason in its accessible description: "No audio for this
passage on this device."

It plays **on**, from the mark. It does not stop at the mark's end —
decided: a stop point is new player state in the most fragile code in
the app, for little gain.

**Export.** "Export notes (.md)" downloads
`<book-title>-notes.md`, built client-side from the same list:

```markdown
# <Title> — <Author>

## <Chapter title>

> <marked text>

<note, if any>
```

Derive the filename from `exportFilename` in `lib/audio/export.ts`
(swap its extension); do not invent a second slug rule. No clipboard, no third-party sync
(Readwise etc. — `PRODUCT.md` forbids new third-party dependencies).

**Data.** The page already loads `listMarks` for the reader. Pass the
same array; no new query, no new route. Marks made or deleted during
the session must appear in the index — read them from `useMarks`'
state, not the server snapshot.

**Verify:** new tests for the ordering (a mark created later but earlier
in the book lists first), the Listen-disabled decision, and the
Markdown output. `npm run typecheck`.

### 3.3 `feat/chapter-readiness` — chapter status, and contents on phones

**The panel line** (unchanged from the earlier spec). `SynthesisPanel`
prints what is playable in the book's own terms:

> Letters 1–3 voiced · 42 min ready to play

"Voiced" means every narrated chunk of that chapter is `generated` in
the local timeline. Minutes sum **only generated slots** — ungenerated
slots carry estimates, and an estimate printed as fact is a lie. A run
of consecutive ready chapters collapses to a range; otherwise the count
("5 chapters voiced"). Updates live as the run proceeds. Add the
wake-lock sentence, which is already true and never said.

**No ETA.** No estimator exists, the rate varies by machine, and a wrong
number would be on screen for the whole twenty minutes someone watches.

**Per-chapter state in `ChapterNav`.** A pure function in
`lib/reader/chapter-readiness.ts`:
`chapterAudio(timeline, chapterIds): Map<chapterId, 'none' | 'partial' | 'ready'>`.
Chapters with no narrated chunks (front matter) are absent from the map
and show nothing. Each row gets a small mark at its end, a **shape plus
a visually-hidden word**: empty ring = none, half = partial, filled =
ready. Not colour alone.

The chapter being narrated additionally gets a hairline under its title
showing progress through it: `1 − chapterRemainingMs / chapterTotalMs`,
using the existing `chapterRemainingMs`. Only on the active row.

**No read ticks** — decided. The saved position is one pointer; ticking
every chapter before it would call chapters "read" that a reader skipped.

**Contents on phones.** Below `md`, a **Contents** button in the book
page's `TopBand` opens the §3.2 `Sheet` containing the same `ChapterNav`
(same marks, same active row). Choosing a chapter closes the sheet.
`ChapterNav` must not assume it is the sticky sidebar — lift the
`sticky`/`max-h` classes to the `<aside>` in the page, so the component
is placement-neutral.

**Verify:** tests for `chapterAudio` (a chapter with one failed chunk is
partial, not ready) and for the panel line's minutes ignoring estimates.
`ChapterNav` and `SynthesisPanel` tests. `npm run typecheck`.

### 3.4 `feat/reading-settings` — size, face, spacing

**Schema.** Add to `user_settings` (pure adds, one `drizzle-kit
generate`, no rename prompt):

| Column | Type | Values | Default |
|---|---|---|---|
| `reading_size` | text | `small` \| `standard` \| `large` | `standard` |
| `reading_face` | text | `literata` \| `hyperlegible` | `literata` |
| `reading_leading` | text | `standard` \| `loose` | `standard` |

Apply to **both** `DATABASE_URL` and `DATABASE_URL_TEST`.

**Values.** Size: `small` 1.0625rem, `standard` 1.1875rem (today),
`large` 1.375rem. Leading: `standard` 1.75, `loose` 2.0.

**The trap.** `READER_HEADING_REM.h3` is 1.3125rem. At `large` the body
would be 1.375rem — the h3 would be *smaller than its prose*, the exact
bug The Heading Outranks Its Prose Rule was written after. So headings
become **multiples of the body size**, not fixed rems: express
`READER_HEADING_REM` as ratios of `READER_BODY_REM` (h1 ≈ 1.789, h2 ≈
1.368, h3 ≈ 1.105) and render with `calc(var(--reading-size) * ratio)`.
At `standard` the rendered sizes must equal today's to within a
rounding. Update the existing test to assert the ratio holds at all
three sizes, and update `DESIGN.md`'s Hierarchy and named rule to match.

**Face.** Atkinson Hyperlegible Next, via `next/font/google` — it is in
the bundled font data — so it is self-hosted per The Self-Hosted Face
Rule. `preload: false`, so only readers who choose it download it.
Exposed as `--font-hyperlegible`. Applies to the **reading text only**;
chrome stays Archivo, headings stay as designed.

**Application.** CSS variables on the reader root: `--reading-size`,
`--reading-leading`, `--reading-face`. The book page reads the row on
the server and sets them inline, so the first paint is already right —
no flash. Replace the hard-coded `text-[1.1875rem] leading-[1.75]` in
`ReaderPane.tsx` with the variables. The Read Plane Never Moves Rule is
about narration, not a reader's own choice; a settings change may
reflow, and `useChunkBars` already re-measures on resize — **confirm in
the running app** that the margin bars and the narration halo land on
the right lines after each change.

**Control.** An **Aa** button in the book page's `TopBand`, opening a
small popover (not the Sheet — three rows do not need a dialog):
three segmented controls with visible labels. Changes apply instantly
(client sets the variables) and persist via `PUT
/api/settings/reading` with a validated body. On failure, revert and
say so in one line. The new route goes through `withRoute`, is scoped
to the session user, exports only its handler, and must pass
`app/__tests__/auth-coverage.test.ts`.

**`/try`** renders the defaults and shows no control: there is no
account to save to, and a second persistence path (localStorage) for a
demo is not worth its weight.

**Verify:** full suite and `npm run build:verify` — schema change and a
new route. Tests: the validator rejects unknown values; the heading
ratio holds at all sizes. Then in the running app at every
size × face × leading combination that changes line breaks.

### 3.5 `feat/finished-books` — the ending, and how far through

**Unchanged from the earlier spec §5.4:** `books.finished_at timestamp
null` (both databases); set from the `ended` handler only when the chunk
that ended is the last chunk of the book, never from any `next === null`
branch; a dismissible closing panel with title, author, **narration
length** (known exactly — not "listening time", which is not tracked),
voice, mark count, date, then export MP3 / export notes (reuse §3.2's
exporter) / back to the shelf; `finished_at` being set stops a replayed
last line re-firing it; `SERIES.finished` with the word "Finished" and a
designed `--series-finished` in both grounds, contrast-checked against
`--on-series`.

**Added — how far through.** On the shelf's Continue band, a 2px line
along its bottom edge, width `(chunkIndex + 1) / chunkCount`, with
`role="progressbar"` and an accessible value ("38% through").
`positionsForShelf` already selects `chunkIndex`; return it. This is
position through the **text**, which the server knows exactly — not
audio generated, which it cannot (§1).

**No buttons inside cards.** The whole card is a link; a button inside
an anchor is invalid, and the card already *is* the primary action.

**Verify:** full suite and `npm run build:verify` — schema change. Test
the finished condition (last chunk ends → set; a gap at the end of a
partly generated book → not set) and that replay does not re-fire.

---

## 4. Out of scope, and why

- **Sepia / Granite / Obsidian grounds.** Each is a full designed
  variant, as Paper and Dark were. Not a setting.
- **Voice personas and descriptions.** Invented; the voices have names
  and nothing else.
- **Bottom tab bar, "Vault".** Native-app patterns on a web app.
- **M4B, BibTeX, batch export, "Sync all".** Not features of this app.
- **The status strip** ("ENGINE READY · LOCAL BROWSER PROCESSING ACTIVE").
  Chrome that reports nothing a reader needs.
- **A right-margin notes column.** The narration rail owns that margin
  at `xl`.
- **Notes inline beneath their passage.** Good, later; it changes
  ReaderPane's layout, which this phase does not need to touch.
- **Read ticks.** §3.3.
- **Stop-at-end-of-mark playback.** §3.2.
- **Bookmarks.** The saved position covers most of it.
- **Any claim of "zero telemetry" or "text never leaves your device".**
  Sentry runs, and the text is stored server-side.

---

## 5. Working rules for whoever executes this

- `CLAUDE.md` governs branch, commit, PR and merge. Keep branches.
- Run what the change can break, per the `CLAUDE.md` table; the full
  suite only for 3.4 and 3.5. Check exit codes; never pipe them away.
- `npm run build:verify`, never bare `build`, never with a dev server
  up. One server at a time.
- Verify each branch in the user's **system Chrome** (AppleScript), not
  an embedded browser, at desktop and 375px, in both grounds.
- Few tests, each earning its place (`CLAUDE.md` § Tests). Mutate the
  code and watch a new test fail before keeping it.
- Every new or touched route stays scoped by `userId`; another user's
  row answers 404, never 403.
- No copy may claim what is not true (`PRODUCT.md` § Evidence on Hand).
