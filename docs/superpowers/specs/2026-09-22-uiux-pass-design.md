# UI/UX pass: design

Written 22 September 2026, against `82ffa87`.

This spec comes out of an external UI/UX review (produced by Antigravity
from `docs/ui-mockup-prompt.md`). The review is not reproduced here.
What is here is the part of it that survived being checked against the
code, plus the decisions taken since.

---

## 1. What the review got wrong

The review was written without finding several things that already
exist. Recording the corrections, because they are the reason this spec
is a third of the size the review implies.

**Already built, contrary to the review:**

| The review says | The code says |
|---|---|
| "Put a live playable demo in the hero" | The demo already exists: `app/try/page.tsx`, no account, no cookie, pre-generated audio, read-along working. The review proposes building what is built. Its *other* claim — that `/` is not a landing page — is correct, and §4.1 addresses it |
| Proposes a "lost-place rail" as new | `components/reader/NarrationRail.tsx` |
| "Reassure them about the wake lock" | `useWakeLock(running)` is already engaged. Only the sentence is missing |
| An entire library mockup | `BookCard.tsx` already prints the state word beside every band and already says "Continue — Chapter 4, 18 min left" |
| "Paused — quota needs its own clear state" | Already its own colour *and* word, deliberately split from `cut` |

**Numbers the review invented.** "Chapter 1 ready in 45–60 seconds" — the
measured rate is ~7s/segment, so a chapter is minutes. "~18 minutes for
this novel on your M-series" — no estimator exists and none is being
built. The underlying idea (start listening before the run finishes) is
kept; the promises are not.

**A recommendation that would ship a bug.** The review's step 4 says to
wire `next === null` in `hooks/useAudiobookPlayer.ts` to a completion
screen. `next === null` means *no generated chunk after this one*, which
is equally true on a half-generated book, after a failed chunk, and when
seeking past the generated edge — four sites, all gap handling, none of
them "finished". Wiring a celebration there congratulates a reader who
is 12% through. See §5.4 for the correct condition.

---

## 2. What is actually missing

Eight gaps. All eight are real; all eight are in scope.

1. `/` redirects to `/library`, which redirects a stranger to `/signin`.
   Nothing anywhere points at `/try`.
2. The empty shelf offers no route out, and says "split into segments".
   Both are already flagged in `docs/pre-launch-checklist.md` §2.
3. A finished book calls `pause()` into silence. There is no finished
   state on the shelf either — `SERIES` in `BookCard.tsx` has no such key.
4. "segments" leaks into the running head, the shelf footer, the empty
   state, and synthesis errors.
5. No way to hear a voice before committing to a run in it.
6. No chapter-level "this part is playable now" signal during generation.
7. Notes are write-only. You can make one and never find it again.
8. No type-size control.

---

## 3. Decisions taken

| Question | Decision |
|---|---|
| What is this for | Both the funnel and the craft, sequenced — funnel first |
| What lives at `/` | The sample reader **and** the marketing, on one page |
| Page shape | A real marketing page. The demo is a section within it, below the hero, not the fold itself |
| Early listening | Say what is already true. No pipeline change |
| Voice audition | Static pre-generated clips committed to the repo |
| Empty shelf | Dropzone plus a link to `/try`. Nothing else |
| Mockups | None. Spec in words, judged in the running app |

---

## 4. Phase 1 — the front door

### 4.1 `feat/landing-page`

`app/page.tsx` stops being a bare redirect.

- **Signed in** → `redirect('/library')`, unchanged. Nothing about the
  owner's daily path changes.
- **Signed out** → the landing page renders.

This is a marketing page, not the demo with a title on it. The demo is
one section of it, placed where it is evidence for a claim already made
rather than the first thing anyone meets. A product whose landing page
is its own product surface asks the visitor to work out the pitch for
themselves.

**Sections, top to bottom.**

1. **Nav** — the name, "Hear it" (anchors to the demo), "Sign in".
2. **Hero** — headline, one subhead, two actions ("Start with your own
   book" / "Hear it first"). The supporting visual is not a screenshot:
   it is a real paragraph of book text set in Literata with the halo
   dimming applied statically, so the hero is itself the thing being
   sold. No image asset to keep current, no JavaScript, and it is a
   detail that could only belong to a reading app.
3. **See it work** — the live sample (§4.1.1).
4. **Three pillars** — the book as it was set; runs on your hardware;
   leaves with you.
5. **Features**, each one a claim the code makes true: read-along driven
   by measured durations, highlights and notes, position that survives
   a reload and a closed tab, speed change without pitch change, sleep
   timer, export to one MP3 with chapter markers, 28 voices, two
   designed reading grounds.
6. **The honest block** — from `docs/going-public.md` §1.1: generating
   is a desktop act; phones read, play, mark and resume. Plus: audio
   lives in the reader's own browser and export is the escape hatch.
7. **Price** — free, no subscription, no per-book cost.
8. **FAQ** — what an EPUB is; whether Kindle books work (no, DRM);
   where the books go; which browsers.
9. `LegalFooter`.

**Competitors are not named.** A table against Audible and ElevenReader
would convert, but it publishes claims about other companies that go
stale (the figures in `going-public.md` are already dated September
2026) and that this project cannot verify. The same point lands by
stating what this does: no subscription, no per-book cost, text is not
sent anywhere to be narrated. Names can be added later as a decision of
its own.

#### 4.1.1 The demo section

`<SampleReader>` renders in the "See it work" section. Three
consequences of mounting the real components rather than a cut-down
demo:

`PlayerBar` is `fixed inset-x-0 bottom-0 z-40`. On the landing page it
must **not** mount until the visitor first presses play — otherwise a
transport floats over the hero of a page nobody has interacted with.
Once they do press play, the floating bar is correct and wanted: it
follows them down through the features with narration running, which is
the Apple Music behaviour `PRODUCT.md` names as the reference for this
transport.

Bottom padding comes from the `--player-bar-height` custom property,
but with a fallback: `usePublishedBarHeight` is called *by* `PlayerBar`,
so while the bar is unmounted the hook never runs and the property is
never set — not set to zero. The landing page must read
`var(--player-bar-height, 0px)`. Every other surface mounts the bar
unconditionally, which is why this has never mattered before.

`useFollowScroll` scrolls `window` and listens on `window` for wheel and
touch. Pressing play therefore scrolls the page to centre the narrated
line — which is correct once the visitor is at the demo section, and is
the reason the demo is a full section rather than a small inset. No
change to shared reading infrastructure is needed.

**Expected, not a defect:** scrolling on past the demo while audio plays
puts the narrated line out of view, so `NarrationRail` appears. That is
right — it names the line and offers to take the visitor back. Confirm
in the browser that it does not collide with the transport.

`/try` stays exactly as it is. It is the sample page a *signed-in*
person can still reach (`/` sends them to `/library`), and
`docs/pre-launch-checklist.md` §1 tests it by name. Both routes render
the same `SampleReader`, so no reading copy is duplicated between them.

#### 4.1.2 Copy discipline

`PRODUCT.md` records that no marketing copy, testimonials, screenshots,
press or customer evidence of any kind exists, and that none may be
invented. Every claim on this page must be one the code makes true.

Specifically forbidden on this page:

- Testimonials, logos, user counts, or any figure not measured from this
  codebase.
- An uptime promise. `docs/pre-launch-checklist.md` §13 already says the
  Raspberry Pi's uptime is not something to promise strangers.
- The word **forever** attached to "free". A paywall is intended later,
  and `going-public.md` §1.2 establishes that generation is the only
  enforceable boundary. "Free" is true today; "free forever" is a
  promise that would have to be broken.
- Anything that brags about the model. The model is plumbing; the
  subject is the book.

**Auth coverage.** `app/__tests__/auth-coverage.test.ts` keeps an
allowlist of intentionally-public pages, each with a stated reason.
`app/page.tsx` is added to it, with its reason: it renders a static
bundle from `public/` for signed-out visitors and touches no account
data.

### 4.2 `feat/first-run-shelf`

**The empty shelf** keeps its explanation and gains one route out: a
link to `/try` ("hear what this is like"), with the dropzone as the
primary act. This closes checklist §2's "there is a route from the empty
state to `/try` or to uploading".

Deliberately **not** offered: bundled sample EPUBs, or a link to an
external book source. Bundled EPUBs load text only — there would still
be a 326 MB download and tens of minutes of inference before any sound,
so any "ready to play" framing on them would be false. They would also
spend a book against `LIMIT_BOOKS` (default 5) and a large slice of
`LIMIT_CHARACTERS` on a book the reader did not choose. `/try` answers
the same need with audio that already exists.

**The vocabulary**, in the same branch. "segments" leaves every
user-facing string:

- `app/library/page.tsx:55` — the empty-state sentence
- `app/books/[id]/page.tsx:142` — the running-head eyebrow
- `components/library/BookCard.tsx` — the shelf footer
- `components/synthesis/SynthesisPanel.tsx` — "N segments failed"

The replacement is **passage**, which is not a new coinage: the codebase
already uses it for a marked span ("marks as one passage", "a passage's
margin bar"). Code, comments, tests, the schema and the log event names
keep saying chunk. This is a user-facing string change only.

One judgement inside it: `BookCard`'s footer currently reads "448
passages" for a book with no audio yet. That is still a schema fact at
shelf distance. For an ungenerated book it prints the **chapter count**
instead, which is what someone choosing a book off a shelf wants.

---

## 5. Phase 2 — the craft

> **Superseded** by `docs/superpowers/specs/2026-09-23-phase-2-craft-design.md`,
> which carries these five branches forward with additions. Kept for the
> reasoning; build from the new one.

### 5.1 `feat/voice-audition`

28 Kokoro voices and 30 Gemini voices, each with one committed clip at
`public/voices/<providerId>/<voiceId>.mp3` — roughly 3 seconds at 64
kbps mono, about 1.4 MB for all 58.

`VoiceSelector` gains a play control per voice with a real accessible
name ("Hear Sarah"). One reused `<audio>` element. A missing file falls
back silently to today's behaviour, exactly as `loadSample()` returning
null does: a deployment without the clips is a valid deployment.

**The line is prose, not a pangram.** A sentence from the Andersen text
already in `public/sample/`, not "the quick brown fox". You are choosing
a narrator for hours of prose; a pangram exercises phonemes and tells
you nothing about how a voice handles a comma, a long clause or
dialogue. The text is public domain and already in the repo, so this
costs nothing.

New `docs/voice-samples.md`, mirroring `docs/sample-book.md`: the
Kokoro clips can only be produced by a real browser with WebGPU, so the
doc carries the console snippet that runs the line through every voice
and zips the results.

Consequence worth naming: this makes voice selection work **on a phone**,
where generation never can.

### 5.2 `feat/chapter-readiness`

No pipeline change. The runner is already sequential, and playing during
a run already works (checklist §4). This is a telling problem.

`SynthesisPanel` already holds `liveTimeline.slots[].generated`, and the
book page already has the chunk-to-chapter mapping. From those, derive
per-chapter ready counts and print them in the book's own terms:

> Letters 1–3 voiced · 42 min ready to play

The minutes come from the real durations on the manifest entries, not an
estimate. A row of chapter marks fills in as each chapter completes;
each mark carries its number and its state word, so colour is never the
only carrier. A play affordance appears the moment chapter 1 is whole.

The wake-lock sentence is added here. It is already true and has simply
never been said.

**No ETA, deliberately.** No estimator exists, the rate varies by
machine, and a wrong number would make the product a liar for the entire
twenty minutes somebody is watching it. Show what is done, not what is
left.

### 5.3 `feat/marks-index`

A panel listing every mark in reading order: chapter, the marked text,
the note, the colour. Selecting one jumps to it in the reader. A "copy
as Markdown" button using the clipboard.

No Readwise or Obsidian integration. That is a third-party dependency,
and `PRODUCT.md` forbids introducing one.

Reachable on a phone, per the constraint that every feature is reachable
there even where generating is not. Marks are already in the account
export, so this is a reading surface over data that exists rather than a
new data path.

### 5.4 `feat/finished-books`

**Schema.** `books.finishedAt timestamp null`. A pure column add, so one
`drizzle-kit generate` with no rename prompt. It must be applied to both
`DATABASE_URL` and `DATABASE_URL_TEST`; applying it to only the first
fails roughly 60 tests with "column does not exist".

**The condition.** Set from the `ended` handler when the chunk that
ended is the last chunk of the book. Never from any `next === null`
branch — see §1.

**The closing panel.** Replaces the current silence. It prints: title,
author, the book's total narration length, the voice it was read in, how
many marks were made, and the date. Then: export MP3, export notes, back
to the shelf. Dismissible. `finishedAt` being set means replaying the
last line does not re-fire it.

The review asked for "total listening time: 8 hours 42 minutes". That is
not tracked, and tracking it is real new state. The panel prints the
book's **narration length** instead, which is known exactly, and labels
it as that.

**The shelf.** `SERIES` gains a sixth key, `finished`, with the word
"Finished". `--series-finished` gets a designed value in both grounds —
not an inversion — and is contrast-checked against `--on-series`.

### 5.5 `feat/type-size`

Three steps over today's locked `1.1875rem`, as `--reading-size` on the
reader root with line height expressed as a ratio. Persisted as
`readingSize` on `user_settings`, which already carries `defaultVoice`
and `defaultSpeed` and currently has no rows (checklist §8).

This was expected to be expensive because the halo and the margin bars
were thought to be computed against a fixed size. They are not:
`useChunkBars` measures with `getBoundingClientRect()`, and the halo is
a colour transition, not geometry. Nothing is hard-coded against the
current size.

---

## 6. Cut, and why

- **Bundled sample EPUBs.** See §4.2.
- **A link to an external book source on the empty shelf.** Decided
  against: the shelf stays to two things.
- **Readwise / Obsidian export.** New recurring third-party dependency.
- **Any generation ETA.** Unpayable. See §5.2.
- **"Chapter 1 in 45–60 seconds" framing.** False at the measured rate.
- **Printing a chapter title in the running head** (the review's Surface
  5). `docs/ui-mockup-prompt.md` constraint 4 forbids the product
  printing its own chapter title above the book's own heading.
- **Listening-time tracking.** See §5.4.

---

## 7. Verification

Per `CLAUDE.md`: run what the change can break, check exit codes
directly, never pipe a command whose status matters.

| Branch | Runs locally |
|---|---|
| `feat/landing-page` | `npm run build:verify` — a page Next compiles specially |
| `feat/first-run-shelf` | `BookCard` and library tests, `npm run typecheck` |
| `feat/voice-audition` | `VoiceSelector` tests, `npm run typecheck` |
| `feat/chapter-readiness` | `SynthesisPanel` tests, `npm run typecheck` |
| `feat/marks-index` | marks tests, `npm run typecheck` |
| `feat/type-size` | `ReaderPane` and `useChunkBars` tests, `npm run typecheck` |
| `feat/finished-books` | **full suite and `npm run build:verify`** — schema change |

Every branch is judged in the running app at desktop and 375px, in both
grounds, since no mockups exist by choice.

`build:verify`, never bare `build`, and never while a dev server is up.

---

## 8. Order

Phase 1 ships and merges before phase 2 starts. Within each phase the
branches are independent and can merge in any order.

1. `feat/landing-page`
2. `feat/first-run-shelf`
3. `feat/voice-audition`
4. `feat/chapter-readiness`
5. `feat/marks-index`
6. `feat/type-size`
7. `feat/finished-books`

`feat/finished-books` is last in phase 2 because it is the only one
carrying a migration, and the only one whose branch requires the full
suite on every push.
