# Backend performance measurement — 22 September 2026

Evidence gathered ahead of launch hardening. This is the backend half —
Postgres query behaviour and `/api/health` under concurrent load. A
"Frontend" section covering the reader and player in a real browser is
**pending**, to be appended separately against a signed-in session.

No application code changed in this pass. Where something looks worth
fixing it is recorded and ranked, not fixed.

## Method

Measured against the shared dev Postgres (`audiobook-postgres`, database
`audiobook`), which holds one real book: *The New Trading for a Living*,
1,306 chunks, 87 chapters, 32 audio renditions, one user, one active
voice (`kokoro` / `af_heart`). `docker` was reached via
`~/.docker/bin/docker` per the environment notes; `.env` was read for
connection shape only, never printed.

`/api/health` was load-tested against `PORT=3100 npm run dev` in this
worktree — its own `.next`, nothing else on 3100, killed at the end of
the run (confirmed below).

**pg_stat_statements could not be enabled.** Turning it on requires
`shared_preload_libraries = 'pg_stat_statements'` in `postgresql.conf`,
which only takes effect after a Postgres restart — and this container is
shared with the other checkout's session, which the harness correctly
refused to let this task restart. `ALTER SYSTEM SET` was issued and then
reset back to empty before any restart happened, so the shared container
carries no pending change from this pass.

In its place: each hot statement was run under `EXPLAIN (ANALYZE,
BUFFERS)`, cold then warm, and the warm figure is reported as the
statement's per-call cost. "Total time" ranking below is *reasoned from
the code's own call pattern* (how often each query fires per page load,
per generation run, per audio segment) rather than measured from live
traffic — see Limitations.

There was no real traffic to generate: the app requires Google sign-in,
which this task does not have. Per the task instructions, query load was
synthesised by reading the query-construction call sites
(`lib/player/manifest.ts`, `lib/reader/highlights.ts`,
`lib/audio/access.ts`, `lib/player/position.ts`, `lib/limits.ts`) and
running the equivalent SQL directly. **This is not a production
profile.**

## 1. The query mix, and why it's synthetic

Five statements cover essentially everything the reader and player do
against Postgres:

| Query | Source | Fires |
|---|---|---|
| `bookManifest` | `lib/player/manifest.ts` | Once per page load (server component), then again on the client at most every 10s while a generation run is in flight (`PlayerBar.REFRESH_THROTTLE_MS`) |
| `canUserAccessKey` | `lib/audio/access.ts` | Once per `GET /api/audio/[key]` — once per audio segment the player fetches |
| `listMarks` | `lib/reader/highlights.ts` | Once per page load |
| `charactersUsed` / `assertCanGenerate` | `lib/limits.ts` | Once per book upload or per chunk-generation request, not per page view |
| `getPosition` / `savePosition` | `lib/player/position.ts` | Once per page load; save is client-driven, cadence not found in code (no `setInterval` — driven by `timeupdate`/pause/beacon) |

Warm per-call latency, measured with `EXPLAIN (ANALYZE, BUFFERS)` against
the one real book:

| Query | Latency | Buffers (shared hit) | Seq Scan present? |
|---|---:|---:|---|
| `bookManifest` (chunks ⋈ chapters ⋈ audio_renditions) | 2.7 ms | 2,073 | chunks, audio_renditions |
| `charactersUsed` (chunks ⋈ books, sum) | 2.1 ms | 1,854 | chunks, books |
| `listMarks` (highlights) | 0.05 ms | 4 | none |
| `getPosition`'s ownership check (books) | 0.02 ms | 1 | books (trivial) |
| `canUserAccessKey` (audio_renditions ⋈ chunks ⋈ books) | 0.05 ms | 1 | audio_renditions |

Reasoning about *total* exposure from call pattern rather than measured
total time: `bookManifest` is the most expensive single call **and** the
one most likely to repeat — every 10s throughout a multi-minute
generation run, each time pulling the full book's text out of Postgres
into the Node process (see below). `canUserAccessKey` is cheap per call
today only because the table it scans has 32 rows; it is the only one of
the five with no index support for the column it filters on, so its cost
is not bounded by today's data — see finding #1.

### `bookManifest` pulls the whole book's text, twice — server-side only

The query selects both `raw_text` and `normalized_text` for every chunk,
even though the caller only ever uses one (`r.normalizedText ??
r.rawText`, `manifest.ts:109`). For this book that is:

```
683 kB  — text actually used (coalesce(normalized_text, raw_text))
700 kB  — raw_text + normalized_text summed (what the query actually ships)
```
**This cost stays on the server.** `ManifestEntry` (`manifest.ts:6-33`)
carries `textLength: (r.normalizedText ?? r.rawText).length` — a number,
not the text — and the route
(`app/api/books/[id]/manifest/route.ts:33`) serialises only `{ entries
}`. Neither `raw_text` nor `normalized_text` reaches the client; nothing
about this is a payload or bandwidth problem for the browser. The waste
is confined to the Postgres→Node path: the extra column costs query
execution time and network time between Postgres and the app server, and
the driver still has to parse and allocate the full 700 kB of text in
Node before `bookManifest()` maps every row down to a `textLength`
integer and lets all of it get garbage-collected. Of the 700 kB shipped,
683 kB (`coalesce(normalized_text, raw_text)`) is the text the function
actually reads to compute that length; the other **17 kB — 2.4% of the
700 kB — is the redundant second column with no use anywhere in this
call**, parsed and allocated purely to be thrown away. (The 683 kB
itself is also discarded once `.length` is taken, which is a separate,
larger observation than this fix addresses — see the note on the ranked
item below.)

That per-call waste repeats however many 10-second refreshes a
generation run takes. **Inference, not measured:** no generation run was
timed in this pass; on this book (1,306 chunks) a full run *plausibly*
exceeds ten minutes given the per-chunk synthesis work described
elsewhere in the codebase, which would put a single run at 60+ manifest
refetches, each re-parsing the same redundant 17 kB server-side for no
purpose. Treat the "60+" figure as an order-of-magnitude estimate to
motivate the fix, not a measurement.

## 2. Index coverage on the hot statements

Schema has three relevant indexes already: `chunks_book_idx (book_id)`,
`chapters_book_idx (book_id)`, `highlights_book_idx (user_id, book_id)`,
plus the implicit index from `renditions_chunk_provider_voice_uq
(chunk_id, provider_id, voice_id)` that covers chunk-id lookups on
`audio_renditions`.

**`bookManifest` and `charactersUsed` both Seq Scan `chunks` despite
`chunks_book_idx` existing.** This is the planner making the *correct*
choice on this dataset, not a missing index: there is exactly one book,
so `WHERE book_id = $1` matches 1,306 of the table's 1,306 rows — 100%
selectivity, where an index scan would cost more than a scan. This
result says nothing about production, where `chunks_book_idx` would
engage as soon as a user's or the table's book count makes the filter
selective. Not independently verifiable here — see Limitations.

**`canUserAccessKey` Seq Scans `audio_renditions` filtering on
`storage_key`, and there is no index on that column at all** —
confirmed with `\d audio_renditions`: the only indexes are the primary
key (`id`) and the compound unique constraint on `(chunk_id, provider_id,
voice_id)`, neither of which helps a `WHERE storage_key = $1` lookup.
Unlike the `chunks` scans above, this one does **not** self-correct with
more books: `audio_renditions` is not scoped to a book or a user until
the join runs, so every `GET /api/audio/[key]` request — the single
hottest authenticated path when someone is actually listening — does a
full-table scan that grows with the total renditions generated across
**every** account, not just the requester's. At 32 rows it costs nothing
measurable; it is a straight-line liability as the table grows. This is
the top finding of this pass — see the ranked list.

**`getPosition`'s ownership check Seq Scans `books`.** Also
dataset-driven: one row in the table. `books_user_idx (user_id)` exists
and the PK covers `id`; either would be picked up once there's more than
one book to distinguish.

**`listMarks` uses `highlights_book_idx` correctly** — an Index Scan,
0.05 ms, no seq scan. Confirmed fine as specified in the schema's own
comment ("a highlight is read on almost every page render, and a join is
a place to forget the scope").

## 3. Concurrency against `/api/health`

`autocannon`, 20s each, against `PORT=3100 npm run dev` (dev-mode Next,
not a production build — see Limitations). `/api/health` does `select 1`
against the pool (`postgres(url, { max: 5 })`, `lib/db/index.ts:12`) and
nothing else.

| Concurrency | p50 | p97.5 | p99 | Max | Avg req/s | Errors |
|---:|---:|---:|---:|---:|---:|---:|
| 10 | 16 ms | 27 ms | 32 ms | 85 ms | 558 | 0 |
| 25 | 39 ms | 61 ms | 67 ms | 385 ms | 601 | 0 |
| 50 | 66 ms | 127 ms | 142 ms | 828 ms | 653 | 0 |

No connection errors or timeouts at any level — the dev server's log
shows nothing matching `error`/`ECONNREFUSED`/`timeout` across all three
runs, and `pg_stat_activity` showed 6 open connections during the test
window, well under both the pool's `max: 5` *per instance* and Postgres's
`max_connections = 100`.

Two things stand out, both **fine** rather than concerning at this scale:
latency scales roughly linearly with concurrency (p50 16→39→66ms across
10→25→50), and throughput barely moves (558→601→653 req/s) — the app is
not saturating anything at 50 concurrent `select 1`s, dev-mode Next's own
per-request overhead is the dominant cost here, not the database. This
says only that a `max: 5` pool comfortably serves 50 concurrent trivial
queries; it says nothing about 50 concurrent `bookManifest` calls, which
was not tested (would need a signed-in session).

## 4. Table, index and per-book storage

```
relation            total     table    index+toast   rows
book_images         83 MB     336 kB   83 MB          109 (stat) / 90 (actual)
chunks              17 MB     14 MB    2.5 MB         1,306
chapters            1.3 MB    696 kB   632 kB         87
audio_renditions    352 kB    8 kB     344 kB         32
books                176 kB    8 kB    168 kB         1
playback_positions   64 kB    8 kB     56 kB          1
highlights           48 kB    8 kB     40 kB          0
--------------------------------------------------------------
database total: 110 MB
```

`book_images`'s 83 MB is misleading as a "per book" figure: the live
image bytes for this book sum to 2,135 kB across 90 images (avg 24 kB
each — cover plus in-text figures), but the table's TOAST relation alone
is 82 MB. That is roughly 40× bloat, and `n_dead_tup` is currently 0
(autovacuum already ran), so it isn't ordinary dead-tuple slack — it's
consistent with this being a dev database that has ingested this book
repeatedly while the ingest pipeline was being built, each pass leaving
TOAST pages that a plain `VACUUM` doesn't return to the OS. **Not
representative of a real book's storage cost.**

Audio bytes are not counted here because they aren't server-side to
count — `storageKey` was null on the sampled rows, consistent with
browser-storage mode (schema comment on `audioRenditions.storageKey`:
"the listener's own IndexedDB holds them, and the server never sees a
byte of audio").

**A realistic per-book Postgres figure**, reading live data rather than
the bloated TOAST size: ~14 MB chunk text + ~2 MB images + <1 MB
chapters/metadata ≈ **17 MB per book of this size** (700k characters).
`LIMIT_CHARACTERS` defaults to 4,000,000 (`lib/limits.ts:37`, "five books
of text"), which puts a single account's Postgres footprint at roughly
80–100 MB at the cap — small next to the 83 MB of bloat sitting in this
one dev row, which is the more urgent number to look at.

## What was measured and found fine

- **`listMarks` and the highlights index.** Exactly as the schema comment
  promises: index-scanned, sub-tenth-millisecond, no seq scan. The
  `(user_id, book_id)` compound index does its job.
- **`chunks_book_idx` / `chapters_book_idx` existing at all.** Both cover
  their hot-path `WHERE book_id = $1` filters; the seq scans seen here
  are a one-book dataset artifact, not evidence the indexes are wrong or
  unused.
- **Connection pool headroom.** `max: 5` per instance served 50
  concurrent `/api/health` requests with zero errors and linear (not
  exponential) latency growth — no sign of pool exhaustion or queuing
  collapse at this concurrency and this query shape.
- **`playback_positions` and `books` ownership checks.** Both go through
  a primary key or an existing index path; nothing here needs a new
  index regardless of scale.
- **No N+1 query patterns found** in the five call sites read for this
  pass — `bookManifest` in particular does the whole book in one
  round trip via joins, not a query per chunk.

## Ranked list — worth fixing, with estimate

1. **Add an index on `audio_renditions.storage_key`.** The only query on
   the hottest authenticated path (`canUserAccessKey`, called on every
   audio segment fetch) filters on a column with zero index coverage, on
   a table that is not scoped by user or book until after the scan. Cost
   today is invisible (32 rows); cost at scale is a full scan of every
   rendition ever generated, by anyone, on every audio request. Fix is a
   one-line `unique` or plain `index` migration
   (`index('audio_renditions_storage_key_idx').on(t.storageKey)` —
   probably `unique`, since a storage key should not collide). **Est: 30
   minutes** including a migration split (per the project's own note on
   `drizzle-kit generate` prompting interactively on anything that looks
   like a rename — this is a pure add, so it shouldn't trigger that, but
   worth generating in isolation to check).

2. **Stop selecting both `raw_text` and `normalized_text` in
   `bookManifest`.** Server-side cost only — the text never reaches the
   client, only a `textLength` integer does. Of the 700 kB the query
   ships per call on this book, ~17 kB (2.4%) is the redundant second
   column, parsed and allocated in Node for no use — `coalesce()` on the
   two columns removes exactly that slice. Multiplied by up to one
   refetch per 10 seconds for the length of a generation run (an
   estimated, unmeasured 60+ refetches on a book this size), that's
   repeated query time and GC churn on the app server for no downstream
   benefit. Fix is `sql`-side `coalesce(normalized_text, raw_text)` as a
   single selected column, or trimming to whichever the caller needs.
   **Est: 1–2 hours**, mostly updating the two call sites and their tests that
   currently assert on the separate fields.

3. **Confirm `chunks_book_idx` / `chapters_book_idx` actually get used
   in production.** Not fixable from here — this dev database can't
   produce a multi-book, multi-tenant selectivity profile to prove the
   planner will pick the index over a scan once it should. **Est: 0
   engineering time**, but flag it: re-run `EXPLAIN ANALYZE` on
   `bookManifest` and `charactersUsed` once there are several books
   loaded (a handful is enough to change selectivity) and confirm the
   plan flips to an Index Scan.

4. **Investigate the `book_images` TOAST bloat before trusting any
   Postgres storage estimate from this database.** 82 MB of TOAST behind
   2 MB of live image bytes suggests repeated re-ingest during
   development inflated this table specifically. `VACUUM FULL
   book_images` would reclaim it (locks the table; fine on a dev
   database, not something to run against production casually). **Est:
   5 minutes to run, but do it before quoting any "MB per book" figure
   from this database again** — the 17 MB/book figure above already
   works around this by reading live bytes instead of relation size, but
   the next person measuring this table by `pg_total_relation_size`
   alone will get a number that's wrong by 40×.

5. **Re-run the concurrency test against `/api/books/[id]/manifest` and
   `/api/audio/[key]`, not just `/api/health`.** `/api/health` does
   `select 1` and tells us nothing about the pool under the app's actual
   query shapes — the two queries this pass flagged as expensive
   (`bookManifest`'s 2.7 ms / 700 kB server-side query cost, and the
   missing `storage_key` index) were never put under concurrent load.
   **Est:
   needs a signed-in session or a seeded auth cookie; roughly an hour
   once that's available** — natural to combine with Task 2's pending
   frontend half, since both need a real sign-in.

## Limitations

- **No `pg_stat_statements`.** The container is shared with another
  active session; enabling it needs a Postgres restart, which the task
  environment correctly refused as "interfere with workloads." Every
  "total time" claim in this document is reasoned from code call sites,
  not measured from aggregated statement statistics. A follow-up that
  owns the Postgres container exclusively (or a maintenance window
  coordinated with the other session) should redo step 2 for real.
- **One book, one user, one voice.** Every seq-scan-vs-index-scan
  observation on `chunks`, `chapters` and `books` is a function of this
  database currently holding a single row's worth of "many" — those
  conclusions do not transfer to production without re-measuring at
  realistic scale.
- **No real query traffic.** Per the task instructions, the query mix
  was synthesised by reading the app's own query-construction code and
  running equivalent SQL directly against Postgres, and `/api/health`
  concurrency was substituted for real endpoint load because reaching
  any authenticated route needs a Google sign-in this task does not
  have. This is **not** a production profile.
- **`next dev`, not a production build.** The concurrency numbers in
  section 3 include dev-mode overhead (no minification, on-demand
  compilation, React dev checks) that a production deployment would not
  pay. Relative shape (linear latency growth, flat throughput, zero
  errors) is probably informative; absolute millisecond figures are not.
- **Frontend section pending**, to be appended by a separate pass against
  a real signed-in session per the task's step 5 (Chrome Performance
  panel: cold load, 30s of playback, `useChunkBars` placement cost,
  memory over a 10-minute session, throttled/mobile viewport).

## Frontend

*Pending — to be added.*
