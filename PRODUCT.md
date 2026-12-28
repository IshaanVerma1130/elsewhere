# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Sign-up is public (`ALLOW_PUBLIC_SIGNUP=true`), so anyone with a Google
account may arrive, on the Free plan. The design expects a stranger: clear
empty states, a real first-run path (the tours), no assumed knowledge of
how generation works, and a limit that always says what to do next.

The main scene is someone sitting down with a tablet, laptop or large
monitor to read along while the book narrates, for an hour or more. It is
not a commute or background listening: the reader's eyes are on the text,
and the audio sets the pace.

## Product Purpose

**Elsewhere** is an online reader for the books you already own: ebooks,
PDFs and comics, read in the browser, with highlights, notes and your
place on every device. Listening is its strength. Any book with text can
be narrated on hardware you control, and the text follows the voice word
by word. Success means finishing a book, reading or listening or both,
without losing your place and without babysitting the generation.

## Positioning

The narration is made in the listener's own browser, by local voice
models running on the processor in WASM (or, for ten English voices, on the graphics card through WebGPU). It is not bought per character
from a cloud TTS API. A subscription audiobook service cannot copy that:
there is no per-book cost and no catalogue limit, and by default the
audio lives in the reader's browser.

The read-along follows the narration word by word: the spoken sentence is
lit and the spoken word is underlined. Both are painted over the book's
own markup with the CSS Custom Highlight API, so nothing in the book
moves.

Audio made before per-word timing existed falls back to an estimate. It
spreads each passage's measured length across its characters until that
passage is regenerated.

## Operating Context

- **Production is one VPS** running the docker-compose stack (Postgres and
  three app containers) behind Caddy and Cloudflare. There is no staging.
- **Billing is live** on the hosted service. The Member plan runs through
  Paddle, the merchant of record. A self-hosted copy has it off by default.
- Generation is long-running. Measured: a 27,000-word book (2 h 9 min of
  audio) took 13 minutes, about 10 times real time, so a book three times
  as long should take about three times as long. (An earlier line here said
  an 80,000-word book is 3.2 hours of audio; that does not fit this run,
  which implies about 6.4 hours, so it is not quoted.) Not measured: a whole book on a phone, and peak memory
  with Piper. It starts
  from the book's first passage, so the reader can begin listening within
  a minute, while the rest is still being made.
- Inference runs in the browser. Piper voices (65 in 24 languages, usually
  about 63 MB each, cached after the first download) run on the processor.
  Ten Supertonic 3 voices (English, one 400 MB model, cached the same way)
  run on the graphics card through WebGPU and are refused on phones, on
  tablets held in the hand, on every iPad, and in browsers without it. Kokoro on WebGPU was dropped because it took all of a
  MacBook's unified memory and stalled the desktop; Supertonic on WebGPU
  ran without that problem in testing on the same machine. Kokoro is hidden
  and parked as a future cloud-only paid voice. Chrome and Safari both work. The server stores and serves files; it never synthesizes.
- Reading and generating happen on the same page, in the same session.

## Capabilities and Constraints

- **Formats.**
  - EPUB, MOBI/AZW3, FB2 and PDF are supported fully: read, narrated and
    annotated.
  - A PDF's text is clustered from PDF.js into paragraphs, and
    a scanned PDF is told plainly that it has too little text.
  - CBZ and CBR comics can be read but not narrated.

  Every format is opened by foliate-js at upload.
- **The book keeps its own formatting.** Each section's cleaned HTML and
  the book's cleaned CSS are stored and rendered inside the reading
  column. The reader's theme and type settings own colour, face, size and
  leading, so a book never paints a white page onto a dark theme.

  Books uploaded before this keep rendering from their blocks. *Upgrade
  formatting* re-reads the file, and attaches the formatting only if the
  text produces exactly the same passages, so no audio is lost.
- **Two reading views.**
  - Scroll works on every device.
  - Pages, a two-column spread turned a page at a time, is offered above
    phone width.
- **Surfaces.**
  - `/library`: the shelf of covers, tabs, search and upload.
  - `/books/[id]`: the reader, player, Contents, Notes, Themes & settings
    and the Audio Studio.
  - `/store` and `/store/book/[id]`: free Project Gutenberg books.
  - `/` (the landing page), `/try` (a real sample, no sign-in), `/read/[slug]`
    and the format pages, `/pricing`, and the public legal pages (`/terms`,
    `/privacy`, `/refunds`, `/dmca`).
  - `/signin`, `/settings`, `/account`, `/welcome` (after checkout), `/logs`
    (operators only). The profile menu in the top band holds the plan and
    usage, with a way to `/account` (plan and billing, data export and
    deletion, cloud storage, sign out) for everyone; `/settings` is reading
    preferences.
- Audio is addressed by passage. A book is a sequence of passages, each
  generated and stored as its own MP3, laid end to end on one timeline.
  Sentence offsets are stored per passage, which is what makes
  highlighting possible.
- Playback is one HTML5 `<audio>` element handed each passage in turn,
  with `preservesPitch`, so changing speed never changes pitch. (It was
  two elements; iOS left the second one silent.)
- **Two plans.** Free: 5 books, 20 hours of
  narration a month, 1 GiB of cloud audio. Member ($6 a month or $60 a year): unlimited books and narration, 20 GiB of cloud audio.
  Voices, formats and export are the same on both. Export is client-side
  and cannot be gated, so it is free. Stopping payment returns the account
  to Free limits at once; deletion waits 14 days and is mailed on day 0, 7
  and 13. Audio saved in a browser is never touched.
- Voices can be switched, and each voice is its own set of renditions.
  Rendition and storage keys are a compatibility contract: no update may
  force anyone to regenerate audio.
- Schema changes are additive only, so any release can be switched back
  to an older one by deploying its tag (RELEASES.md).
- **Spend follows what costs money.** Narration runs in the browser and
  costs the server nothing. What costs money is stored files, and that is
  what the Member plan sells. No feature may make narration depend on a
  paid speech service.
- Every adapter (database, storage, TTS, job runner, normalizer) stays
  swappable.
- Auth is Google, through Auth.js with database sessions. Sign-in is open
  only when `ALLOW_PUBLIC_SIGNUP` is exactly `true`; otherwise nobody gets
  in. It fails closed.
- Membership is granted only from a verified Paddle webhook, never from the
  browser returning from checkout.

## Brand Commitments

The name is **Elsewhere**: what a book does when it works. Every
user-visible brand string lives in `lib/brand.ts`, so a rename is one
file. The wordmark is live text in Literata, and the only artwork is the
ribbon mark, which carries no lettering.

Internal identifiers never derive from the brand: the `audiobook-audio`
database, the `audiobook:*` events, and the storage and cache keys.
Renaming any of them would drop readers' local audio.

The visual language is **Clothbound Edition**: every book is a bound
edition in its own cloth. DESIGN.md records it as built.

**Apple Music** remains the reference for the player: a persistent,
always-reachable transport that floats over the content.

## Evidence on Hand

- Real books have been ingested and narrated during development; the
  first was 448 passages, about 451,000 characters and 3.16 hours.
- There is no marketing copy, testimonial, press or customer evidence of
  any kind, and none may be invented.

## Product Principles

1. **The text and the audio are one object.** Anything that lets them
   drift is a defect, not a polish item: a stale timeline, an estimated
   duration, a lost position.
2. **Generation is a background fact, not a destination.** The reader
   starts a run and goes straight back to reading; progress is ambient.
3. **Never lose the reader's place.** Position survives a reload, a voice
   change, a failed passage and a closed tab.
4. **Own your hardware, own your cost.** Narration runs on the reader's
   device. Money enters only where the server pays for something, and the
   free plan stays good enough to recommend to a friend.
5. **Legible for hours.** This is a long-form reading surface first. Every
   decision answers to sustained reading, not to a first impression.

## Accessibility & Inclusion

Long-form reading is the core use, so these are functional requirements,
not a checklist:

- comfortable measure and line height;
- genuine contrast in all six themes;
- honest focus states;
- every control reachable by keyboard.

The highlight is never the only signal for anything, and no state relies
on colour alone: each coded state carries a word or a shape.
