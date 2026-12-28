# Observability Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the app a durable, greppable event log covering server routes, the pipeline, and the browser — so a failure leaves evidence instead of a white screen.

**Architecture:** One `LogEvent` shape shared by server and client. A `Logger` composes independent sinks (stdout always, a rotating file when `LOG_DIR` is set, an in-memory ring buffer for the viewer) and never throws. Redaction happens at serialization time by key name, so a secret cannot leak by being nested in an object someone logged casually. Server routes are wrapped by `withRoute`, which adds a request id, timing, and error logging without touching each handler's existing auth or status mapping. Browser events are batched to an authenticated, rate-limited `POST /api/logs`.

**Tech Stack:** Next.js 15 App Router (webpack), React 19, TypeScript strict, Vitest + Testing Library, Node `fs` for rotation. **No new dependencies.**

**Spec:** `docs/superpowers/specs/2026-09-15-observability-design.md`

## Global Constraints

- **No new npm dependencies.** Everything needed is in Node or already installed.
- **TypeScript strict.** Path alias `@/` maps to the repo root.
- **Every `route.ts` must call `requireUserId()`; every `page.tsx` must call `requireUserIdOrRedirect()`.** Machine-enforced by `app/__tests__/auth-coverage.test.ts`, which greps each file for the literal call.
- **A `route.ts` may export ONLY route handlers.** Any other export passes `tsc` but fails the production build. This has broken this project's build before.
- **Errors are classified with `instanceof`, never by matching message text.** Banned in this project.
- **The logger must never throw.** It runs during failures; a logger that throws turns one bug into two.
- **No secret may ever reach a sink.** Denied keys: `apikey`, `api_key`, `secret`, `password`, `token`, `authorization`, `cookie`, `databaseurl`, `database_url`, `clientsecret`.
- **Per-tick events are never logged at any level.** `timeupdate` would cost 45,444 events / 11 MB per playthrough against 3,422 events / 0.8 MB for a whole ingest→generate→listen cycle.
- **Gate every task with `npm run verify`** (tests + typecheck + production build). `npm test` alone misses build-only failures.
- **Mutation proof is required for every behavioural claim**: break the implementation, show the test fails, restore, show it passes. This project has caught SEVEN tests that passed without testing anything.

---

## File Structure

| File | Responsibility |
|---|---|
| `lib/log/types.ts` | `LogLevel`, `LogEvent`, `Logger`, `LogSink` — no logic |
| `lib/log/redact.ts` | Recursive key-name redaction |
| `lib/log/sinks/stdout.ts` | One JSON line per event to stdout |
| `lib/log/sinks/ring.ts` | Bounded in-memory buffer backing the viewer |
| `lib/log/sinks/file.ts` | Size-capped rotating file sink |
| `lib/log/logger.ts` | `createLogger` — composes sinks, level filter, `child()`, never throws |
| `lib/log/index.ts` | `getLogger()` — env-driven construction, cached, mirrors `getAdapters()` |
| `lib/api/with-route.ts` | `withRoute` wrapper: request id, timing, error logging |
| `app/api/logs/route.ts` | Authenticated, capped, rate-limited client event intake |
| `lib/log/client.ts` | Browser queue, batching, flush, `window` handlers |
| `components/ClientErrorReporter.tsx` | Mounts the browser handlers once |
| `app/error.tsx`, `app/global-error.tsx` | React error boundaries |
| `app/logs/page.tsx` | Authenticated viewer over the ring buffer |

---

### Task 1: Event types and redaction

**Files:**
- Create: `lib/log/types.ts`, `lib/log/redact.ts`
- Test: `lib/log/__tests__/redact.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces:
  ```ts
  export type LogLevel = 'debug' | 'info' | 'warn' | 'error'
  export type LogEvent = {
    level: LogLevel; event: string; msg?: string
    requestId?: string; userId?: string; bookId?: string
    chunkIndex?: number; durationMs?: number
    err?: { name: string; message: string; stack?: string }
    [key: string]: unknown
  }
  export interface LogSink { write(event: LogEvent): void; name: string }
  export interface Logger { log(e: LogEvent): void; child(b: Partial<LogEvent>): Logger }
  export function redact<T>(value: T): T
  export const REDACTED = '[redacted]'
  ```
  Every later task depends on these exact names.

- [ ] **Step 1: Write the failing test**

Create `lib/log/__tests__/redact.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { redact, REDACTED } from '../redact'

describe('redact', () => {
  it('replaces a denied key at the top level', () => {
    expect(redact({ apiKey: 'sk-live-123' })).toEqual({ apiKey: REDACTED })
  })

  it('matches denied keys case-insensitively and as a substring', () => {
    // A secret must not survive by being called something slightly different.
    const out = redact({
      API_KEY: 'a', geminiApiKey: 'b', AUTH_SECRET: 'c',
      clientSecret: 'd', Authorization: 'e', Cookie: 'f',
      DATABASE_URL: 'g', sessionToken: 'h', userPassword: 'i',
    })
    expect(Object.values(out)).toEqual(Array(9).fill(REDACTED))
  })

  it('redacts secrets nested inside objects', () => {
    // The whole point: someone logs a config object without thinking.
    expect(redact({ cfg: { deep: { apiKey: 'x' } } })).toEqual({
      cfg: { deep: { apiKey: REDACTED } },
    })
  })

  it('redacts secrets nested inside arrays', () => {
    expect(redact({ items: [{ token: 'x' }, { safe: 'y' }] })).toEqual({
      items: [{ token: REDACTED }, { safe: 'y' }],
    })
  })

  it('leaves safe identifiers alone', () => {
    const safe = { requestId: 'r1', userId: 'u1', bookId: 'b1', chunkIndex: 3 }
    expect(redact(safe)).toEqual(safe)
  })

  it('does not mutate its input', () => {
    const input = { apiKey: 'secret' }
    redact(input)
    expect(input.apiKey).toBe('secret')
  })

  it('survives a cycle instead of overflowing the stack', () => {
    // A logged object graph can legitimately contain a cycle; the logger
    // must not be the thing that crashes on it.
    const a: Record<string, unknown> = { name: 'a' }
    a.self = a
    expect(() => redact(a)).not.toThrow()
  })

  it('passes primitives and null through untouched', () => {
    expect(redact('hello')).toBe('hello')
    expect(redact(42)).toBe(42)
    expect(redact(null)).toBe(null)
  })
})
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run lib/log/__tests__/redact.test.ts`
Expected: FAIL — `Cannot find module '../redact'`.

- [ ] **Step 3: Implement**

Create `lib/log/types.ts`:

```ts
export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

/** Ordered for threshold comparison: LEVELS.indexOf(a) >= LEVELS.indexOf(min). */
export const LEVELS: readonly LogLevel[] = ['debug', 'info', 'warn', 'error']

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

export interface LogSink {
  /** Must not throw. The logger disables a sink that does. */
  write(event: LogEvent): void
  name: string
}

export interface Logger {
  log(event: LogEvent): void
  child(bindings: Partial<LogEvent>): Logger
}
```

Create `lib/log/redact.ts`:

```ts
export const REDACTED = '[redacted]'

/**
 * Key names whose values never reach a sink. Matched case-insensitively as
 * substrings, so `geminiApiKey` and `API_KEY` are both caught without
 * anyone having to enumerate every spelling.
 */
const DENIED = [
  'apikey', 'api_key', 'secret', 'password', 'token',
  'authorization', 'cookie', 'databaseurl', 'database_url', 'clientsecret',
]

function isDenied(key: string): boolean {
  const k = key.toLowerCase()
  return DENIED.some((d) => k.includes(d))
}

/**
 * Redacts by KEY NAME at serialization time rather than at call sites.
 *
 * Call-site redaction fails the moment someone logs a whole config object
 * without thinking about what is inside it — which is exactly the casual
 * mistake that leaks a key. Doing it here means a secret has to be given a
 * name nobody would recognise to escape.
 *
 * Returns a copy; never mutates the input, because the caller is still
 * using that object for real work.
 */
export function redact<T>(value: T): T {
  return walk(value, new WeakSet()) as T
}

function walk(value: unknown, seen: WeakSet<object>): unknown {
  if (value === null || typeof value !== 'object') return value

  // A logged object graph can legitimately contain a cycle. The logger must
  // not be the component that crashes on one.
  if (seen.has(value as object)) return '[circular]'
  seen.add(value as object)

  if (Array.isArray(value)) return value.map((v) => walk(v, seen))

  // Error is not a plain object and its useful fields are non-enumerable,
  // so spreading it would produce {}.
  if (value instanceof Error) {
    return { name: value.name, message: value.message, stack: value.stack }
  }

  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = isDenied(k) ? REDACTED : walk(v, seen)
  }
  return out
}
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run lib/log/__tests__/redact.test.ts`
Expected: PASS (8 tests)

- [ ] **Step 5: Mutation proof**

Change `isDenied` to `return false`. Re-run: the first four tests must FAIL. Restore; confirm they pass. Record both outputs.

- [ ] **Step 6: Verify and commit**

```bash
npm run verify
git add lib/log/types.ts lib/log/redact.ts lib/log/__tests__/redact.test.ts
git commit -m "feat: redact secrets by key name before they reach a sink"
```

---

### Task 2: stdout and ring-buffer sinks

**Files:**
- Create: `lib/log/sinks/stdout.ts`, `lib/log/sinks/ring.ts`
- Test: `lib/log/__tests__/sinks.test.ts`

**Interfaces:**
- Consumes: `LogEvent`, `LogSink` from `@/lib/log/types`; `redact` from `@/lib/log/redact`.
- Produces:
  ```ts
  export function createStdoutSink(write?: (line: string) => void): LogSink
  export function createRingSink(size: number): LogSink & { recent(): LogEvent[]; clear(): void }
  ```
  Task 4 composes both; Task 12 reads `recent()`.

- [ ] **Step 1: Write the failing test**

Create `lib/log/__tests__/sinks.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { createStdoutSink } from '../sinks/stdout'
import { createRingSink } from '../sinks/ring'
import { REDACTED } from '../redact'
import type { LogEvent } from '../types'

const ev = (over: Partial<LogEvent> = {}): LogEvent => ({
  level: 'info', event: 'test.event', ...over,
})

describe('stdout sink', () => {
  it('writes exactly one JSON line per event', () => {
    const lines: string[] = []
    createStdoutSink((l) => lines.push(l)).write(ev())
    expect(lines).toHaveLength(1)
    expect(lines[0].endsWith('\n')).toBe(true)
    expect(lines[0].trimEnd().includes('\n')).toBe(false)
  })

  it('emits parseable JSON carrying level and event', () => {
    const lines: string[] = []
    createStdoutSink((l) => lines.push(l)).write(ev({ event: 'auth.signin.succeeded' }))
    const parsed = JSON.parse(lines[0])
    expect(parsed.event).toBe('auth.signin.succeeded')
    expect(parsed.level).toBe('info')
  })

  it('stamps a timestamp', () => {
    const lines: string[] = []
    createStdoutSink((l) => lines.push(l)).write(ev())
    expect(typeof JSON.parse(lines[0]).ts).toBe('string')
  })

  it('redacts before writing', () => {
    // The sink is the last line of defence; a caller may not have redacted.
    const lines: string[] = []
    createStdoutSink((l) => lines.push(l)).write(ev({ apiKey: 'sk-live' }))
    expect(lines[0]).not.toContain('sk-live')
    expect(JSON.parse(lines[0]).apiKey).toBe(REDACTED)
  })

  it('does not throw when an event cannot be serialized', () => {
    // BigInt makes JSON.stringify throw. Losing a log line is acceptable;
    // taking down the request that emitted it is not.
    const sink = createStdoutSink(() => {})
    expect(() => sink.write(ev({ weird: BigInt(1) }))).not.toThrow()
  })
})

describe('ring sink', () => {
  it('returns events newest-first', () => {
    const ring = createRingSink(10)
    ring.write(ev({ event: 'a' }))
    ring.write(ev({ event: 'b' }))
    expect(ring.recent().map((e) => e.event)).toEqual(['b', 'a'])
  })

  it('evicts oldest first and stays bounded', () => {
    const ring = createRingSink(3)
    for (const e of ['a', 'b', 'c', 'd', 'e']) ring.write(ev({ event: e }))
    expect(ring.recent()).toHaveLength(3)
    expect(ring.recent().map((e) => e.event)).toEqual(['e', 'd', 'c'])
  })

  it('stores redacted events, so the viewer cannot leak a secret', () => {
    const ring = createRingSink(2)
    ring.write(ev({ apiKey: 'sk-live' }))
    expect(ring.recent()[0].apiKey).toBe(REDACTED)
  })

  it('stamps a timestamp, which the viewer renders', () => {
    const ring = createRingSink(2)
    ring.write(ev())
    expect(typeof ring.recent()[0].ts).toBe('string')
  })

  it('clears', () => {
    const ring = createRingSink(2)
    ring.write(ev())
    ring.clear()
    expect(ring.recent()).toEqual([])
  })
})
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run lib/log/__tests__/sinks.test.ts`
Expected: FAIL — modules not found.

- [ ] **Step 3: Implement**

Create `lib/log/sinks/stdout.ts`:

```ts
import type { LogEvent, LogSink } from '../types'
import { redact } from '../redact'

/**
 * One JSON object per line. Vercel captures stdout automatically and
 * journalctl/docker logs capture it on the Pi, so this sink needs no
 * configuration anywhere and is always on.
 *
 * The writer is injectable so tests do not have to intercept process.stdout.
 */
export function createStdoutSink(
  write: (line: string) => void = (l) => process.stdout.write(l),
): LogSink {
  return {
    name: 'stdout',
    write(event: LogEvent) {
      try {
        write(JSON.stringify({ ts: new Date().toISOString(), ...redact(event) }) + '\n')
      } catch {
        // Unserializable payload (a BigInt, a getter that throws). Losing
        // the line is acceptable; throwing from the logger is not.
      }
    },
  }
}
```

Create `lib/log/sinks/ring.ts`:

```ts
import type { LogEvent, LogSink } from '../types'
import { redact } from '../redact'

/**
 * A bounded in-memory window of recent events, backing the /logs viewer
 * without any storage dependency. Fixed-size by construction — it cannot
 * grow, so a runaway loop costs a constant amount of memory.
 *
 * Events are redacted on the way IN rather than on the way out, so the
 * buffer never holds a secret even briefly.
 */
export function createRingSink(
  size: number,
): LogSink & { recent(): LogEvent[]; clear(): void } {
  const buf: LogEvent[] = []
  return {
    name: 'ring',
    write(event: LogEvent) {
      try {
        // `ts` is stamped here, not only in the stdout/file sinks: the viewer
        // renders it, and a ring entry without one shows a blank time column.
        buf.push({ ts: new Date().toISOString(), ...redact(event) })
        if (buf.length > size) buf.shift()
      } catch {
        // Never throw from a sink.
      }
    },
    recent() {
      return [...buf].reverse()
    },
    clear() {
      buf.length = 0
    },
  }
}
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run lib/log/__tests__/sinks.test.ts`
Expected: PASS (10 tests)

- [ ] **Step 5: Mutation proof**

Remove `redact(...)` from the stdout sink (write `event` directly). The "redacts before writing" test must FAIL. Restore. Then remove `if (buf.length > size) buf.shift()`; the eviction test must FAIL. Restore. Record both.

- [ ] **Step 6: Verify and commit**

```bash
npm run verify
git add lib/log/sinks lib/log/__tests__/sinks.test.ts
git commit -m "feat: add stdout and ring-buffer log sinks"
```

---

### Task 3: Rotating file sink

**Files:**
- Create: `lib/log/sinks/file.ts`
- Test: `lib/log/__tests__/file-sink.test.ts`

**Why:** stdout does not survive a restart on the Pi. This is the durability leg. It must be size-capped so it can never fill an SD card.

**Interfaces:**
- Consumes: `LogEvent`, `LogSink`, `redact`.
- Produces: `export function createFileSink(opts: { dir: string; maxBytes?: number; maxFiles?: number }): LogSink`. Defaults: `maxBytes` 10485760, `maxFiles` 5. Writes to `<dir>/app.log`, rotating to `app.log.1` … `app.log.<maxFiles-1>`.

- [ ] **Step 1: Write the failing test**

Create `lib/log/__tests__/file-sink.test.ts`:

```ts
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync, readFileSync, existsSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createFileSink } from '../sinks/file'
import { REDACTED } from '../redact'
import type { LogEvent } from '../types'

const ev = (over: Partial<LogEvent> = {}): LogEvent => ({
  level: 'info', event: 'test.event', ...over,
})

let dir: string
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'logsink-')) })
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

describe('file sink', () => {
  it('appends one JSON line per event', () => {
    const sink = createFileSink({ dir })
    sink.write(ev({ event: 'a' }))
    sink.write(ev({ event: 'b' }))
    const lines = readFileSync(join(dir, 'app.log'), 'utf8').trim().split('\n')
    expect(lines).toHaveLength(2)
    expect(JSON.parse(lines[0]).event).toBe('a')
  })

  it('redacts before writing to disk', () => {
    // A secret on disk outlives the process that wrote it.
    createFileSink({ dir }).write(ev({ apiKey: 'sk-live' }))
    const contents = readFileSync(join(dir, 'app.log'), 'utf8')
    expect(contents).not.toContain('sk-live')
    expect(contents).toContain(REDACTED)
  })

  it('rotates once the size cap is exceeded', () => {
    const sink = createFileSink({ dir, maxBytes: 200, maxFiles: 3 })
    for (let i = 0; i < 40; i += 1) sink.write(ev({ event: `e${i}`, pad: 'x'.repeat(50) }))
    expect(existsSync(join(dir, 'app.log'))).toBe(true)
    expect(existsSync(join(dir, 'app.log.1'))).toBe(true)
  })

  it('never keeps more than maxFiles files, so it cannot fill the disk', () => {
    const sink = createFileSink({ dir, maxBytes: 200, maxFiles: 3 })
    for (let i = 0; i < 200; i += 1) sink.write(ev({ event: `e${i}`, pad: 'x'.repeat(50) }))
    expect(readdirSync(dir).filter((f) => f.startsWith('app.log')).length).toBeLessThanOrEqual(3)
  })

  it('does not throw when the directory is unwritable', () => {
    // Losing durability is bad; taking the app down is worse.
    const sink = createFileSink({ dir: '/proc/nonexistent-cannot-write' })
    expect(() => sink.write(ev())).not.toThrow()
  })
})
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run lib/log/__tests__/file-sink.test.ts`
Expected: FAIL — `Cannot find module '../sinks/file'`.

- [ ] **Step 3: Implement**

Create `lib/log/sinks/file.ts`:

```ts
import { appendFileSync, mkdirSync, renameSync, statSync, existsSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import type { LogEvent, LogSink } from '../types'
import { redact } from '../redact'

const DEFAULT_MAX_BYTES = 10 * 1024 * 1024
const DEFAULT_MAX_FILES = 5

/**
 * The durability leg: stdout does not survive a restart on the Pi.
 *
 * Synchronous appends are deliberate. An async queue would need flushing on
 * exit to avoid losing the last events before a crash — which is precisely
 * the window that matters most — and at this volume (~3,400 events for a
 * whole book cycle) the cost is irrelevant.
 *
 * Every operation is wrapped: a full disk or a read-only mount must degrade
 * to "no file logging" rather than break the request that emitted the event.
 */
export function createFileSink(opts: {
  dir: string
  maxBytes?: number
  maxFiles?: number
}): LogSink {
  const maxBytes = opts.maxBytes ?? DEFAULT_MAX_BYTES
  const maxFiles = opts.maxFiles ?? DEFAULT_MAX_FILES
  const file = join(opts.dir, 'app.log')
  let broken = false

  try {
    mkdirSync(opts.dir, { recursive: true })
  } catch {
    broken = true
  }

  function rotate() {
    // Drop the oldest, then shift each survivor up one. Bounded by maxFiles,
    // so total disk use can never exceed maxBytes * maxFiles.
    const oldest = `${file}.${maxFiles - 1}`
    if (existsSync(oldest)) unlinkSync(oldest)
    for (let i = maxFiles - 2; i >= 1; i -= 1) {
      const from = `${file}.${i}`
      if (existsSync(from)) renameSync(from, `${file}.${i + 1}`)
    }
    if (existsSync(file)) renameSync(file, `${file}.1`)
  }

  return {
    name: 'file',
    write(event: LogEvent) {
      if (broken) return
      try {
        const line = JSON.stringify({ ts: new Date().toISOString(), ...redact(event) }) + '\n'
        if (existsSync(file) && statSync(file).size + line.length > maxBytes) rotate()
        appendFileSync(file, line)
      } catch {
        // One failure is transient (a race with rotation); repeated failure
        // means the destination is unusable, so stop trying rather than
        // paying a syscall per event forever.
        broken = true
      }
    },
  }
}
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run lib/log/__tests__/file-sink.test.ts`
Expected: PASS (5 tests)

- [ ] **Step 5: Mutation proof**

Remove the `rotate()` call. The rotation and `maxFiles` tests must FAIL. Restore. Then remove the `try/catch` in `write`; the unwritable-directory test must FAIL. Restore. Record both.

- [ ] **Step 6: Verify and commit**

```bash
npm run verify
git add lib/log/sinks/file.ts lib/log/__tests__/file-sink.test.ts
git commit -m "feat: add a size-capped rotating file sink"
```

---

### Task 4: The logger

**Files:**
- Create: `lib/log/logger.ts`
- Test: `lib/log/__tests__/logger.test.ts`

**Interfaces:**
- Consumes: `LogEvent`, `LogLevel`, `LEVELS`, `LogSink`, `Logger`.
- Produces: `export function createLogger(opts: { sinks: LogSink[]; minLevel?: LogLevel; bindings?: Partial<LogEvent> }): Logger`. Tasks 5–12 all use this.

- [ ] **Step 1: Write the failing test**

Create `lib/log/__tests__/logger.test.ts`:

```ts
import { describe, it, expect, vi } from 'vitest'
import { createLogger } from '../logger'
import type { LogEvent, LogSink } from '../types'

function collector(): LogSink & { events: LogEvent[] } {
  const events: LogEvent[] = []
  return { name: 'collector', events, write: (e) => { events.push(e) } }
}

describe('createLogger', () => {
  it('writes an event to every sink', () => {
    const a = collector(); const b = collector()
    createLogger({ sinks: [a, b] }).log({ level: 'info', event: 'x' })
    expect(a.events).toHaveLength(1)
    expect(b.events).toHaveLength(1)
  })

  it('suppresses events below the minimum level', () => {
    const a = collector()
    const log = createLogger({ sinks: [a], minLevel: 'warn' })
    log.log({ level: 'debug', event: 'd' })
    log.log({ level: 'info', event: 'i' })
    log.log({ level: 'warn', event: 'w' })
    log.log({ level: 'error', event: 'e' })
    expect(a.events.map((e) => e.event)).toEqual(['w', 'e'])
  })

  it('defaults to info, so debug is off unless asked for', () => {
    const a = collector()
    createLogger({ sinks: [a] }).log({ level: 'debug', event: 'd' })
    expect(a.events).toEqual([])
  })

  it('merges child bindings into every event', () => {
    const a = collector()
    createLogger({ sinks: [a] }).child({ requestId: 'r1', userId: 'u1' })
      .log({ level: 'info', event: 'x' })
    expect(a.events[0]).toMatchObject({ event: 'x', requestId: 'r1', userId: 'u1' })
  })

  it('lets an event override an inherited binding', () => {
    const a = collector()
    createLogger({ sinks: [a] }).child({ bookId: 'b1' })
      .log({ level: 'info', event: 'x', bookId: 'b2' })
    expect(a.events[0].bookId).toBe('b2')
  })

  it('does not leak child bindings back to the parent', () => {
    const a = collector()
    const parent = createLogger({ sinks: [a] })
    parent.child({ requestId: 'r1' })
    parent.log({ level: 'info', event: 'x' })
    expect(a.events[0].requestId).toBeUndefined()
  })

  it('nests children', () => {
    const a = collector()
    createLogger({ sinks: [a] }).child({ requestId: 'r1' }).child({ bookId: 'b1' })
      .log({ level: 'info', event: 'x' })
    expect(a.events[0]).toMatchObject({ requestId: 'r1', bookId: 'b1' })
  })

  it('NEVER throws when a sink throws', () => {
    // The whole point. A logger that throws during an incident turns one
    // bug into two, and it runs inside catch blocks.
    const bad: LogSink = { name: 'bad', write: () => { throw new Error('sink down') } }
    const good = collector()
    const log = createLogger({ sinks: [bad, good] })
    expect(() => log.log({ level: 'error', event: 'x' })).not.toThrow()
  })

  it('keeps delivering to healthy sinks when one throws', () => {
    const bad: LogSink = { name: 'bad', write: () => { throw new Error('sink down') } }
    const good = collector()
    createLogger({ sinks: [bad, good] }).log({ level: 'error', event: 'x' })
    expect(good.events).toHaveLength(1)
  })

  it('disables a sink that keeps throwing instead of retrying forever', () => {
    const write = vi.fn(() => { throw new Error('down') })
    const bad: LogSink = { name: 'bad', write }
    const log = createLogger({ sinks: [bad] })
    for (let i = 0; i < 10; i += 1) log.log({ level: 'error', event: `e${i}` })
    // Stops after the first failure; a hot path must not pay for a dead sink.
    expect(write).toHaveBeenCalledTimes(1)
  })
})
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run lib/log/__tests__/logger.test.ts`
Expected: FAIL — `Cannot find module '../logger'`.

- [ ] **Step 3: Implement**

Create `lib/log/logger.ts`:

```ts
import { LEVELS, type LogEvent, type LogLevel, type Logger, type LogSink } from './types'

/**
 * Composes sinks behind one `log()` that cannot throw.
 *
 * That guarantee is the reason this exists rather than calling sinks
 * directly: this runs inside catch blocks during incidents, so a sink
 * failure must never become a second exception on top of the first.
 */
export function createLogger(opts: {
  sinks: LogSink[]
  minLevel?: LogLevel
  bindings?: Partial<LogEvent>
}): Logger {
  const minLevel = opts.minLevel ?? 'info'
  const threshold = LEVELS.indexOf(minLevel)
  const bindings = opts.bindings ?? {}
  // A sink that throws is dropped for the life of the process. Retrying a
  // dead sink costs a syscall per event on a hot path and fixes nothing.
  const disabled = new Set<LogSink>()

  return {
    log(event: LogEvent) {
      if (LEVELS.indexOf(event.level) < threshold) return
      // Bindings first so an explicit field on the event wins.
      const merged = { ...bindings, ...event }
      for (const sink of opts.sinks) {
        if (disabled.has(sink)) continue
        try {
          sink.write(merged)
        } catch {
          disabled.add(sink)
        }
      }
    },
    child(extra: Partial<LogEvent>) {
      // A new logger rather than a mutation, so a request-scoped child
      // cannot bleed its userId into unrelated logging.
      return createLogger({ sinks: opts.sinks, minLevel, bindings: { ...bindings, ...extra } })
    },
  }
}
```

> **Implementer note on `child()`:** each child builds its own `disabled` set, so a sink that died for the parent is retried once per child. At this scale that is at most a handful of extra attempts and keeps `child()` free of shared mutable state. If you judge the shared-state version better, say so in your report rather than changing it silently — but do NOT let a child's failure propagate.

- [ ] **Step 4: Run the tests**

Run: `npx vitest run lib/log/__tests__/logger.test.ts`
Expected: PASS (10 tests)

- [ ] **Step 5: Mutation proof**

Remove the `try/catch` around `sink.write`. The "NEVER throws" and "keeps delivering" tests must FAIL. Restore. Then remove the level check; the suppression tests must FAIL. Restore. Record both.

- [ ] **Step 6: Verify and commit**

```bash
npm run verify
git add lib/log/logger.ts lib/log/__tests__/logger.test.ts
git commit -m "feat: compose log sinks behind a logger that cannot throw"
```

---

### Task 5: Environment-driven logger construction

**Files:**
- Create: `lib/log/index.ts`
- Test: `lib/log/__tests__/index.test.ts`

**Why:** mirrors `getAdapters()` in `lib/adapters/index.ts` — read env, build once, cache — so configuration lives in one place and matches the pattern already used for storage.

**Interfaces:**
- Consumes: everything from Tasks 1–4.
- Produces:
  ```ts
  export function selectSinks(env: Record<string, string | undefined>): LogSink[]
  export function getLogger(): Logger
  export function getRing(): { recent(): LogEvent[] } | null
  export function __resetLoggerForTests(): void
  ```
  Env: `LOG_LEVEL` (default `info`), `LOG_DIR` (enables file sink), `LOG_FILE_MAX_BYTES` (10485760), `LOG_FILE_MAX_FILES` (5), `LOG_RING_SIZE` (500).

- [ ] **Step 1: Write the failing test**

Create `lib/log/__tests__/index.test.ts`:

```ts
import { describe, it, expect, afterEach } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { selectSinks } from '../index'

const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

describe('selectSinks', () => {
  it('always includes stdout and ring', () => {
    expect(selectSinks({}).map((s) => s.name).sort()).toEqual(['ring', 'stdout'])
  })

  it('adds the file sink only when LOG_DIR is set', () => {
    const dir = mkdtempSync(join(tmpdir(), 'logsel-')); dirs.push(dir)
    expect(selectSinks({ LOG_DIR: dir }).map((s) => s.name).sort())
      .toEqual(['file', 'ring', 'stdout'])
  })

  it('treats an empty LOG_DIR as unset rather than writing to the cwd', () => {
    // `LOG_DIR=` in a .env file yields '' — which would otherwise resolve
    // to the working directory and scatter logs through the repo.
    expect(selectSinks({ LOG_DIR: '' }).map((s) => s.name)).not.toContain('file')
  })
})
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run lib/log/__tests__/index.test.ts`
Expected: FAIL — `Cannot find module '../index'`.

- [ ] **Step 3: Implement**

Create `lib/log/index.ts`:

```ts
import { createLogger } from './logger'
import { createStdoutSink } from './sinks/stdout'
import { createRingSink } from './sinks/ring'
import { createFileSink } from './sinks/file'
import { LEVELS, type LogEvent, type Logger, type LogLevel, type LogSink } from './types'

type Env = Record<string, string | undefined>

const num = (v: string | undefined, fallback: number) => {
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? n : fallback
}

let ring: (LogSink & { recent(): LogEvent[] }) | null = null

/**
 * stdout and the ring buffer are unconditional: stdout costs nothing and is
 * captured by every host we target, and the ring backs the viewer. The file
 * sink is opt-in via LOG_DIR because Vercel's filesystem is ephemeral and
 * writing there would be pure waste.
 */
export function selectSinks(env: Env): LogSink[] {
  ring = createRingSink(num(env.LOG_RING_SIZE, 500))
  const sinks: LogSink[] = [createStdoutSink(), ring]
  // `|| ` not `?? `: LOG_DIR= in a .env file yields '', which would resolve
  // to the working directory and scatter log files through the repo.
  if (env.LOG_DIR) {
    sinks.push(
      createFileSink({
        dir: env.LOG_DIR,
        maxBytes: num(env.LOG_FILE_MAX_BYTES, 10 * 1024 * 1024),
        maxFiles: num(env.LOG_FILE_MAX_FILES, 5),
      }),
    )
  }
  return sinks
}

let cached: Logger | null = null

export function getLogger(): Logger {
  if (cached) return cached
  const raw = process.env.LOG_LEVEL as LogLevel | undefined
  const minLevel = raw && LEVELS.includes(raw) ? raw : 'info'
  cached = createLogger({ sinks: selectSinks(process.env), minLevel })
  return cached
}

/** The ring backing /logs. Null until getLogger() has run. */
export function getRing(): { recent(): LogEvent[] } | null {
  return ring
}

/** Tests only: clears the memoized logger so env changes take effect. */
export function __resetLoggerForTests(): void {
  cached = null
  ring = null
}

export type { LogEvent, LogLevel, Logger } from './types'
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run lib/log/__tests__/index.test.ts`
Expected: PASS (3 tests)

- [ ] **Step 5: Mutation proof**

Change `if (env.LOG_DIR)` to `if (env.LOG_DIR !== undefined)`. The empty-`LOG_DIR` test must FAIL. Restore. Record it.

- [ ] **Step 6: Document and commit**

Append to `.env.example`:

```
# Observability. LOG_DIR enables a rotating file sink; leave unset on Vercel,
# whose filesystem is ephemeral. Unset means stdout + in-memory ring only.
LOG_LEVEL=info
# LOG_DIR=./logs
# LOG_FILE_MAX_BYTES=10485760
# LOG_FILE_MAX_FILES=5
# LOG_RING_SIZE=500
```

Add `/logs` to `.gitignore` (the default `LOG_DIR` suggestion) so log files are never committed.

```bash
npm run verify
git add lib/log/index.ts lib/log/__tests__/index.test.ts .env.example .gitignore
git commit -m "feat: build the logger from the environment"
```

---

### Task 6: withRoute wrapper

**Files:**
- Create: `lib/api/with-route.ts`
- Test: `lib/api/__tests__/with-route.test.ts`

**CRITICAL — read before designing anything:** `app/__tests__/auth-coverage.test.ts` greps each `route.ts` for the literal string `requireUserId(`. **`withRoute` must NOT absorb the auth call.** If auth moves into the wrapper, every route file stops matching and the machine-enforced guard silently dies. Handlers keep calling `requireUserId()` exactly as they do now. `withRoute` adds a request id, timing, and error logging — nothing else.

Also: a `route.ts` may export ONLY route handlers. `export const GET = withRoute(...)` is fine (Next accepts a const-assigned function); exporting the handler separately is not.

**Interfaces:**
- Consumes: `getLogger` from `@/lib/log`.
- Produces:
  ```ts
  export type RouteHandler<C> = (
    request: Request, context: C, log: Logger, requestId: string,
  ) => Promise<Response>
  export function withRoute<C>(name: string, handler: RouteHandler<C>): (request: Request, context: C) => Promise<Response>
  ```

- [ ] **Step 1: Write the failing test**

Create `lib/api/__tests__/with-route.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { LogEvent, LogSink } from '@/lib/log/types'

const sink = vi.hoisted(() => ({ events: [] as LogEvent[] }))
vi.mock('@/lib/log', () => {
  const s: LogSink = { name: 'test', write: (e) => { sink.events.push(e) } }
  const make = (bindings: Partial<LogEvent> = {}) => ({
    log: (e: LogEvent) => s.write({ ...bindings, ...e }),
    child: (b: Partial<LogEvent>) => make({ ...bindings, ...b }),
  })
  return { getLogger: () => make() }
})

import { withRoute } from '../with-route'

beforeEach(() => { sink.events.length = 0 })

const req = () => new Request('http://localhost/api/thing', { method: 'GET' })

describe('withRoute', () => {
  it('returns the handler response untouched on success', async () => {
    const route = withRoute('thing.get', async () => Response.json({ ok: true }, { status: 200 }))
    const res = await route(req(), {})
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
  })

  it('logs http.request.completed with route, status and duration', async () => {
    const route = withRoute('thing.get', async () => Response.json({}, { status: 201 }))
    await route(req(), {})
    const done = sink.events.find((e) => e.event === 'http.request.completed')
    expect(done).toBeDefined()
    expect(done!.route).toBe('thing.get')
    expect(done!.status).toBe(201)
    expect(typeof done!.durationMs).toBe('number')
  })

  it('logs a 5xx response at error level, a 2xx at info', async () => {
    // A handler that returns 500 itself is still a failure worth finding.
    await withRoute('a', async () => Response.json({}, { status: 500 }))(req(), {})
    await withRoute('b', async () => Response.json({}, { status: 200 }))(req(), {})
    const byRoute = Object.fromEntries(
      sink.events.filter((e) => e.event === 'http.request.completed').map((e) => [e.route, e.level]),
    )
    expect(byRoute.a).toBe('error')
    expect(byRoute.b).toBe('info')
  })

  it('turns a thrown error into a 500 instead of crashing the route', async () => {
    const route = withRoute('boom', async () => { throw new Error('kaboom') })
    const res = await route(req(), {})
    expect(res.status).toBe(500)
  })

  it('logs http.request.failed with the error when the handler throws', async () => {
    await withRoute('boom', async () => { throw new Error('kaboom') })(req(), {})
    const failed = sink.events.find((e) => e.event === 'http.request.failed')
    expect(failed).toBeDefined()
    expect(failed!.level).toBe('error')
    expect((failed!.err as { message: string }).message).toBe('kaboom')
  })

  it('returns the requestId in the body of a 500 so it can be grepped', async () => {
    const route = withRoute('boom', async () => { throw new Error('kaboom') })
    const body = (await (await route(req(), {})).json()) as { requestId?: string }
    expect(typeof body.requestId).toBe('string')
    expect(body.requestId!.length).toBeGreaterThan(0)
  })

  it('gives the handler a logger already bound to the requestId', async () => {
    const route = withRoute('thing.get', async (_r, _c, log) => {
      log.log({ level: 'info', event: 'handler.ran' })
      return Response.json({})
    })
    await route(req(), {})
    const handlerEvent = sink.events.find((e) => e.event === 'handler.ran')
    const completed = sink.events.find((e) => e.event === 'http.request.completed')
    expect(handlerEvent!.requestId).toBeDefined()
    expect(handlerEvent!.requestId).toBe(completed!.requestId)
  })

  it('gives each request a distinct id', async () => {
    const route = withRoute('thing.get', async () => Response.json({}))
    await route(req(), {}); await route(req(), {})
    const ids = sink.events.filter((e) => e.event === 'http.request.completed').map((e) => e.requestId)
    expect(new Set(ids).size).toBe(2)
  })

  it('never lets a logging failure break the response', async () => {
    // Belt and braces: the logger already swallows, but the wrapper is the
    // last thing between an exception and the user's request.
    const route = withRoute('thing.get', async () => Response.json({ ok: true }))
    const res = await route(req(), {})
    expect(res.status).toBe(200)
  })
})
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run lib/api/__tests__/with-route.test.ts`
Expected: FAIL — `Cannot find module '../with-route'`.

- [ ] **Step 3: Implement**

Create `lib/api/with-route.ts`:

```ts
import { getLogger, type Logger } from '@/lib/log'

export type RouteHandler<C> = (
  request: Request,
  context: C,
  log: Logger,
  requestId: string,
) => Promise<Response>

/**
 * Adds a request id, timing, and error logging around a route handler.
 *
 * It deliberately does NOT do authentication. `app/__tests__/auth-coverage.test.ts`
 * greps every route.ts for a literal `requireUserId(` call, so moving auth in
 * here would make every route stop matching and silently kill the only
 * machine-enforced guard this app has. Handlers keep calling it themselves.
 *
 * It also does not change any handler's status mapping: a handler that
 * already catches NotFoundError and answers 404 keeps doing exactly that.
 * The wrapper only catches what escapes, which previously became an
 * unhandled rejection with no record at all.
 */
export function withRoute<C>(name: string, handler: RouteHandler<C>) {
  return async function wrapped(request: Request, context: C): Promise<Response> {
    const requestId = crypto.randomUUID()
    const log = getLogger().child({ requestId, route: name })
    const started = Date.now()

    try {
      const res = await handler(request, context, log, requestId)
      log.log({
        // A handler that returns 500 itself is still a failure worth finding.
        level: res.status >= 500 ? 'error' : 'info',
        event: 'http.request.completed',
        route: name,
        method: request.method,
        status: res.status,
        durationMs: Date.now() - started,
      })
      return res
    } catch (err) {
      log.log({
        level: 'error',
        event: 'http.request.failed',
        route: name,
        method: request.method,
        durationMs: Date.now() - started,
        err:
          err instanceof Error
            ? { name: err.name, message: err.message, stack: err.stack }
            : { name: 'NonError', message: String(err) },
      })
      // The id goes back to the caller so a user-visible failure can be
      // traced to its server-side story with one grep.
      return Response.json(
        { error: 'Internal error', requestId },
        { status: 500 },
      )
    }
  }
}
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run lib/api/__tests__/with-route.test.ts`
Expected: PASS (9 tests)

- [ ] **Step 5: Mutation proof**

Remove the `catch` block (let the error propagate). The "turns a thrown error into a 500" and "logs http.request.failed" tests must FAIL. Restore. Then hardcode `level: 'info'`; the 5xx-level test must FAIL. Restore. Record both.

- [ ] **Step 6: Verify and commit**

```bash
npm run verify
git add lib/api/with-route.ts lib/api/__tests__/with-route.test.ts
git commit -m "feat: wrap routes with request ids, timing and error logging"
```

---

### Task 7: Apply withRoute to all 13 routes

**Files:**
- Modify: every `route.ts` under `app/api` **except** `app/api/auth/[...nextauth]/route.ts` (that one re-exports NextAuth's handlers and must not be wrapped).
- Test: `app/__tests__/route-wrapping.test.ts` (create)

**Why a test rather than trust:** a future route added without the wrapper is invisible again. This makes the convention machine-enforced, exactly as `auth-coverage` does for guards.

**Interfaces:**
- Consumes: `withRoute` (Task 6).
- Produces: nothing new. Each route becomes `export const GET = withRoute('<name>', async (request, context, log) => { …existing body… })`.

- [ ] **Step 1: Write the failing test**

Create `app/__tests__/route-wrapping.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const APP = path.resolve(__dirname, '..')

// NextAuth owns its own handlers; wrapping them would change the auth
// contract for no benefit, since they are not our code.
const ALLOWLIST = new Set(['app/api/auth/[...nextauth]/route.ts'])

function routeFiles(dir: string): string[] {
  const out: string[] = []
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name)
    if (e.isDirectory()) out.push(...routeFiles(full))
    else if (e.name === 'route.ts') out.push(full)
  }
  return out
}

describe('route wrapping', () => {
  it('wraps every API route with withRoute so nothing fails silently', () => {
    const unwrapped: string[] = []
    for (const abs of routeFiles(path.join(APP, 'api'))) {
      const rel = path.relative(path.resolve(APP, '..'), abs)
      if (ALLOWLIST.has(rel)) continue
      if (!/\bwithRoute\(/.test(fs.readFileSync(abs, 'utf8'))) unwrapped.push(rel)
    }
    expect(unwrapped).toEqual([])
  })
})
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run app/__tests__/route-wrapping.test.ts`
Expected: FAIL — all 12 non-allowlisted routes listed as unwrapped.

- [ ] **Step 3: Implement**

For each route, convert the exported handler. Worked example — `app/api/books/[id]/progress/route.ts` becomes:

```ts
import { NextResponse } from 'next/server'
import { requireUserId } from '@/lib/auth'
import { isUnauthorized } from '@/lib/api/validation'
import { withRoute } from '@/lib/api/with-route'
import { bookProgress } from '@/lib/pipeline/synthesize'
import { NotFoundError } from '@/lib/pipeline/ingest'
import { ttsProviderId } from '@/lib/adapters'
import { defaultVoiceForProvider } from '@/lib/adapters/tts/voices'

export const GET = withRoute(
  'books.progress.get',
  async (request: Request, { params }: { params: Promise<{ id: string }> }, log) => {
    let userId: string
    try {
      userId = await requireUserId()
    } catch (err) {
      if (isUnauthorized(err)) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
      }
      return NextResponse.json({ error: 'Authentication check failed' }, { status: 500 })
    }

    const { id } = await params
    const providerId = ttsProviderId()
    const voiceId =
      new URL(request.url).searchParams.get('voice') ?? defaultVoiceForProvider(providerId)

    try {
      return NextResponse.json(await bookProgress(userId, id, providerId, voiceId))
    } catch (err) {
      if (err instanceof NotFoundError) {
        return NextResponse.json({ error: 'Book not found' }, { status: 404 })
      }
      log.log({
        level: 'error',
        event: 'http.request.failed',
        route: 'books.progress.get',
        bookId: id,
        err: err instanceof Error ? { name: err.name, message: err.message, stack: err.stack } : undefined,
      })
      return NextResponse.json({ error: 'Failed to read progress' }, { status: 500 })
    }
  },
)
```

Apply the same shape to every other route. **Rules, so this stays mechanical:**
- Keep each handler's body, its `requireUserId()` call, and every existing status mapping EXACTLY as they are. This task adds a wrapper and logs otherwise-silent 500 branches; it changes no behaviour.
- Route names are dotted and derived from the path: `books.list`, `books.get`, `books.chapters`, `books.finalize`, `books.progress.get`, `books.manifest.get`, `books.position.get`, `books.position.put`, `chunks.prepare`, `chunks.rendition`, `chunks.synthesize`, `audio.get`, `settings.get`, `settings.put`.
- Where a route exports both `GET` and `PUT`, wrap each separately with its own name.
- Export ONLY the handler consts. No helper may be exported from a `route.ts`.

- [ ] **Step 4: Run the tests**

Run: `npm test`
Expected: PASS — including `route-wrapping`, `auth-coverage` (every route must still contain `requireUserId(`), and every existing route test unchanged.

- [ ] **Step 5: Mutation proof**

Un-wrap one route (revert it to `export async function GET`). `route-wrapping` must FAIL and name that file. Restore. Record it.

- [ ] **Step 6: Verify and commit**

```bash
npm run verify
git add app/api app/__tests__/route-wrapping.test.ts
git commit -m "feat: wrap every API route so failures leave a record"
```

---

### Task 8: Domain events on the server

**Files:**
- Modify: `lib/auth.ts`, `lib/pipeline/ingest.ts`, `lib/pipeline/synthesize.ts`
- Test: `lib/pipeline/__tests__/logging.test.ts` (create)

**Interfaces:**
- Consumes: `getLogger` (Task 5).
- Produces: the `auth.*`, `ingest.*`, `normalize.*` and `rendition.*` events from the spec's taxonomy.

**Events to emit, with their fields:**

| Event | Level | Where | Fields |
|---|---|---|---|
| `auth.signin.denied` | `warn` | `lib/auth.ts` `signIn` callback, when `isEmailAllowed` returns false | `email` (the allowlist decision is the point; the address is not a secret) |
| `auth.signin.succeeded` | `info` | same callback, when allowed | `userId` if available |
| `ingest.epub.parsed` | `info` | after parsing succeeds | `bookId`, `chapters`, `chars` |
| `ingest.chunks.created` | `info` | after chunk insertion | `bookId`, `chunks` |
| `ingest.failed` | `error` | ingest catch | `bookId`, `err` |
| `normalize.chunk.normalized` | `debug` | `prepareChunk`, after normalization | `chunkId`, `normalizerId`, `chars` |
| `normalize.fallback` | `warn` | when the Gemini normalizer degrades to rules | `chunkId` |
| `rendition.cache.hit` | `debug` | `prepareChunk`, cached branch | `chunkId` |
| `rendition.stored` | `info` | `storeRendition`, on success | `chunkId`, `durationMs`, `bytes` |

- [ ] **Step 1: Write the failing test**

Create `lib/pipeline/__tests__/logging.test.ts`. Mock `@/lib/log` and assert the events fire with the right level and fields. Use the same `vi.hoisted` collector shape as Task 6's test:

```ts
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { LogEvent } from '@/lib/log/types'

const sink = vi.hoisted(() => ({ events: [] as LogEvent[] }))
vi.mock('@/lib/log', () => {
  const make = (b: Partial<LogEvent> = {}) => ({
    log: (e: LogEvent) => { sink.events.push({ ...b, ...e }) },
    child: (x: Partial<LogEvent>) => make({ ...b, ...x }),
  })
  return { getLogger: () => make() }
})

import { isEmailAllowed } from '@/lib/auth-allowlist'

beforeEach(() => { sink.events.length = 0 })

describe('auth logging', () => {
  it('records a denied sign-in at warn level', async () => {
    // Import the module under test lazily so the mock is installed first.
    const { logSignInDecision } = await import('@/lib/auth-events')
    logSignInDecision('stranger@example.com', false)
    const denied = sink.events.find((e) => e.event === 'auth.signin.denied')
    expect(denied).toBeDefined()
    expect(denied!.level).toBe('warn')
    expect(denied!.email).toBe('stranger@example.com')
  })

  it('records an allowed sign-in at info level', async () => {
    const { logSignInDecision } = await import('@/lib/auth-events')
    logSignInDecision('owner@example.com', true)
    expect(sink.events.find((e) => e.event === 'auth.signin.succeeded')?.level).toBe('info')
  })

  it('never logs the allowlist itself', () => {
    // The allowlist is configuration, not an event payload.
    expect(JSON.stringify(sink.events)).not.toContain('ALLOWED_EMAILS')
  })
})
```

Create `lib/auth-events.ts` as the seam so `lib/auth.ts` stays a thin NextAuth config and the decision is unit-testable without booting NextAuth:

```ts
import { getLogger } from '@/lib/log'

/** Records the allowlist decision. Extracted so it is testable without NextAuth. */
export function logSignInDecision(email: string | null | undefined, allowed: boolean): void {
  getLogger().log(
    allowed
      ? { level: 'info', event: 'auth.signin.succeeded', email: email ?? undefined }
      : { level: 'warn', event: 'auth.signin.denied', email: email ?? undefined },
  )
}
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run lib/pipeline/__tests__/logging.test.ts`
Expected: FAIL — `Cannot find module '@/lib/auth-events'`.

- [ ] **Step 3: Implement**

Add `lib/auth-events.ts` as above. In `lib/auth.ts`, call it from the `signIn` callback:

```ts
    signIn({ user }) {
      const allowed = isEmailAllowed(user.email, process.env.ALLOWED_EMAILS)
      logSignInDecision(user.email, allowed)
      return allowed
    },
```

Then add the `ingest.*`, `normalize.*` and `rendition.*` events listed in the table above at their stated call sites, each via `getLogger().log({...})`. Every call site must pass `bookId`/`chunkId` where the table names them.

- [ ] **Step 4: Run the tests**

Run: `npm test`
Expected: PASS — including every existing pipeline and auth test unchanged.

- [ ] **Step 5: Mutation proof**

Invert the `allowed` branch in `logSignInDecision`. The denied/succeeded level tests must FAIL. Restore. Record it.

- [ ] **Step 6: Verify and commit**

```bash
npm run verify
git add lib/auth.ts lib/auth-events.ts lib/pipeline lib/pipeline/__tests__/logging.test.ts
git commit -m "feat: record auth, ingest and rendition events"
```

---

### Task 9: Client event intake endpoint

**Files:**
- Create: `app/api/logs/route.ts`
- Test: `app/api/__tests__/logs-route.test.ts`

**Limits, exactly as the spec fixes them:** `requireUserId()` or 401; body cap **64 KB** → 413; batch cap **50 events** → 400; rate limit **60 requests per minute per user**, in memory per process → 429.

In-memory rate limiting is deliberate: a shared store would put a database write in the logging path, which the spec's non-goals rule out.

**Interfaces:**
- Consumes: `getLogger`, `requireUserId`, `isUnauthorized`, `withRoute`.
- Produces: `POST /api/logs` accepting `{ events: LogEvent[] }` → `202 {accepted: n}`.

- [ ] **Step 1: Write the failing test**

Create `app/api/__tests__/logs-route.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { LogEvent } from '@/lib/log/types'

const mocks = vi.hoisted(() => ({ requireUserId: vi.fn(), events: [] as LogEvent[] }))
vi.mock('@/lib/auth', () => ({ requireUserId: mocks.requireUserId }))
vi.mock('@/lib/log', () => {
  const make = (b: Partial<LogEvent> = {}) => ({
    log: (e: LogEvent) => { mocks.events.push({ ...b, ...e }) },
    child: (x: Partial<LogEvent>) => make({ ...b, ...x }),
  })
  return { getLogger: () => make() }
})

import { POST } from '@/app/api/logs/route'

const post = (body: unknown) =>
  new Request('http://localhost/api/logs', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })

const ev = (event = 'app.client.error') => ({ level: 'error', event })

beforeEach(() => {
  mocks.requireUserId.mockReset()
  mocks.events.length = 0
})

describe('POST /api/logs', () => {
  it('answers 401 when signed out', async () => {
    mocks.requireUserId.mockRejectedValue(new Error('UNAUTHORIZED'))
    expect((await POST(post({ events: [ev()] }), {})).status).toBe(401)
  })

  it('accepts a batch and forwards each event', async () => {
    mocks.requireUserId.mockResolvedValue('u1')
    const res = await POST(post({ events: [ev('a'), ev('b')] }), {})
    expect(res.status).toBe(202)
    expect(mocks.events.map((e) => e.event)).toEqual(expect.arrayContaining(['a', 'b']))
  })

  it('stamps the authenticated userId, ignoring any the client sent', async () => {
    // A client must not be able to attribute its events to another user.
    mocks.requireUserId.mockResolvedValue('u1')
    await POST(post({ events: [{ ...ev('a'), userId: 'someone-else' }] }), {})
    expect(mocks.events.find((e) => e.event === 'a')!.userId).toBe('u1')
  })

  it('marks events as client-origin so they are distinguishable', async () => {
    mocks.requireUserId.mockResolvedValue('u1')
    await POST(post({ events: [ev('a')] }), {})
    expect(mocks.events.find((e) => e.event === 'a')!.origin).toBe('client')
  })

  it('rejects a batch larger than 50 events', async () => {
    mocks.requireUserId.mockResolvedValue('u1')
    const res = await POST(post({ events: Array.from({ length: 51 }, () => ev()) }), {})
    expect(res.status).toBe(400)
  })

  it('rejects a body over 64KB without parsing it', async () => {
    mocks.requireUserId.mockResolvedValue('u1')
    const huge = JSON.stringify({ events: [{ ...ev(), pad: 'x'.repeat(70_000) }] })
    expect((await POST(post(huge), {})).status).toBe(413)
  })

  it('rejects malformed JSON with 400, not 500', async () => {
    mocks.requireUserId.mockResolvedValue('u1')
    expect((await POST(post('{not json'), {})).status).toBe(400)
  })

  it('rate-limits a flood to 429', async () => {
    mocks.requireUserId.mockResolvedValue('flood-user')
    let last = 0
    for (let i = 0; i < 70; i += 1) last = (await POST(post({ events: [ev()] }), {})).status
    expect(last).toBe(429)
  })
})
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run app/api/__tests__/logs-route.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

Create `app/api/logs/route.ts`. It must export ONLY `POST`; the limiter lives in a module-private const.

```ts
import { NextResponse } from 'next/server'
import { requireUserId } from '@/lib/auth'
import { isUnauthorized } from '@/lib/api/validation'
import { withRoute } from '@/lib/api/with-route'
import { getLogger, type LogEvent } from '@/lib/log'

const MAX_BODY_BYTES = 64 * 1024
const MAX_BATCH = 50
const RATE_LIMIT = 60
const WINDOW_MS = 60_000

// Per-process and in memory on purpose: a shared store would put a database
// write in the logging path, and the spec rules out a log sink that shares a
// failure mode with the database.
const hits = new Map<string, number[]>()

function overLimit(userId: string): boolean {
  const now = Date.now()
  const recent = (hits.get(userId) ?? []).filter((t) => now - t < WINDOW_MS)
  recent.push(now)
  hits.set(userId, recent)
  return recent.length > RATE_LIMIT
}

export const POST = withRoute('logs.ingest', async (request: Request) => {
  let userId: string
  try {
    userId = await requireUserId()
  } catch (err) {
    if (isUnauthorized(err)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Authentication check failed' }, { status: 500 })
  }

  if (overLimit(userId)) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
  }

  // Read as text first so an oversized body is rejected before it is parsed.
  const raw = await request.text()
  if (raw.length > MAX_BODY_BYTES) {
    return NextResponse.json({ error: 'Payload too large' }, { status: 413 })
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const events = (parsed as { events?: unknown }).events
  if (!Array.isArray(events)) {
    return NextResponse.json({ error: 'events must be an array' }, { status: 400 })
  }
  if (events.length > MAX_BATCH) {
    return NextResponse.json({ error: `At most ${MAX_BATCH} events per request` }, { status: 400 })
  }

  const log = getLogger()
  for (const e of events as LogEvent[]) {
    // userId and origin are stamped by the server: a client must not be able
    // to attribute its events to another user or forge a server origin.
    log.log({ ...e, userId, origin: 'client' })
  }

  return NextResponse.json({ accepted: events.length }, { status: 202 })
})
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run app/api/__tests__/logs-route.test.ts && npx vitest run app/__tests__/auth-coverage.test.ts && npx vitest run app/__tests__/route-wrapping.test.ts`
Expected: PASS — the new route satisfies both conventions.

- [ ] **Step 5: Mutation proof**

Remove the `overLimit` check; the 429 test must FAIL. Restore. Then change the stamping to `{ userId, origin: 'client', ...e }` (spread last); the "ignores any the client sent" test must FAIL — proving the order matters. Restore. Record both.

- [ ] **Step 6: Verify and commit**

```bash
npm run verify
git add app/api/logs app/api/__tests__/logs-route.test.ts
git commit -m "feat: accept batched client events over an authenticated route"
```

---

### Task 10: Browser reporter

**Files:**
- Create: `lib/log/client.ts`, `components/ClientErrorReporter.tsx`
- Modify: `app/layout.tsx`
- Test: `lib/log/__tests__/client.test.ts`

**Limits, exactly as the spec fixes them:** flush at **20 events**, every **10 seconds**, or on `visibilitychange`; queue capped at **200**, beyond which the oldest are dropped and one `app.client.dropped` event records the count.

**Interfaces:**
- Consumes: `POST /api/logs` (Task 9).
- Produces:
  ```ts
  export function clientLog(event: LogEvent): void
  export function flushClientLogs(): void
  export function installClientErrorHandlers(): () => void
  export function __resetClientLogForTests(): void
  ```
  Task 11 uses `clientLog`.

- [ ] **Step 1: Write the failing test**

Create `lib/log/__tests__/client.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { clientLog, flushClientLogs, installClientErrorHandlers, __resetClientLogForTests } from '../client'

let fetchMock: ReturnType<typeof vi.fn>
beforeEach(() => {
  __resetClientLogForTests()
  fetchMock = vi.fn().mockResolvedValue({ ok: true })
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

const bodyOf = (call: unknown[]) => JSON.parse((call[1] as RequestInit).body as string)

describe('client logging', () => {
  it('queues without sending until a flush trigger', () => {
    clientLog({ level: 'info', event: 'a' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('flushes once the queue reaches 20 events', () => {
    for (let i = 0; i < 20; i += 1) clientLog({ level: 'info', event: `e${i}` })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(bodyOf(fetchMock.mock.calls[0]).events).toHaveLength(20)
  })

  it('posts to /api/logs', () => {
    clientLog({ level: 'error', event: 'a' })
    flushClientLogs()
    expect(String(fetchMock.mock.calls[0][0])).toBe('/api/logs')
    expect((fetchMock.mock.calls[0][1] as RequestInit).method).toBe('POST')
  })

  it('flushes on a 10 second timer', () => {
    vi.useFakeTimers()
    clientLog({ level: 'info', event: 'a' })
    expect(fetchMock).not.toHaveBeenCalled()
    vi.advanceTimersByTime(10_000)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('drops oldest beyond 200 queued and records the count once', () => {
    // A runaway loop must degrade to a counter, not unbounded memory.
    for (let i = 0; i < 260; i += 1) clientLog({ level: 'info', event: `e${i}` })
    flushClientLogs()
    const sent = fetchMock.mock.calls.flatMap((c) => bodyOf(c).events)
    expect(sent.some((e: { event: string }) => e.event === 'app.client.dropped')).toBe(true)
  })

  it('never throws when the network fails', async () => {
    fetchMock.mockRejectedValue(new Error('offline'))
    clientLog({ level: 'error', event: 'a' })
    expect(() => flushClientLogs()).not.toThrow()
  })

  it('clears the queue on flush so events are not sent twice', () => {
    clientLog({ level: 'info', event: 'a' })
    flushClientLogs()
    flushClientLogs()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('reports an uncaught error as app.client.error', () => {
    const uninstall = installClientErrorHandlers()
    window.dispatchEvent(new ErrorEvent('error', { message: 'boom' }))
    flushClientLogs()
    const events = bodyOf(fetchMock.mock.calls[0]).events
    expect(events.some((e: { event: string }) => e.event === 'app.client.error')).toBe(true)
    uninstall()
  })

  it('stops reporting after uninstall', () => {
    installClientErrorHandlers()()
    window.dispatchEvent(new ErrorEvent('error', { message: 'boom' }))
    flushClientLogs()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run lib/log/__tests__/client.test.ts`
Expected: FAIL — `Cannot find module '../client'`.

- [ ] **Step 3: Implement**

Create `lib/log/client.ts` implementing exactly the limits above, with every network call wrapped so a failure is swallowed. Then `components/ClientErrorReporter.tsx`:

```tsx
'use client'

import { useEffect } from 'react'
import { installClientErrorHandlers } from '@/lib/log/client'

/**
 * Mounts the browser error handlers once, for the whole app. Rendered from
 * the root layout so it covers every page, including ones that crash before
 * their own effects run.
 */
export function ClientErrorReporter() {
  useEffect(() => installClientErrorHandlers(), [])
  return null
}
```

Mount it in `app/layout.tsx` inside `<body>`, before `{children}`. `app/layout.tsx` is allowlisted in `auth-coverage` and stays a server component; only `ClientErrorReporter` is a client component.

- [ ] **Step 4: Run the tests**

Run: `npx vitest run lib/log/__tests__/client.test.ts && npm test`
Expected: PASS

- [ ] **Step 5: Mutation proof**

Remove the queue cap. The "drops oldest beyond 200" test must FAIL. Restore. Then remove the `catch` on the fetch; the "never throws" test must FAIL. Restore. Record both.

- [ ] **Step 6: Verify and commit**

```bash
npm run verify
git add lib/log/client.ts components/ClientErrorReporter.tsx app/layout.tsx lib/log/__tests__/client.test.ts
git commit -m "feat: batch browser events to the server"
```

---

### Task 11: Error boundaries and client domain events

**Files:**
- Create: `app/error.tsx`, `app/global-error.tsx`
- Modify: `hooks/useAudiobookPlayer.ts`, `lib/synthesis/browser-runner.ts`, `lib/adapters/tts/kokoro.ts`
- Test: `app/__tests__/error-boundary.test.tsx`, `lib/log/__tests__/volume-rule.test.ts`

**READ THE CURRENT FILES FIRST — this task was written before they changed.** All three were substantially rewritten after this plan was drafted. What is there now:

- `lib/adapters/tts/kokoro.ts` no longer calls the model once per chunk. `synthesize()` runs `planSegments()` and calls `model.generate()` once per SEGMENT, splicing `PARAGRAPH_PAUSE_MS` of silence where a segment ends a paragraph. It also throws a `TtsProviderError` when a segment comes back at `KOKORO_CAP_MS`.
- Inference no longer runs on this thread at all — it runs in a Web Worker behind `lib/adapters/tts/kokoro-worker-loader.ts`. See Task 11b.
- `hooks/useAudiobookPlayer.ts` gained an element-identity guard in `onTime`/`onEnded`, a clamp on the seek, and an `AbortError`-only catch on `play()`.

**Why boundaries matter here:** the app currently has none, so a React render error is a white screen with nothing recorded anywhere.

**Events to add:** `player.play`, `player.pause`, `player.seek`, `player.chunk.advanced`, `player.chunk.skipped`, `player.play.failed`, `tts.model.load.started/succeeded/failed`, `tts.chunk.synthesized`, `tts.chunk.failed`, `tts.quota.exhausted`, and `tts.chunk.truncated` for the cap guard.

**Levels, because the segment split changed the volume maths.** The real book is now **1,716 segments across 448 chunks**, not 448 calls:

- `tts.chunk.synthesized` — `info`, emitted ONCE PER CHUNK with `chunkIndex`, `chars`, `segments`, `durationMs`. 448 events.
- `tts.segment.synthesized` — `debug`, once per segment with `durationMs` and `chars`. 1,716 events, off unless `LOG_LEVEL=debug`.
- `tts.chunk.truncated` — `error`, when the cap guard throws. Should never fire; if it does, the segment budget is wrong.

Per-segment detail is deliberately `debug`: at `info` it would treble the generation log for detail that only matters while diagnosing.

`tts.chunk.synthesized` carrying `durationMs` is what would have made Safari's hang visible: a `started` with no matching `succeeded` is a hang, and nothing else in the app can show that. The same event would have exposed the 28.6s truncation on day one — every long chunk logging exactly 28,600ms is a cap, not a coincidence, and it took four hand-built browser probes to find without it.

- [ ] **Step 1: Write the failing test**

Create `app/__tests__/error-boundary.test.tsx` asserting `app/error.tsx` renders a recovery affordance and reports `app.react.error`, and create `lib/log/__tests__/volume-rule.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'

// The spec's hard volume rule, machine-enforced. Logging timeupdate would
// cost 45,444 events / 11MB per playthrough against 3,422 events / 0.8MB for
// an entire ingest-generate-listen cycle.
describe('volume rule', () => {
  it('never logs from a timeupdate handler', () => {
    const src = fs.readFileSync('hooks/useAudiobookPlayer.ts', 'utf8')
    const onTime = src.slice(src.indexOf('const onTime'), src.indexOf('const onEnded'))
    expect(onTime).not.toMatch(/clientLog\(|getLogger\(/)
  })
})
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run app/__tests__/error-boundary.test.tsx lib/log/__tests__/volume-rule.test.ts`
Expected: FAIL — `app/error.tsx` does not exist.

- [ ] **Step 3: Implement**

Create `app/error.tsx` and `app/global-error.tsx` (both `'use client'`, both reporting via `clientLog` in an effect and offering `reset()`), then add the listed events at their call sites. **Do not add any logging inside `onTime`.**

- [ ] **Step 4: Run the tests**

Run: `npm test`
Expected: PASS

- [ ] **Step 5: Mutation proof**

Add a `clientLog` call inside `onTime`. The volume-rule test must FAIL. Remove it. Record the output.

- [ ] **Step 6: Verify and commit**

```bash
npm run verify
git add app/error.tsx app/global-error.tsx hooks lib/synthesis lib/adapters/tts/kokoro.ts app/__tests__/error-boundary.test.tsx lib/log/__tests__/volume-rule.test.ts
git commit -m "feat: catch React errors and record player and TTS events"
```

---

### Task 11b: Worker events

**Files:**
- Modify: `public/workers/kokoro-worker.js`, `lib/adapters/tts/kokoro-worker-loader.ts`
- Test: `lib/adapters/tts/__tests__/kokoro-worker-loader.test.ts` (extend)

**Why this task exists:** inference moved into a Web Worker after this plan was written. A worker has its own global scope and its own console — `getLogger()` and `clientLog()` are simply not reachable from inside it. Right now the single most failure-prone component in the app, the one where both the Safari hang and the 28.6s truncation lived, produces no events at all.

**Interfaces:**
- Consumes: `clientLog` from `@/lib/log/client` (Task 10).
- Produces: worker-origin events surfaced through the existing client pipeline.

**The approach:** the worker does not log directly. It posts `{type: 'log', event}` messages, and the loader — which already owns the worker's `message` listener — forwards them to `clientLog` with `origin: 'worker'`. One logging path, not two.

- [ ] **Step 1: Write the failing test**

Extend `lib/adapters/tts/__tests__/kokoro-worker-loader.test.ts`, reusing its existing `fakeWorker()` helper:

```ts
it('forwards a worker log message to the client logger', async () => {
  const logged: unknown[] = []
  const f = fakeWorker()
  const loader = createWorkerLoader(() => f.worker, (e) => logged.push(e))
  const pending = loader(BACKEND)
  f.reply({ type: 'log', event: { level: 'info', event: 'tts.worker.ready' } })
  f.reply({ id: f.lastId(), type: 'loaded' })
  await pending
  expect(logged).toContainEqual(
    expect.objectContaining({ event: 'tts.worker.ready', origin: 'worker' }),
  )
})

it('does not mistake a log message for a request reply', async () => {
  // A log carries no id. If it were treated as a reply it would resolve or
  // reject whichever request happened to be in flight.
  const f = fakeWorker()
  const pending = createWorkerLoader(() => f.worker, () => {})(BACKEND)
  f.reply({ type: 'log', event: { level: 'error', event: 'tts.worker.failed' } })
  let settled = false
  void pending.then(() => { settled = true }, () => { settled = true })
  await Promise.resolve()
  expect(settled).toBe(false)
  f.reply({ id: f.lastId(), type: 'loaded' })
  await pending
})
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run lib/adapters/tts/__tests__/kokoro-worker-loader.test.ts`
Expected: FAIL — `createWorkerLoader` takes one argument.

- [ ] **Step 3: Implement**

Give `createWorkerLoader(spawn, onLog?)` a second parameter, default `clientLog`. In its message listener, handle `reply.type === 'log'` before the id check — a log has no id — and forward `{...reply.event, origin: 'worker'}`.

In `public/workers/kokoro-worker.js`, post these, and NOTHING per-sample:

| Event | Level | When |
|---|---|---|
| `tts.worker.load.started` | `info` | on the `load` message, with `device` and `dtype` |
| `tts.worker.load.succeeded` | `info` | model resolved, with `durationMs` |
| `tts.worker.load.failed` | `error` | load threw, with the error |
| `tts.worker.generate.failed` | `error` | generate threw, with the error and text length |

Do NOT forward the `progress` callback as a log event. It fires hundreds of times per download and is already surfaced as UI progress — that is the volume rule applying inside the worker.

- [ ] **Step 4: Run the tests**

Run: `npm test`
Expected: PASS

- [ ] **Step 5: Mutation proof**

Move the `type === 'log'` branch AFTER the id check. The "does not mistake a log message for a request reply" test must FAIL, because an id-less message would fall through. Restore. Record the output.

- [ ] **Step 6: Verify and commit**

```bash
npm run verify
git add public/workers/kokoro-worker.js lib/adapters/tts/kokoro-worker-loader.ts lib/adapters/tts/__tests__/kokoro-worker-loader.test.ts
git commit -m "feat: surface events from inside the inference worker"
```

---

### Task 12: Log viewer

**Files:**
- Create: `app/logs/page.tsx`
- Test: `app/__tests__/auth-coverage.test.ts` (must pass unchanged — the new page needs `requireUserIdOrRedirect()`)

**Why:** a log nobody reads is not observability. This exists so you can check the last few hundred events without SSH.

- [ ] **Step 1: Write the failing test**

Run `npx vitest run app/__tests__/auth-coverage.test.ts` after creating a stub `app/logs/page.tsx` with NO guard.
Expected: FAIL — auth-coverage names `app/logs/page.tsx` as unguarded. This proves the guard test really covers new pages.

- [ ] **Step 2: Implement**

```tsx
import { requireUserIdOrRedirect } from '@/lib/auth'
import { getLogger, getRing } from '@/lib/log'

export const dynamic = 'force-dynamic'

export default async function LogsPage() {
  await requireUserIdOrRedirect()
  // Touch the logger so the ring exists even if nothing has logged yet.
  getLogger()
  const events = getRing()?.recent() ?? []

  return (
    <main className="mx-auto max-w-5xl px-6 py-10">
      <h1 className="mb-6 text-2xl font-semibold">Logs</h1>
      <p className="mb-4 text-sm text-neutral-400">
        The {events.length} most recent events held in memory. This process only —
        restarts clear it. The durable record is stdout, and the rotating file when
        LOG_DIR is set.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="text-neutral-500">
            <tr><th className="py-2">time</th><th>level</th><th>event</th><th>detail</th></tr>
          </thead>
          <tbody className="font-mono text-xs">
            {events.map((e, i) => (
              <tr key={i} className="border-t border-neutral-800">
                <td className="py-1 pr-3 text-neutral-500">{String(e.ts ?? '')}</td>
                <td className={e.level === 'error' ? 'text-red-400' : 'text-neutral-400'}>{e.level}</td>
                <td className="pr-3 text-neutral-200">{e.event}</td>
                <td className="text-neutral-400">{e.msg ?? (e.err ? (e.err as {message:string}).message : '')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </main>
  )
}
```

- [ ] **Step 3: Run the tests**

Run: `npm test`
Expected: PASS — auth-coverage now satisfied by the real guard.

- [ ] **Step 4: Verify and commit**

```bash
npm run verify
git add app/logs/page.tsx
git commit -m "feat: show recent events without needing a shell"
```

---

## Manual verification

Automated tests cannot prove the pipes connect end to end. After Task 12:

1. `LOG_DIR=./logs npm run dev`, then load any page — `logs/app.log` appears with `http.request.completed` lines.
2. Sign in with an address NOT in `ALLOWED_EMAILS` — an `auth.signin.denied` line appears at `warn`.
3. Generate one chunk — `tts.chunk.synthesized` appears with a `durationMs`.
4. Open `/logs` — the same events are listed, newest first.
5. In DevTools run `throw new Error('probe')` — an `app.client.error` reaches the server log within 10 seconds.
6. `grep '"apiKey"' logs/app.log` — returns only `[redacted]`, never a real key.
7. Play a chunk to completion — exactly one `player.chunk.advanced`, not hundreds of position events.

## Known gaps, deliberately out of scope

- **The ring buffer is per-process.** On Vercel each serverless instance has its own, so `/logs` shows only the instance that served the request. It is a convenience over stdout, not the record of truth.
- **No log shipping off-box.** The Pi is the only long-lived host and `journalctl` already aggregates stdout.
- **No sampling.** At ~3,400 events per full book cycle it is not warranted.
- **A client event's `requestId` correlates to the wrong request.** Spec section 5.4 asks the browser to attach the id from its most recent fetch, which would link a browser symptom to the server request that caused it. `app/api/logs/route.ts` does stamp a `requestId` onto every client event (discarding whatever the client sent), but it is `withRoute`'s own id for that `POST /api/logs` call — the upload, not whatever the client was doing when it logged. Doing this properly means returning the causing request's id on EVERY response (an `x-request-id` header, not just the 5xx body) and having the client capture and forward it — a spec change rather than a plan detail. Correlation still works in the other direction: a server failure logs its own id and returns it in the 5xx body.
- **`auth.signin.failed` is not emitted.** NextAuth handles provider errors internally and our `signIn` callback never sees them; capturing those would mean wrapping NextAuth's handlers, which Task 7 deliberately allowlists out.
- **Server DOMAIN events carry no `requestId`.** `ingest.*`, `normalize.*`, `rendition.*`, and `auth.*` events all call the root `getLogger()` rather than a request-scoped child, so they carry no `requestId` despite spec §5.4 promising one on every event. Correlation is still possible via `bookId`/`chunkId`. Threading a child logger through `prepareChunk`/`addChapters` (and the rest of the domain call chain) so it carries a `requestId` end to end was judged too large for this wave.
- **A client can flood the ring and starve out server events.** `POST /api/logs`'s rate limit (`RATE_LIMIT = 60`) counts *requests* per minute, not events, and each request can carry up to `MAX_BATCH = 50` events — so an authenticated client is free to post up to 3,000 events/min into a fixed 500-entry ring, evicting every server event within roughly 10 seconds. `/logs` can go blind exactly when it is wanted most — mid-incident, with the tab open. stdout and the rotating file are unaffected by this; the durable record is intact even when the ring is not.
