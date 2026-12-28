# Funnel events — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Twelve funnel events are logged through the existing logging pipeline with `userId` and (where there is one) `bookId`, durably counted, and shown to the admin on /logs as counts per day. No third-party analytics.

**Spec:** owner brief item 11 (0.5 day): "upload_started, upload_succeeded, upload_failed, duplicate_blocked, model_download_started, model_download_completed, first_passage_generated, first_play, played_2_minutes, second_book_uploaded, note_created, focus_mode_entered. Add a simple admin-only count view on /logs grouped by day."

**Architecture:** Every event is an ordinary log event (`event: 'funnel.<name>'`, level `info`), emitted with the server logger (`log.log` in a route, or `getLogger()`), or from the browser with `clientLog` (which posts to `/api/logs`; that route stamps the real `userId` — a client cannot attribute to anyone else). The pipeline's sinks today are stdout, an in-memory ring of 500 (cleared on restart) and, in dev only, a file — none of which can answer "how many per day over two weeks". So a new **funnel sink** (`lib/log/sinks/funnel.ts`) is added to `selectSinks`: for any event whose name is one of the twelve and which carries a `userId`, it inserts a row into a new `funnel_events` table, fire-and-forget. The /logs page reads counts grouped by day from that table.

## Facts

- Logger: `lib/log/index.ts` (`selectSinks`, `getLogger`), `lib/log/types.ts` (`LogSink.write` must not throw; the logger disables a sink that does), sinks in `lib/log/sinks/`. Client: `lib/log/client.ts` `clientLog`. Ingest: `app/api/logs/route.ts` (stamps `userId`, `origin: 'client'`).
- /logs: `app/logs/page.tsx`, admin-gated (`isAdminEmail`, 404 otherwise). Shows the ring.
- Migrations: drizzle, `lib/db/schema.ts`, `drizzle/` (latest 0024). `drizzle.config.ts` reads `process.env.DATABASE_URL`. **Apply to BOTH databases** without printing secrets: `set -a; . ./.env; set +a; npx drizzle-kit migrate; echo "exit=$?"; DATABASE_URL="$DATABASE_URL_TEST" npx drizzle-kit migrate; echo "exit=$?"`. `drizzle-kit generate` is interactive on apparent renames; this is a new table, so one generate is fine.
- Hook points (verify each; names may differ slightly):
  - Upload: `lib/upload/client.ts` `uploadBook` (start; failure path) and `components/library/UploadDropzone.tsx` (catch: `DuplicateUploadError` vs other). Server: `app/api/books/route.ts` POST (409 duplicate), `app/api/books/[id]/finalize/route.ts` (success).
  - Model download: `lib/adapters/tts/kokoro.ts` `load()` (logs `tts.model.load.started/succeeded`); "download" only when the model was NOT already cached — `lib/model-cache.ts` `modelCached(dtype)`.
  - First passage: the server route where a generated passage's rendition row is created/recorded for the user (find it: `grep -rn "insert(audioRenditions)" lib app`).
  - Play: `components/player/PlayerBar.tsx` / `stores/playerStore.ts` / the audio element hooks — find where playback starts and where position advances.
  - Notes: `app/api/marks/route.ts` (create with a note) and `app/api/marks/[id]/route.ts` (update that adds a note to a mark that had none).
  - Focus: `stores/readerStore.ts` `setFocus` / `components/reader/FocusMode.tsx`.

## Global Constraints

- Branch `feat/funnel-events` off `main`. Never commit to `main`; `.env` never staged or printed.
- Event names, exactly, prefixed `funnel.`: `funnel.upload_started`, `funnel.upload_succeeded`, `funnel.upload_failed`, `funnel.duplicate_blocked`, `funnel.model_download_started`, `funnel.model_download_completed`, `funnel.first_passage_generated`, `funnel.first_play`, `funnel.played_2_minutes`, `funnel.second_book_uploaded`, `funnel.note_created`, `funnel.focus_mode_entered`. One exported const list in `lib/log/funnel.ts` (with the order used by the view) — the sink and the view both read it.
- Where emitted (server-side wherever the server can know; client-side only for what only the browser sees):
  - `upload_started` — client, at the start of `uploadBook` (no bookId yet; include `bytes`).
  - `upload_succeeded` — server, finalize route, with bookId.
  - `upload_failed` — client, when an upload fails for any reason other than duplicate (include a short `reason`, the error message cut to 120 chars; with bookId if one was created).
  - `duplicate_blocked` — server, books POST 409, with the existing book's id as bookId.
  - `second_book_uploaded` — server, finalize route, when this user now has exactly 2 books with status ready (once per user, see dedupe).
  - `model_download_started` / `model_download_completed` — client, in `KokoroTtsProvider.load()`, only when `modelCached(dtype)` was false at the start; include `device`, `dtype`, and on completion `durationMs`.
  - `first_passage_generated` — server, where a rendition is recorded, when it is this user's first rendition ever, with bookId.
  - `first_play` — client, the first time playback actually starts in a page session, with bookId (server dedupes to once per user).
  - `played_2_minutes` — client, once 120 s of actual playback time has accumulated in a page session (count real advancing playback, not wall time while paused), with bookId (deduped per user).
  - `note_created` — server, when a mark is created with a non-empty note, or updated from no note to a non-empty note, with bookId.
  - `focus_mode_entered` — client, each time focus mode turns on, with bookId.
- Dedupe: `first_passage_generated`, `first_play`, `played_2_minutes`, `second_book_uploaded` are once per user — enforced in the table by a partial unique index on `(user_id, event)` for those four, inserted with `ON CONFLICT DO NOTHING`. Everything else counts every occurrence.
- Table `funnel_events`: `id uuid pk default random`, `user_id` (fk users, on delete cascade), `book_id uuid null` (NO fk — a deleted book must not erase its funnel history), `event text not null`, `created_at timestamptz not null default now()`; index on `(created_at)`; the partial unique index above.
- The sink never throws and never logs through the logger on failure (that would recurse) — `console.error` once per failure kind is fine. It ignores events without a `userId` or whose name is not in the list. In tests (`NODE_ENV === 'test'`) `selectSinks` must not add it unless asked, so unrelated tests do not write rows — give `selectSinks` the choice via env (e.g. add it when `FUNNEL_SINK !== 'off'` and not in test) and let the sink's own test construct it directly.
- The view on /logs, above the event ring: a section "Funnel, last 14 days", a table with one row per day (newest first, days with no events still shown as zeros) and one column per event in the funnel order (short headers, full name in `title`/`abbr`), plus a Total row. Wrap it in `overflow-x-auto`; tabular numerals (`tnum`); zeros in `text-ink-faint`. Server-side query: `select date_trunc('day', created_at at time zone 'UTC') as day, event, count(*) … where created_at >= now() - interval '14 days' group by 1,2`. Admin gating is the page's existing gate — do not add a new route.
- Privacy: no text content, file names or note text in any funnel event.
- Commit style: lowercase imperative subject under ~60 chars, why-body wrapped at 72, trailer exactly `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Test budget (HARD RULE, verbatim from the owner):
  1. Run a test ONLY right after a code change that alters the app's behaviour. Never re-run a test on code that hasn't changed since it last passed — not to "confirm", not after a revert.
  2. TDD/mutation checks: RED run (new test, before the fix), GREEN run (after the fix), one run with the mutation applied. After reverting the mutation, do NOT re-run — confirm the revert with `git diff` instead.
  3. Comment-, copy-, docs- or type-only edits: `npm run typecheck` at most, no vitest.
  4. The full `npm test` + `npm run build:verify` run ONCE, after the whole set of changes for a branch is done, right before pushing. CI reruns everything on the PR.
  5. Reviewers and re-reviewers never run tests or builds.
- Never pipe a command whose exit status matters; use `; echo "exit=$?"`. Prefix vitest with `LIMIT_DISK_FLOOR_BYTES=1`.

---

### Task 1: Table, sink, counts

**Files:** `lib/db/schema.ts`, new migration (generate), `lib/log/funnel.ts` (names + `funnelCounts(days)` query), `lib/log/sinks/funnel.ts`, `lib/log/index.ts`, test `lib/log/__tests__/funnel.test.ts` (DB-backed, like other DB tests in the repo — copy their setup/cleanup pattern)

- [ ] Generate the migration; apply to BOTH databases (command above); check both exits are 0.
- [ ] One test (decision: funnel events land once-per-user where they should and are counted per day): construct the sink, write `funnel.first_play` twice and `funnel.focus_mode_entered` twice for one test user plus an unrelated `tts.model.load.started` and an event with no userId; await the sink's pending writes (expose a `flush()` for tests); `funnelCounts(14)` for today shows first_play 1, focus_mode_entered 2, nothing else. RED, GREEN, mutation (drop the ON CONFLICT / unique index usage) → fails; revert, `git diff`.
- [ ] Commit `feat: record funnel events durably`.

### Task 2: Emit the twelve

**Files:** the hook points above; `lib/log/client.ts` only if a helper `funnel(name, fields)` makes call sites one line (optional, both client and server helper are fine).

- [ ] No new test per call site (they would restate one line each). ONE test for the only non-trivial client logic, `played_2_minutes`: extract the accumulation into a tiny pure helper (e.g. `createPlayClock()` with `tick(positionMs, playing)` returning true exactly once when ≥120 000 ms of advancing playback has accumulated; seeks and pauses do not count) and test it. RED/GREEN/mutation (count wall time while paused) → fails.
- [ ] Run once: `LIMIT_DISK_FLOOR_BYTES=1 npx vitest run lib/log lib/upload lib/adapters/tts components/player components/reader components/library app/api; echo "exit=$?"`; typecheck once.
- [ ] Commit `feat: log the funnel at each step`.

### Task 3: The count view

**Files:** `app/logs/page.tsx` (+ a small server component `components/logs/FunnelCounts.tsx` if it keeps the page readable)

- [ ] No vitest for the table markup (typecheck only); the controller checks it in the browser.
- [ ] Commit `feat: funnel counts by day on the logs page`.

### Task 4 (controller): verify and PR
- [ ] Full suite + `build:verify` once.
- [ ] Chrome (admin account): upload a book, hit a duplicate, open it, enter focus mode, add a note, play; /logs shows those counts for today. Check that no event carries text content.
- [ ] Push, PR, CI, merge.
