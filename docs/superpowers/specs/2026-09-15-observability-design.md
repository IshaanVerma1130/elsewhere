# Observability — Design

**Status:** proposed
**Date:** 2026-09-15
**Supersedes:** nothing. Extends `2026-09-12-epub-to-audiobook-design.md`.

## 1. Problem

The app has essentially no logging. One `console.error`, added the same day this was written. No error boundaries anywhere — a React render error is a white screen with nothing recorded. Thirteen route handlers each catch their own exceptions and return a generic 500 JSON body, discarding the cause. Sixty-one `catch` sites across the codebase, almost none of which record anything.

Every incident so far has been invisible unless someone happened to be watching a terminal:

- A stale `node_modules/.cache` made every `/api/auth/*` route return 500. The only evidence was a `TypeError` in the dev server's stdout. Sign-in was completely broken and the app surfaced nothing.
- Kokoro's `generate()` hangs forever in Safari. There was no telemetry to show a synthesis had started and never finished; it took a hand-built browser probe to find.
- A stale `timeupdate` event corrupted player state and skipped chunks. Three hypotheses were refuted by measurement before the real cause surfaced, because nothing recorded what the player actually did.

The goal is not an error tracker. It is an **event log**: a durable, greppable record of what the app did — chunking, sign-in, synthesis, playback, HTTP — with errors as one event type among many.

## 2. Goals

- Record meaningful events across every layer: server routes, pipeline, adapters, and the browser.
- Survive a process restart on the Raspberry Pi.
- Correlate a browser symptom with the server request that caused it.
- Never leak secrets.
- Never take the app down, no matter what the logging path does.
- Work unchanged on Vercel and on the Pi, through the existing adapter pattern.

## 3. Non-goals

- **No paid service.** No Sentry, Datadog, or hosted APM. This is a hard project constraint.
- **No self-hosted log stack.** Loki/Grafana on the Pi is more capable on paper and worse in practice for one person: another service to keep alive, and when it dies you lose logging *and* gain a second thing to debug.
- **No logging to Postgres.** The most likely catastrophic failure is the database being unreachable, which is exactly when the log matters and exactly when a database sink cannot write. A log sink must not share a failure mode with the thing it observes.
- **No metrics, dashboards, or alerting.** One person, no on-call rotation. Grep is the query interface.
- **No distributed tracing.** A single request id is enough at this scale.

## 4. Event model

One shape, identical on server and client:

```ts
export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

export type LogEvent = {
  level: LogLevel
  /** Stable dotted name. This is the contract you grep — never reword it. */
  event: string
  /** Human sentence. Free to reword; never parsed. */
  msg?: string
  requestId?: string
  userId?: string
  bookId?: string
  chunkIndex?: number
  durationMs?: number
  err?: { name: string; message: string; stack?: string }
  [key: string]: unknown
}
```

`event` is the identifier and `msg` is prose. Grep targets `event`, so rewording a message never breaks a search that worked last month.

### 4.1 Taxonomy

| Namespace | Events |
|---|---|
| `auth.*` | `signin.succeeded`, `signin.denied`. `signin.started`, `signout` are **not implemented** — see below. |
| `ingest.*` | `epub.parsed`, `chunks.created`, `failed`. `upload.received`, `chapters.extracted` are **not implemented** — see below. |
| `normalize.*` | `chunk.normalized`, `fallback` |
| `tts.*` | `model.load.started`, `model.load.succeeded`, `model.load.failed`, `chunk.started`, `chunk.synthesized`, `chunk.truncated`, `chunk.failed`, `segment.synthesized`, `quota.exhausted`, `worker.load.started`, `worker.load.succeeded`, `worker.load.failed`, `worker.generate.failed` |
| `rendition.*` | `stored`, `cache.hit` |
| `player.*` | `play`, `pause`, `seek`, `chunk.advanced`, `chunk.skipped`, `play.failed` |
| `http.*` | `request.completed`, `request.failed` |
| `app.*` | `client.error`, `client.unhandledrejection`, `react.error` |

**Not implemented, despite appearing plausible:** `auth.signin.started`, `auth.signout`, `ingest.upload.received`, and `ingest.chapters.extracted` were planned but are not emitted anywhere in the current code. They are listed here rather than silently dropped so this table stays honest about what a grep for them will (not) find — do not build a dashboard or alert around any of the four without adding the emission first.

### 4.2 Levels

- `info` — milestones worth seeing in a normal run.
- `warn` — a degradation that did not fail: the normalizer fell back to rules, quota was hit, a chunk was skipped.
- `error` — a genuine failure.
- `debug` — detail, suppressed unless `LOG_LEVEL=debug`.

### 4.3 The volume rule

**Per-frame and per-tick events are never logged, at any level.** Measured against the real book (448 chunks, 3.16 hours):

| | events | size at ~250 B |
|---|---|---|
| ingest | 534 | 0.13 MB |
| generation | 2,240 | 0.53 MB |
| playthrough | 648 | 0.16 MB |
| **full cycle** | **3,422** | **0.82 MB** |
| `timeupdate` if logged | 45,444 | 11 MB |

`timeupdate` alone would be thirteen times everything else combined. `player.chunk.advanced` fires once per chunk and the position within a chunk is derivable from it. Anything firing more than once a second gets an event only when it changes state.

## 5. Architecture

### 5.1 Interface

```ts
export interface Logger {
  log(event: LogEvent): void
  child(bindings: Partial<LogEvent>): Logger
}
```

`child()` returns a logger that merges fixed fields into every event — a per-request logger carries `requestId` and `userId` so no call site has to remember them.

`log()` returns `void` and never throws. Every sink write is wrapped; a sink that fails is dropped, and a sink that fails repeatedly is disabled for the process rather than retried in a hot path.

### 5.2 Sinks

Composed, not exclusive. Each is independent; one failing never stops another.

- **stdout** (always). One JSON object per line. Vercel captures it; `journalctl`/`docker logs` capture it on the Pi. Zero configuration.
- **Rotating file** (only when `LOG_DIR` is set). Size-capped with a fixed number of retained files, so it cannot fill the Pi's SD card. This is the durability leg — stdout alone does not survive a restart.
- **Ring buffer** (always, in memory). The last N events, bounded. Backs the viewer page with no storage cost and no extra dependency.

Selection follows `getAdapters()` exactly as storage does: read the environment, build once, cache.

### 5.3 Redaction

Applied at serialization time, by key name, recursively — not at call sites. A secret must not leak by being nested inside an object someone logged casually.

Denied keys (case-insensitive substring match): `apikey`, `api_key`, `secret`, `password`, `token`, `authorization`, `cookie`, `databaseurl`, `database_url`, `clientsecret`.

Values are replaced with `[redacted]`. A separate allowlist of safe-to-log identifiers (`requestId`, `userId`, `bookId`, `chunkIndex`) is documented so a future field is a deliberate decision rather than an accident.

### 5.4 Correlation

A `requestId` is generated per server request, attached to every event from that request, and returned in the body of any 5xx response. When the UI shows a failure, one grep on that id yields the whole server-side story.

The browser sends its current `requestId` — when it has one from a recent fetch — with client events, linking a browser symptom to its server cause.

### 5.5 Server instrumentation

Rather than editing thirteen catch blocks by hand, route handlers are wrapped:

```ts
export const POST = withRoute('chunks.prepare', async (req, ctx, log) => { … })
```

The wrapper generates the `requestId`, builds a child logger, times the request, emits `http.request.completed` or `http.request.failed`, and maps a thrown error to the same status the handler would have returned. Handlers keep their existing `instanceof` classification; they stop needing their own try/catch for logging.

This matters structurally: the graph shows `isUnauthorized()`, `requireUserId()`, `NotFoundError` and `ValidationError` as the most-connected nodes in the codebase — every route already funnels through them, so one wrapper covers the whole surface consistently.

### 5.6 Client instrumentation

- `app/global-error.tsx` and `app/error.tsx` — neither exists today. They catch React render errors and report `app.react.error`.
- `window.onerror` and `unhandledrejection` handlers report `app.client.error` and `app.client.unhandledrejection`.
- The player and the browser synthesis runner emit their own `player.*` and `tts.*` events.
- Client events are batched and posted to `POST /api/logs`. Exact limits, so none of this is left to interpretation:
  - The route calls `requireUserId()` and answers 401 otherwise.
  - Request body cap: **64 KB**; larger is rejected 413 without parsing.
  - Batch cap: **50 events** per request; a batch carrying more is rejected 400.
  - Rate limit: **60 requests per minute per user**, counted in memory per process, answering 429 when exceeded. In-memory is deliberate — a shared store would put a database write in the logging path, which section 3 rules out.
  - Client queue: flushed when it reaches **20 events**, or every **10 seconds**, or on `visibilitychange`, whichever comes first. The queue itself is capped at **200 events**; beyond that the oldest are dropped and a single `app.client.dropped` event records the count, so a runaway loop degrades to a counter instead of unbounded memory.

Without this leg the log is blind to the browser — which is where both of the worst bugs so far actually lived.

### 5.7 Viewer

An authenticated `/logs` page rendering the ring buffer, newest first, filterable by level and `event` prefix. Deliberately minimal: it exists so the log gets read without SSH, not to be a dashboard.

## 6. Error handling of the logger itself

Logging is infrastructure that runs *during* failures, so its own failure modes are the design:

- `log()` never throws. All sink writes are wrapped.
- A sink that throws is disabled for the remainder of the process, with one `error` event emitted to the surviving sinks.
- The file sink degrades to stdout-only if `LOG_DIR` is unwritable at startup.
- `POST /api/logs` failing client-side is swallowed; client events are best-effort and never block the UI.
- The ring buffer is a fixed-size array of `LOG_RING_SIZE` (default 500), overwriting oldest-first. It cannot grow.

## 7. Testing

- Redaction: nested secrets under every denied key are replaced, including inside arrays and `err` objects.
- The logger never throws: a sink that throws on every write does not propagate.
- `child()` merges bindings and does not mutate its parent.
- `withRoute` emits `http.request.completed` with the right status on success and `http.request.failed` on a throw, and preserves each handler's existing status mapping.
- The ring buffer evicts oldest-first and stays bounded.
- Rate limiting on `/api/logs` rejects a flood, and the route carries `requireUserId()` so `auth-coverage` passes.
- The volume rule is machine-enforced: a test asserts no logging call exists inside a `timeupdate` handler.

## 8. Environment variables

| Variable | Default | Meaning |
|---|---|---|
| `LOG_LEVEL` | `info` | Minimum level emitted. `debug` enables detail. |
| `LOG_DIR` | unset | When set, enables the rotating file sink at that path. |
| `LOG_FILE_MAX_BYTES` | `10485760` | Rotate at 10 MB. |
| `LOG_FILE_MAX_FILES` | `5` | Retain five rotated files (50 MB ceiling). |
| `LOG_RING_SIZE` | `500` | Events held in memory for the viewer. |

## 9. Open questions

None blocking. Two deliberate deferrals: no sampling (volume does not warrant it at this scale), and no log shipping off-box (the Pi is the only host, and `journalctl` already aggregates stdout).
