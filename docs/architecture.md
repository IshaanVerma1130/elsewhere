# System architecture

Elsewhere is a small database application with a heavy client. The browser
opens the book, generates the narration and usually keeps the audio. The
server stores text, says what work is left, and records what exists.

```mermaid
flowchart LR
  subgraph Browser["Reader's browser"]
    Open["Open the book<br/>foliate-js, PDF.js"]
    Run["Generation loop"]
    Worker["Voice worker<br/>Piper (CPU) or Supertonic (GPU)"]
    IDB[("IndexedDB<br/>audio")]
    Player["Reader and player"]
  end
  subgraph Server["Next.js server"]
    API["Route handlers"]
    PG[("Postgres<br/>text, positions, records")]
    Files[("File store<br/>disk or R2")]
  end
  HF["Hugging Face<br/>voice models"]
  Gut["Gutendex<br/>Gutenberg catalogue"]

  Open -->|cleaned text, blocks, images| API
  Run -->|prepare a passage| API
  Run --> Worker
  HF -->|once per voice| Worker
  Worker -->|PCM to MP3| IDB
  IDB -.->|only books moved to the cloud| API
  IDB --> Player
  API --> PG
  API --> Files
  API --> Gut
```

## Three decisions everything else follows from

1. **Speech is synthesised on the client.** Narration costs the server
   nothing per book, so there is no per-character bill and no job queue.
2. **Each book chooses where its audio lives.** The default is the reader's
   own browser. Moving a book to the cloud puts it in the server's file store,
   under a per-account cap.
3. **Plain text is the spine.** Every chapter has one plain string. Passages,
   sentences, word timings, highlights, bookmarks and formatting are all
   ranges over it, so none of them can disagree about where they are.

## The stack

| Layer | What |
|---|---|
| App | Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS 4 |
| Client state | Zustand stores in `stores/` |
| Database | Postgres through Drizzle ORM (`lib/db/schema.ts`, `drizzle/`) |
| Auth | Google sign-in through Auth.js, with database sessions |
| Book parsing | foliate-js (vendored) and PDF.js, in the browser |
| Speech | ONNX Runtime Web in a Web Worker, on WASM or WebGPU |
| File store | Local disk, or Cloudflare R2 |
| Languages | next-intl: English, French, German, Spanish, Simplified Chinese |
| Store | A self-hosted Gutendex over Project Gutenberg's catalogue |

## Where things are

| Path | Holds |
|---|---|
| `app/` | Pages and API routes |
| `components/` | UI, by area: `reader`, `player`, `synthesis`, `library`, `store` |
| `hooks/`, `stores/` | Client behaviour and state |
| `lib/book`, `lib/epub`, `lib/pdf` | Opening a book: markup in, text and blocks out |
| `lib/text` | Cleaning, sentence splitting, chunking, narration rules |
| `lib/adapters` | Swappable parts: `tts`, `normalizer`, `storage` |
| `lib/synthesis`, `lib/audio` | The generation loop, encoding, browser storage, moves, export |
| `lib/player`, `lib/read-along` | The timeline, playback and word highlighting |
| `lib/pipeline` | Server side of ingest and of preparing passages |
| `lib/api`, `lib/ratelimit` | The wrapper every route uses, and its limits |
| `vendor/` | Third-party source kept in the repository |
| `messages/`, `i18n/` | Translations |
| `deploy/`, `docker/`, `scripts/` | Running it, and tools |

## The life of a book

**1. Upload.** The browser reads the file, hashes it and extracts chapters,
formatting and images. Only the results are sent: the original file never
reaches the server.

| Request | Carries |
|---|---|
| `POST /api/books` | Title, author, stylesheet, file hash. The hash finds duplicates and resumes an interrupted upload |
| `POST /api/books/[id]/chapters` | Chapters in batches of up to about 1 MB. The server [cuts them into passages](chunking.md) |
| `POST /api/books/[id]/images` | One picture each. A failed picture never fails the book |
| `POST /api/books/[id]/finalize` | Marks the book ready |

**2. Generate.** The browser walks the passages one at a time:

```mermaid
sequenceDiagram
  participant B as Browser
  participant S as Server
  participant W as Voice worker
  B->>B: Already hold this passage? Skip it
  B->>S: POST /api/chunks/[id]/prepare
  S-->>B: Text as it should be spoken, and its edit map
  B->>W: Synthesise
  W-->>B: PCM and word timings
  B->>B: Encode to MP3 in a worker
  B->>S: POST /api/chunks/[id]/rendition (duration, timings)
  B->>B: Store the MP3 in IndexedDB
```

The order of the last two steps is deliberate. If the tab dies between them
there is a record with no audio, which the next run simply regenerates. The
other way round would leave audio the server never learns about, and a gap
nobody can explain.

The loop lives in a module-level controller, not a component, so it survives
navigation inside the app. Five failures in a row stop the run.

**3. Listen.** `GET /api/books/[id]/manifest` lists every passage with its
duration. The player lays them end to end on one timeline and estimates the
length of passages not made yet, so the scrubber does not jump as they arrive.

## Data model

| Table | Holds |
|---|---|
| `books`, `chapters`, `chunks` | The book, its chapters (text, blocks, cleaned HTML) and its passages |
| `audio_renditions` | One row per passage, engine and voice. `storage_key` is null when the audio is in a browser |
| `storage_reservations` | Cloud space promised to a book before its audio arrives |
| `highlights`, `bookmarks`, `playback_positions` | The reader's marks and place, as offsets into a passage |
| `book_images` | Keys into the file store, never bytes |
| `narration_usage` | Hours narrated, kept after a book is deleted |
| `subscriptions`, `paddle_events` | Membership, written only from verified webhooks |
| `rate_limits`, `funnel_events` | Request counters and product events |

## Device and cloud audio

A book's audio has one home at a time: a particular browser, or the cloud.

- **Device.** MP3s stay in IndexedDB. The server holds durations and timings
  only, so another device can show the book but has to generate its own audio.
- **Cloud.** Space is reserved first, so a book that will not fit is refused
  before anything is uploaded. An outbox in IndexedDB uploads passages in the
  background and survives a closed tab. The local copy goes once the server
  confirms.

## Security model

- **Every query is scoped by user.** Another person's row answers 404, never
  403, because a 403 confirms it exists.
  `app/__tests__/auth-coverage.test.ts` checks the guard on every route and
  page.
- **Sign-up fails closed.** Nobody can sign in unless `ALLOW_PUBLIC_SIGNUP` is
  `true`.
- **Routes share one wrapper.** `withRoute` adds a request id, timing, error
  logging and rate limits. It does not authenticate; each handler calls
  `requireUserId` itself, where the test can see it.
- **Books are untrusted input.** Their HTML and CSS are cleaned before they
  are rendered, and their images are served under a sandboxing content policy.
- **Personal API keys are encrypted at rest** with `ENCRYPTION_KEY`.
- **IP addresses are hashed** before they reach the rate limiter.

## Cross-origin isolation

ONNX Runtime only uses several cores if the page has `SharedArrayBuffer`, and
browsers only allow that on an isolated page. `next.config.ts` therefore sends
COOP and COEP headers everywhere except the pages that embed another origin
(sign-in, pricing, the home page). Anything cross-origin added to an isolated
page must send CORP or CORS headers, or it will not load.

## Compatibility contracts

These are relied on by data already on people's devices:

- Rendition keys (passage, engine, voice) and storage keys never change.
- Browser database, event and storage names never change, not even with the
  brand (`app/__tests__/brand.test.ts`).
- Schema changes are additive, so any release can be rolled back.

[RELEASES.md](../RELEASES.md) records what each release does to them.
