# EPUB to Audiobook — Design

**Date:** 2026-09-12
**Status:** Approved design, pending implementation plan

## 1. Overview

A web application that converts EPUB books into natural-sounding audiobooks. Raw
ebook text read aloud by a TTS engine sounds robotic: abbreviations are spelled
out letter by letter, Roman numerals are mangled, run-on sentences arrive without
breath, and chunk boundaries land mid-clause. This application solves those
problems with a deterministic ingestion pipeline, an LLM-based speech
normalization pass, semantic chunking, and pluggable speech synthesis, wrapped in
a continuous-playback audiobook player with a synchronized reader.

### Goals

- Deterministic, high-fidelity EPUB ingestion with a real table of contents.
- Text normalized for listening, not reading.
- Audio chunks that never cut mid-sentence and play back continuously.
- Runs free: on Vercel plus Supabase free tiers, or self-hosted on a Raspberry Pi.
- No lock-in to any single vendor for database, storage, job execution, speech
  synthesis, or text normalization.

### Non-goals

- **PDF support.** Considered and deliberately cut. PDF extraction is
  non-deterministic (scanned pages, image-only text, multi-column layouts, tables)
  and would require heuristic header/footer detection, hyphenation repair, and
  font-size-based chapter inference — the least reliable code in the system and the
  likely source of most defects. EPUB provides a manifest, a spine, and a
  navigation document, making ingestion deterministic end to end.
- Word-level forced alignment for karaoke highlighting (see §9).
- Mobile native apps.

## 2. Architecture

Next.js (App Router) + TypeScript + Tailwind + Lucide, deployed on Vercel.
Drizzle ORM over Postgres. Auth.js (NextAuth v5) for accounts.

### 2.1 The environment-adapter pattern

Five capabilities are defined as interfaces with multiple implementations,
selected at startup by which environment variables are present. No manual mode
flag exists; configuration is inferred from what is configured.

| Interface | Default | Alternative | Selected by |
|---|---|---|---|
| `Database` | Supabase Postgres | Any Postgres (self-hosted / Pi) | `DATABASE_URL` |
| `AudioStorage` | Supabase Storage | Local filesystem | `SUPABASE_URL` + `SUPABASE_SERVICE_KEY` vs `LOCAL_STORAGE_DIR` |
| `JobRunner` | Client-driven | BullMQ + Redis worker | presence of `REDIS_URL` |
| `TtsProvider` | Gemini TTS | Kokoro, Piper, Web Speech, Mock | `TTS_PROVIDER` (per-book override in DB) |
| `TextNormalizer` | Gemini | OpenRouter, rules-only | `NORMALIZER_PROVIDER` |

A single `getAdapters()` factory in `lib/adapters/index.ts` reads the environment
and returns concrete instances. All other code imports only the interfaces.

The database requires no adapter code beyond the connection string: Drizzle speaks
to Supabase Postgres and a Raspberry Pi Postgres identically.

**Deployment profiles:**

- *Hosted, zero cost:* Vercel + Supabase Postgres + Supabase Storage +
  client-driven processing + Gemini TTS.
- *Self-hosted:* `DATABASE_URL` pointing at the Pi, `LOCAL_STORAGE_DIR` on the Pi's
  disk, `REDIS_URL` for a BullMQ worker, Piper or Kokoro for unlimited free
  synthesis.

Misconfiguration fails fast at boot with a specific message. Two combinations are
explicitly rejected: `REDIS_URL` set with no reachable worker, and a
browser-only TTS provider selected while queue mode is active.

## 3. Data model

Plain Postgres via Drizzle. Nothing Supabase-specific, so the schema migrates to
self-hosted Postgres unchanged.

- **Auth.js tables** — `users`, `accounts`, `sessions`, `verification_tokens`
  (standard Drizzle adapter shape).
- **`user_settings`** — `userId`, `geminiApiKeyEncrypted`,
  `openrouterApiKeyEncrypted`, `defaultVoice`, `defaultSpeed`, `defaultProvider`.
- **`books`** — `id`, `userId`, `title`, `author`, `sourceFilename`, `status`
  (`uploaded | parsing | ready | failed | quota_exhausted`), `ttsProviderId`,
  `voiceId`, `jobId` (nullable), `createdAt`, `updatedAt`.
- **`chapters`** — `id`, `bookId`, `index`, `title`, `charStart`, `charEnd`.
- **`chunks`** — `id`, `bookId`, `chapterId`, `index`, `rawText`,
  `normalizedText` (nullable until normalized), `wordCount`, `charStart`,
  `charEnd`, `sentenceOffsets` (JSONB `{start, end}[]`), `status`, `attempts`,
  `errorMessage`. Status values: `pending | normalizing | normalized |
  synthesizing | ready | failed`.
- **`audio_renditions`** — `id`, `chunkId`, `providerId`, `voiceId`,
  `storageKey`, `durationMs`, `createdAt`. Unique on
  `(chunkId, providerId, voiceId)`.
- **`playback_positions`** — `userId`, `bookId`, `chunkIndex`, `offsetMs`,
  `updatedAt`. Composite primary key `(userId, bookId)`.

**Why `audio_renditions` is a separate table.** Audio is specific to a provider
and voice; normalized text is not. Keying renditions by
`(chunkId, providerId, voiceId)` means switching voices re-synthesizes against
already-normalized text without a second LLM pass, switching back is free because
the prior rendition is still cached, and Gemini and Kokoro renditions of the same
chunk coexist.

Processing progress is derived by counting chunk and rendition rows. There is no
separate jobs table.

The original EPUB file is not retained after parsing; extracted text and chunk
metadata are the durable artifacts.

## 4. Security and access control

- **API keys at rest.** User-supplied keys are encrypted with AES-GCM under a
  server-side `ENCRYPTION_KEY` and never returned to the browser except masked
  (`••••abcd`). They live server-side rather than in `localStorage` because the
  BullMQ worker needs them when the queue path is active.
- **Key resolution order.** Per-user key from `user_settings`, falling back to the
  server `GEMINI_API_KEY` environment default.
- **Sign-in allowlist.** An `ALLOWED_EMAILS` environment variable is checked in the
  Auth.js `signIn` callback. Empty means open registration; populated means
  invite-only. Without this, a publicly deployed instance lets any visitor spend
  the owner's Gemini quota against the server default key.
- All book, chunk, and rendition queries are scoped by `userId`.

## 5. Ingestion (EPUB)

`lib/epub/` parses an uploaded EPUB into `{ metadata, chapters: [{title, text}] }`.

1. Read the zip with `jszip`.
2. Parse `META-INF/container.xml` with `fast-xml-parser` to locate the OPF.
3. Parse the OPF for metadata (title, author), the manifest, and the spine
   (reading order).
4. Parse the EPUB3 `nav.xhtml` navigation document, falling back to the EPUB2
   `toc.ncx`, to obtain chapter titles and their document/fragment targets.
5. Walk each spine document with `node-html-parser`, converting to text with
   paragraph boundaries taken from block-level elements. Drop `<script>`,
   `<style>`, `<nav>`, and elements marked `epub:type="pagebreak"` or
   `epub:type="noteref"`.

Chapters and the table of contents come from the file's own navigation document.
No heuristics are involved.

**Guard:** if a spine document yields near-zero text (an image-only EPUB, e.g.
comics), the book is flagged with a clear error rather than silently producing a
gap in the audiobook.

**Shared cleanup** then removes footnote markers, bracketed citations (`[12]`),
and bare URLs.

## 6. Chunking

Deterministic, runs before any model call.

- Recursive split: paragraph boundaries first, then sentence boundaries via
  `Intl.Segmenter` (which handles `Dr.`, `e.g.`, and similar far better than a
  regex).
- Accumulate to a **150–250 word** target.
- **Never** split mid-sentence or mid-word; **never** cross a chapter boundary.
- Record each sentence's character offsets into `chunks.sentenceOffsets`. This is
  the index the reader's highlighting reads.

## 7. Speech normalization

Per chunk, via the `TextNormalizer` adapter.

- **Text expansion:** abbreviations, Roman numerals, symbols, currency, and dates
  to spoken equivalents (`Ch. IV` → `Chapter Four`, `$2.5M` → `two point five
  million dollars`, `i.e.` → `that is`).
- **Cadence:** run-on sentences restructured into natural spoken clauses, with
  commas and ellipses inserted where a narrator would breathe.
- **Dialogue:** speaker tags and quoted dialogue preserved with conversational
  rhythm.

The preceding chunk's final sentence is supplied as read-only context so cadence
carries across boundaries.

**Guardrail.** The prompt's binding constraint is *rewrite for speech, never
summarize or omit*. Any response whose length falls below 70% of the input is
rejected and retried once; a second failure falls back to the raw text. Silently
dropping a paragraph is the one failure mode that is invisible until playback.

Implementations: Gemini (`gemini-2.5-flash`), OpenRouter (free model tier), and
rules-only (pure deterministic regex, zero cost, no API key).

## 8. Synthesis, encoding, and job execution

### 8.1 The provider interface

```ts
interface TtsProvider {
  id: string
  voices(): Promise<Voice[]>
  synthesize(text: string, voiceId: string): Promise<{
    pcm: Int16Array
    sampleRate: number
  }>
  runsIn: 'server' | 'browser' | 'both'
  canPersist: boolean
  limits: { maxChars: number; rpm: number | null }
}
```

Providers return **raw PCM and a sample rate, never an encoded file**. WAV
wrapping, MP3 transcoding, storage, and rendition caching live once in shared
pipeline code, so adding a provider touches nothing downstream.

`runsIn` and `canPersist` exist because a browser-only provider cannot be driven
by the BullMQ worker, and Web Speech cannot produce bytes at all.

### 8.2 Implementations

- **Gemini TTS** (default) — `gemini-2.5-flash-preview-tts` via `@google/genai`
  with `responseModalities: ['AUDIO']` and
  `speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName`. ~30 voices (Puck,
  Charon, Kore, Fenrir, Aoede, …) surfaced with tone descriptions.
- **Kokoro-82M** — Apache-licensed open weights, 82M parameters, quality
  competitive with commercial TTS for narration. Runs in-browser via `kokoro-js`
  (ONNX/WebGPU, ~300 MB one-time model download) or server-side. Free, unlimited.
- **Piper** — purpose-built for Raspberry Pi, fast on-device, the natural fit for
  the self-hosted profile.
- **Web Speech API** — browser-native, instant, zero cost, robotic.
  `canPersist: false`; used only for voice preview.
- **Mock** — deterministic synthetic PCM for tests.

Note: OpenRouter is **not** a TTS option. It is an LLM aggregator with no
speech-synthesis endpoint; it appears in this design only as a `TextNormalizer`
implementation.

### 8.3 Encoding

Gemini returns raw PCM (24 kHz, 16-bit, mono) as base64 `inlineData`, not a
playable file. It requires a 44-byte RIFF header before anything can decode it.

Raw PCM is then transcoded to **MP3 at 64 kbps mono via `lamejs`**. This is
mandatory, not an optimization: 24 kHz/16-bit mono is ~2.9 MB per minute, so a
10-hour audiobook is ~1.7 GB against Supabase's 1 GB free storage tier. At 64 kbps
the same book is ~28 MB, a roughly 60× reduction. `lamejs` is pure JavaScript, so
it runs identically on Vercel serverless and on the Pi with no native ffmpeg
binary on either. MP3 is chosen over Opus for universal Safari support.

### 8.4 Quota as a state

Free-tier preview-TTS rate limits are tight and a book is hundreds of calls.
Quota exhaustion is an expected state, not an error.

- A token-bucket limiter paces requests below the provider's RPM ceiling.
- Retries use exponential backoff with jitter on 429 and 5xx.
- When the daily quota is genuinely gone, the book parks in `quota_exhausted`.
- Resuming is free: because renditions are persisted per
  `(chunkId, providerId, voiceId)`, processing picks up at the first chunk lacking
  a rendition.

Switching a book to Kokoro or Piper removes the quota ceiling entirely.

### 8.5 Job execution

Pipeline order: parsing and chunking (§5, §6) complete synchronously at upload for
the whole book, so the table of contents and reader text are available
immediately. Normalization (§7) and synthesis (§8) then run **per chunk**, with
normalization always preceding synthesis for a given chunk. A chunk already
carrying `normalizedText` skips straight to synthesis — which is why changing
voice never re-runs the LLM pass.

Both paths call the identical `synthesizeChunk(chunkId, providerId, voiceId)`
function. Only the invoker differs.

- **Client-driven (default).** The browser requests synthesis one chunk at a time,
  ordered by **playback urgency**: whatever the player needs next preempts the
  queue, with background fill proceeding in reading order behind it. Each request
  is short enough to stay within serverless time limits.
- **Queue (`REDIS_URL` set).** The same work function runs in a BullMQ worker with
  a concurrency cap, so the book continues processing with the tab closed.

## 9. Player and reader

**State:** a Zustand store holding `currentChunkIndex`, `isPlaying`, `speed`,
`voice`, `providerId`, and a decoded-buffer LRU cache. `useAudiobookPlayer` wraps
it and owns the scheduling loop, prefetch (decode N+1 and N+2 while N plays), and
priority-synthesis requests for chunks lacking renditions.

**Engine: HTML5 `<audio>` double-buffer.** Two alternating elements with
`preservesPitch = true`, giving browser-native, high-quality pitch correction at
0.75× / 1.0× / 1.25× / 1.5× / 2.0×. Chunk transitions carry 50–200 ms of slop.

This was an explicit tradeoff. Web Audio `AudioBufferSourceNode` offers
sample-accurate, genuinely zero-gap scheduling, but its `playbackRate` is naive
resampling that raises pitch — unusable for narration. Satisfying both would
require a SoundTouch phase vocoder in an AudioWorklet, the most complex frontend
component in the project. The double-buffer was chosen because chunk boundaries
fall at paragraph breaks, where a ~100 ms pause reads as natural narration rather
than a glitch. **No abstraction seam is built for a future worklet swap**; the
engine is already contained behind `useAudiobookPlayer` should that change.

**Seeking** uses a global timeline of summed `durationMs`, mapping a scrub
position to `(chunkIndex, offsetWithinChunk)`. Chunks without renditions render as
a distinct "not yet generated" region on the scrubber; seeking into one promotes
those chunks to the front of the synthesis queue rather than failing.

**Highlighting is sentence-level and estimated.** No available provider — Gemini,
Kokoro, or Piper — emits word-level timestamps. True word-level karaoke would
require forced alignment via something like Whisper, an entire additional pipeline
stage. Instead, elapsed time within a chunk is apportioned across
`sentenceOffsets` by character count. Over a 150–250 word chunk the drift stays
small, and it re-synchronizes exactly at every chunk boundary.

**UI:** library with upload dropzone; book view with chapter navigation from the
EPUB's own ToC, a scrollable reader pane highlighting the current sentence, and a
player bar with scrubber, voice selector (tone descriptions per voice), speed
control, and processing progress.

## 10. Error handling

Every stage degrades rather than dead-ends.

| Failure | Behavior |
|---|---|
| Invalid or corrupt EPUB | Rejected at upload with a specific message |
| Image-only spine document | Book flagged; no silent audio gap |
| Normalization under length guardrail | Retry once, then fall back to raw text |
| TTS 429 / 5xx | Exponential backoff with jitter |
| Quota exhausted | Book parks in `quota_exhausted`, resumable |
| Chunk permanently failed | Player steps over it; marked visibly in the reader |
| Adapter misconfigured | Fail fast at boot with a specific message |
| Book deleted | Orphaned storage objects cleaned up |

## 11. Testing

The `TtsProvider` adapter is what makes the system testable: `MockTtsProvider`
returns deterministic synthetic PCM, so the full pipeline — ingest → chunk →
normalize → synthesize → store → play — runs end to end with no API key and no
network.

- **Unit:** EPUB parser against both EPUB2 (`toc.ncx`) and EPUB3 (`nav.xhtml`)
  fixtures; chunker invariants (never splits mid-sentence, never crosses a
  chapter, stays within the word band); rules normalizer; PCM → WAV → MP3
  roundtrip.
- **Integration:** storage and database adapters against real local Postgres and a
  temporary directory.
- **E2E (Playwright):** upload a fixture EPUB, verify chapters and chunks, run
  mock synthesis, load the player.

## 12. Directory structure

```
epub-to-audiobook/
├── app/
│   ├── (auth)/signin/page.tsx
│   ├── api/
│   │   ├── auth/[...nextauth]/route.ts
│   │   ├── books/route.ts                  # POST upload+parse, GET list
│   │   ├── books/[id]/route.ts             # GET detail, DELETE
│   │   ├── books/[id]/process/route.ts     # POST enqueue (queue path)
│   │   ├── chunks/[id]/normalize/route.ts
│   │   ├── chunks/[id]/synthesize/route.ts
│   │   ├── audio/[renditionId]/route.ts    # stream (local storage path)
│   │   └── settings/route.ts
│   ├── library/page.tsx
│   ├── books/[id]/page.tsx                 # reader + player
│   ├── settings/page.tsx
│   └── layout.tsx
├── components/
│   ├── player/{PlayerBar,Scrubber,SpeedControl,VoiceSelector}.tsx
│   ├── reader/{ReaderPane,ChapterNav,SentenceHighlight}.tsx
│   ├── library/{BookCard,UploadDropzone,ProcessingProgress}.tsx
│   └── ui/
├── lib/
│   ├── adapters/
│   │   ├── index.ts                        # getAdapters()
│   │   ├── storage/{types,supabase,local}.ts
│   │   ├── tts/{types,gemini,kokoro,piper,webspeech,mock}.ts
│   │   ├── normalizer/{types,gemini,openrouter,rules}.ts
│   │   └── jobs/{types,client,bullmq}.ts
│   ├── epub/{parse,opf,nav,html-to-text}.ts
│   ├── text/{cleanup,sentences,chunk}.ts
│   ├── audio/{wav,mp3}.ts
│   ├── pipeline/{ingest,normalize,synthesize}.ts
│   ├── db/{schema,index}.ts
│   ├── crypto.ts
│   └── auth.ts
├── hooks/useAudiobookPlayer.ts
├── stores/playerStore.ts
├── worker/index.ts                         # BullMQ worker entrypoint
├── drizzle.config.ts
└── package.json
```

## 13. Dependencies

**Core:** `next`, `react`, `react-dom`, `typescript`, `tailwindcss`,
`lucide-react`, `zustand`

**Auth & data:** `next-auth@5`, `@auth/drizzle-adapter`, `drizzle-orm`,
`drizzle-kit`, `postgres`

**EPUB:** `jszip`, `fast-xml-parser`, `node-html-parser`

**Audio:** `lamejs`

**Providers:** `@google/genai`; optional `@supabase/supabase-js`, `bullmq`,
`ioredis`, `kokoro-js`

**Testing:** `vitest`, `@testing-library/react`, `@playwright/test`

## 14. Environment variables

| Variable | Required | Purpose |
|---|---|---|
| `DATABASE_URL` | yes | Postgres connection (Supabase or self-hosted) |
| `AUTH_SECRET` | yes | Auth.js session signing |
| `ENCRYPTION_KEY` | yes | AES-GCM key for stored API keys |
| `GEMINI_API_KEY` | no | Server default; users may override per account |
| `ALLOWED_EMAILS` | no | Sign-in allowlist; empty means open |
| `SUPABASE_URL`, `SUPABASE_SERVICE_KEY` | no | Selects Supabase Storage |
| `LOCAL_STORAGE_DIR` | no | Selects filesystem storage |
| `REDIS_URL` | no | Selects the BullMQ job runner |
| `TTS_PROVIDER` | no | Default TTS provider |
| `NORMALIZER_PROVIDER` | no | Default normalizer |
| `OPENROUTER_API_KEY` | no | OpenRouter normalizer |

## 15. Implementation phasing

This is a large system. The implementation plan should build it in vertical slices
that each end in something runnable, rather than completing each layer across the
whole app before moving on.

1. **Skeleton and data layer** — Next.js project, Tailwind, Drizzle schema,
   migrations, Auth.js with the allowlist, `getAdapters()` factory with the
   database and local-filesystem storage implementations.
2. **Ingestion** — EPUB parser, shared cleanup, chunker, with fixture-based tests.
   Deliverable: upload a book and browse its chapters and text, no audio.
3. **Synthesis core** — `TtsProvider` interface, Mock and Gemini implementations,
   WAV wrapping, MP3 encoding, rendition storage, the client-driven job runner.
   Deliverable: generate and download audio for a single chunk.
4. **Normalization** — `TextNormalizer` interface with the rules-only and Gemini
   implementations, plus the length guardrail.
5. **Player and reader** — Zustand store, `useAudiobookPlayer`, double-buffer
   engine, scrubber, voice and speed controls, sentence highlighting.
   Deliverable: the complete listening experience.
6. **Alternative adapters** — Supabase Storage, BullMQ job runner and worker,
   Kokoro, Piper, OpenRouter. Each is additive and touches no downstream code.

Phases 1–5 constitute a usable product; phase 6 is what makes the self-hosted
profile and the free-synthesis path work.
