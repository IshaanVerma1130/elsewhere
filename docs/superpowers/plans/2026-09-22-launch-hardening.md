# Launch Hardening Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Take `main` from "works for the author" to "safe to point strangers at" — rate limiting, error reporting, CI, a health check, container delivery and the public-facing files — without touching the generation loop.

**Architecture:** Shared state lives in Postgres, because Postgres exists on both deployment targets (Vercel + Supabase in production, Raspberry Pi for testing and friends) and a serverless key-value store exists on only one. Every new external dependency is gated on an environment variable so the self-hosted path runs without it. Measurement precedes optimisation.

**Tech Stack:** Next.js 15 App Router, Drizzle ORM over postgres.js, Vitest, `@sentry/nextjs`, GitHub Actions, Docker.

**Spec:** `docs/superpowers/specs/2026-09-22-launch-hardening-design.md`

## Global Constraints

- **Node 24.x.** Vercel builds and functions support 24.x (default), 22.x, 20.x. Local development is on 26.8.2; production has never run this code. Pin to 24.x and run everything there.
- **The generation loop is never rate limited.** `POST /api/chunks/[id]/prepare` and `/api/chunks/[id]/rendition` are excluded. The runner reads any 429 as "park this run", so a rate-limit 429 would stop a twenty-minute generation and report a quota the reader has not reached.
- **Every new vendor is optional.** Sentry activates only when `SENTRY_DSN` is set; unset is a no-op.
- **Before pushing:** `npm run typecheck && npx vitest run && npm run build:verify` — exit codes checked, never piped. `build:verify`, never bare `build`.
- **Branch per change**, PR against `main`, merge with a merge commit, **never `--delete-branch`**. `gh` is at `/opt/homebrew/bin/gh`.
- **Tests: few, each earning its place.** Before keeping a test, mutate the code and confirm it fails.
- **Migrations apply to two databases**: `DATABASE_URL` and `DATABASE_URL_TEST`.
- **`.env` is never staged, committed or printed.**

## File Structure

| File | Responsibility |
|---|---|
| `lib/ratelimit/window.ts` | Pure arithmetic: which bucket a timestamp falls in, when it expires. No I/O. |
| `lib/ratelimit/index.ts` | The Postgres-backed limiter: one UPSERT, fail-open. |
| `lib/ratelimit/classes.ts` | Named route classes and their limits, in one place. |
| `lib/db/schema.ts` | Gains the `rate_limits` table. |
| `lib/api/with-route.ts` | Gains an optional `limit` option. |
| `app/api/health/route.ts` | Public liveness check. |
| `instrumentation.ts`, `sentry.*.config.ts`, `instrumentation-client.ts` | Sentry, gated on DSN. |
| `lib/observability/scrub.ts` | The `beforeSend` that strips request bodies. |
| `.github/workflows/ci.yml` | typecheck + vitest + build on Node 24 with a Postgres service. |
| `Dockerfile`, `docker-compose.yml` | Self-host delivery. |
| `app/robots.ts`, `app/sitemap.ts`, `app/icon.svg`, `app/opengraph-image.tsx` | Public presence. |

---

## Task 1: Groundwork — Redis removal and the Node pin

**Files:**
- Modify: `docker-compose.yml` (delete the `redis` service and the `redis-data` volume)
- Create: `.nvmrc`
- Modify: `package.json` (add `engines`)

**Interfaces:**
- Consumes: nothing.
- Produces: a repo that builds on Node 24, which every later task assumes.

- [ ] **Step 1: Confirm nothing uses Redis**

```bash
grep -rln "redis\|bullmq\|BullMQ" lib app components hooks scripts | grep -v __tests__
```

Expected: no output. If anything prints, stop and report it — the service is not dead after all.

- [ ] **Step 2: Delete the Redis service**

In `docker-compose.yml`, remove the whole `redis:` service block and the `redis-data:` entry under `volumes:`. Leave `postgres` untouched.

- [ ] **Step 3: Pin Node**

Create `.nvmrc`:

```
24
```

In `package.json`, add a top-level `engines` field next to `"scripts"`:

```json
"engines": { "node": ">=24 <25" },
```

- [ ] **Step 4: Run the suite on Node 24**

```bash
nvm install 24 && nvm use 24
npm ci
npm run typecheck && npx vitest run && npm run build:verify
```

Expected: all three pass. **If anything fails, that failure is the point of this task** — it is a Node-26-only assumption that would have surfaced on your first production deploy. Fix it here.

- [ ] **Step 5: Commit**

```bash
git add docker-compose.yml .nvmrc package.json
git commit -m "chore: pin Node to 24.x and drop the unused Redis service"
```

---

## Task 2: Performance measurement

**Files:**
- Create: `docs/performance-2026-09-22.md`

**Interfaces:**
- Consumes: nothing.
- Produces: the numbers Task 6 uses to sanity-check its rate limits, and a costed list of any optimisation work.

**This task writes no application code.** Its deliverable is evidence. Resist fixing what you find; record it.

- [ ] **Step 1: Turn on statement statistics**

```bash
~/.docker/bin/docker exec audiobook-postgres psql -U postgres -d audiobook \
  -c "CREATE EXTENSION IF NOT EXISTS pg_stat_statements;"
~/.docker/bin/docker exec audiobook-postgres psql -U postgres -d audiobook \
  -c "SELECT pg_stat_statements_reset();"
```

- [ ] **Step 2: Exercise the app, then read the query mix**

Start the dev server (`preview_start`, never `npm run dev` in a shell), open a real book, play for a minute, then:

```bash
~/.docker/bin/docker exec audiobook-postgres psql -U postgres -d audiobook -c "
select calls, round(total_exec_time::numeric,1) total_ms,
       round(mean_exec_time::numeric,2) mean_ms, left(query, 90) q
from pg_stat_statements order by total_exec_time desc limit 15;"
```

Record the top statements by **total** time, not mean — an 8 ms query called 4,000 times matters more than a 300 ms query called twice.

- [ ] **Step 3: Check index coverage on the hot statements**

For each of the top five, run `EXPLAIN (ANALYZE, BUFFERS)` and note any `Seq Scan` on `chunks`, `chapters`, `highlights` or `audio_renditions`.

- [ ] **Step 4: Measure concurrency**

```bash
npx autocannon -c 10 -d 20 http://localhost:3000/api/health
npx autocannon -c 25 -d 20 http://localhost:3000/api/health
npx autocannon -c 50 -d 20 http://localhost:3000/api/health
```

`/api/health` does not exist yet — run this step **after Task 7** and record it then, or substitute a signed-out public route. Note latency percentiles and any connection errors: the pool is `max: 5` per instance.

- [ ] **Step 5: Measure the frontend**

In Chrome on a real book, with the Performance panel recording:
- Cold load of `/books/[id]`: total blocking time, longest task, time to first painted text. The reader renders every chunk at once — 4,533 spans on the measured book.
- Thirty seconds of playback: scripting time per second, re-renders per `timeupdate`.
- `useChunkBars`: time one placement pass (`performance.mark` around it) on mount and on a window resize.
- Memory: tab and GPU process at start, after generating 20 chunks, after 10 minutes of playback.
- Repeat cold load with CPU throttling 4× and a 375px viewport.

- [ ] **Step 6: Write the findings**

Create `docs/performance-2026-09-22.md` with: the numbers, a ranked list of what is worth fixing, an estimate against each, and explicitly what was measured and found **fine** — that is as useful as the problems.

- [ ] **Step 7: Commit**

```bash
git add docs/performance-2026-09-22.md
git commit -m "docs: performance measurements before hardening"
```

---

## Task 3: Rate limit window arithmetic

**Files:**
- Create: `lib/ratelimit/window.ts`
- Test: `lib/ratelimit/__tests__/window.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `bucketFor(nowMs: number, windowSeconds: number): number` and `expiresAt(bucket: number, windowSeconds: number): Date`, used by `lib/ratelimit/index.ts`.

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from 'vitest'
import { bucketFor, expiresAt } from '../window'

describe('fixed windows', () => {
  it('puts a whole window into one bucket', () => {
    // A fixed window is one row per (key, bucket). Two requests in the
    // same window must land on the same row or the count never adds up.
    const w = 60
    expect(bucketFor(0, w)).toBe(0)
    expect(bucketFor(59_999, w)).toBe(0)
    expect(bucketFor(60_000, w)).toBe(1)
  })

  it('expires a bucket at the end of its own window', () => {
    // Cleanup deletes on this column, so an expiry inside the window
    // would delete rows that are still counting.
    expect(expiresAt(1, 60).getTime()).toBe(120_000)
  })
})
```

- [ ] **Step 2: Run it and watch it fail**

```bash
npx vitest run lib/ratelimit/__tests__/window.test.ts
```

Expected: FAIL — `Failed to resolve import "../window"`.

- [ ] **Step 3: Implement**

```ts
/**
 * Fixed windows, as plain arithmetic.
 *
 * A fixed window is one counter row per (key, bucket). It permits a
 * burst across a window boundary — twice the limit in one instant, at
 * worst — which a sliding-window log would not. That is the right
 * trade here: the burst is irrelevant for abuse control, and a log
 * costs a row per request instead of a row per window.
 */
export function bucketFor(nowMs: number, windowSeconds: number): number {
  return Math.floor(nowMs / 1000 / windowSeconds)
}

/** The instant this bucket stops counting, and may be deleted. */
export function expiresAt(bucket: number, windowSeconds: number): Date {
  return new Date((bucket + 1) * windowSeconds * 1000)
}
```

- [ ] **Step 4: Run it and watch it pass**

```bash
npx vitest run lib/ratelimit/__tests__/window.test.ts
```

Expected: PASS, 2 tests.

- [ ] **Step 5: Mutation-check**

Change `Math.floor` to `Math.round` and re-run. Expected: the first test fails. Restore it.

- [ ] **Step 6: Commit**

```bash
git add lib/ratelimit/window.ts lib/ratelimit/__tests__/window.test.ts
git commit -m "feat: fixed-window arithmetic for rate limiting"
```

---

## Task 4: The rate_limits table

**Files:**
- Modify: `lib/db/schema.ts`
- Create: `drizzle/00NN_*.sql` (generated)

**Interfaces:**
- Consumes: nothing.
- Produces: the `rateLimits` Drizzle table, imported by `lib/ratelimit/index.ts`.

- [ ] **Step 1: Add the table**

Append to `lib/db/schema.ts`, following the file's existing style:

```ts
/**
 * Fixed-window request counters.
 *
 * Deliberately has no foreign key to `user`: the key may be a hashed IP
 * belonging to nobody signed in, and a limiter that cascades on user
 * deletion would lose its memory exactly when someone abusive deletes
 * their account.
 */
export const rateLimits = pgTable(
  'rate_limits',
  {
    key: text('key').notNull(),
    bucket: bigint('bucket', { mode: 'number' }).notNull(),
    count: integer('count').notNull().default(0),
    expiresAt: timestamp('expires_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.key, t.bucket] }),
    index('rate_limits_expiry_idx').on(t.expiresAt),
  ],
)
```

Add `bigint` to the `drizzle-orm/pg-core` import list at the top of the file.

- [ ] **Step 2: Generate the migration**

```bash
npm run db:generate
```

This creates a new table, so drizzle-kit will not prompt about renames. Read the generated SQL and confirm it contains `CREATE TABLE "rate_limits"` and the primary key.

- [ ] **Step 3: Apply to both databases**

```bash
npm run db:migrate
DATABASE_URL="$DATABASE_URL_TEST" npm run db:migrate
```

Both. A migration applied to only the first fails ~60 tests with "column does not exist".

- [ ] **Step 4: Verify**

```bash
~/.docker/bin/docker exec audiobook-postgres psql -U postgres -d audiobook -c "\d rate_limits"
```

Expected: the table, with a composite primary key on `(key, bucket)`.

- [ ] **Step 5: Commit**

```bash
git add lib/db/schema.ts drizzle/
git commit -m "feat: a table for fixed-window request counters"
```

---

## Task 5: The limiter

**Files:**
- Create: `lib/ratelimit/index.ts`
- Test: `lib/ratelimit/__tests__/limiter.test.ts`

**Interfaces:**
- Consumes: `bucketFor`, `expiresAt` from `lib/ratelimit/window.ts`; `rateLimits` from `lib/db/schema.ts`.
- Produces: `consume(key: string, limit: number, windowSeconds: number): Promise<{ allowed: boolean; retryAfterSeconds: number }>`, used by `lib/api/with-route.ts`.

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect, beforeEach } from 'vitest'
import { db } from '@/lib/db'
import { rateLimits } from '@/lib/db/schema'
import { consume } from '../index'

beforeEach(async () => {
  await db.delete(rateLimits)
})

describe('consuming a rate limit', () => {
  it('allows up to the limit and refuses after it', async () => {
    const key = `test:${crypto.randomUUID()}`
    expect((await consume(key, 2, 60)).allowed).toBe(true)
    expect((await consume(key, 2, 60)).allowed).toBe(true)
    const third = await consume(key, 2, 60)
    expect(third.allowed).toBe(false)
    expect(third.retryAfterSeconds).toBeGreaterThan(0)
  })

  it('counts each key separately', async () => {
    const a = `test:${crypto.randomUUID()}`
    const b = `test:${crypto.randomUUID()}`
    await consume(a, 1, 60)
    expect((await consume(b, 1, 60)).allowed).toBe(true)
  })
})
```

- [ ] **Step 2: Run it and watch it fail**

```bash
npx vitest run lib/ratelimit/__tests__/limiter.test.ts
```

Expected: FAIL — cannot resolve `../index`.

- [ ] **Step 3: Implement**

```ts
import { sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { bucketFor, expiresAt } from './window'

/** One in this many calls also sweeps expired rows. */
const SWEEP_ODDS = 200

/**
 * Count one request against a key, and say whether it may proceed.
 *
 * A single statement: the INSERT ... ON CONFLICT DO UPDATE is atomic
 * under concurrency without a transaction or a lock, which is what
 * makes this safe when several serverless instances share one database.
 *
 * FAILS OPEN. If the limiter's own query fails, the request proceeds.
 * A limiter that takes the site down when the database hiccups
 * amplifies an outage instead of containing abuse.
 */
export async function consume(
  key: string,
  limit: number,
  windowSeconds: number,
): Promise<{ allowed: boolean; retryAfterSeconds: number }> {
  const now = Date.now()
  const bucket = bucketFor(now, windowSeconds)
  const expires = expiresAt(bucket, windowSeconds)

  try {
    const rows = await db.execute<{ count: number }>(sql`
      insert into rate_limits (key, bucket, count, expires_at)
      values (${key}, ${bucket}, 1, ${expires})
      on conflict (key, bucket)
      do update set count = rate_limits.count + 1
      returning count
    `)
    const count = Number(rows[0]?.count ?? 1)

    if (Math.random() * SWEEP_ODDS < 1) {
      // Opportunistic, so there is no scheduled job to own on either
      // deployment target. Failure here is irrelevant to the caller.
      void db
        .execute(sql`delete from rate_limits where expires_at < now()`)
        .catch(() => {})
    }

    return {
      allowed: count <= limit,
      retryAfterSeconds: Math.max(1, Math.ceil((expires.getTime() - now) / 1000)),
    }
  } catch {
    return { allowed: true, retryAfterSeconds: 0 }
  }
}
```

- [ ] **Step 4: Run it and watch it pass**

```bash
npx vitest run lib/ratelimit/__tests__/limiter.test.ts
```

Expected: PASS, 2 tests.

- [ ] **Step 5: Mutation-check**

Change `count <= limit` to `count < limit` and re-run. Expected: the first test fails (the second call is refused). Restore it.

- [ ] **Step 6: Commit**

```bash
git add lib/ratelimit/index.ts lib/ratelimit/__tests__/limiter.test.ts
git commit -m "feat: a Postgres-backed fixed-window limiter that fails open"
```

---

## Task 6: Route classes, and wiring the limiter in

**Files:**
- Create: `lib/ratelimit/classes.ts`
- Modify: `lib/api/with-route.ts`
- Modify: `app/api/books/route.ts`, `app/api/books/[id]/chapters/route.ts`, `app/api/books/[id]/finalize/route.ts`, `app/api/books/[id]/images/route.ts`, `app/api/logs/route.ts`, `app/api/account/export/route.ts`
- Test: `lib/ratelimit/__tests__/classes.test.ts`

**Interfaces:**
- Consumes: `consume` from `lib/ratelimit/index.ts`.
- Produces: `withRoute(name, handler, { limit: 'ingest' | 'logs' | 'export' })`.

**Keyed by IP, not by user.** `withRoute` deliberately does no authentication — `app/__tests__/auth-coverage.test.ts` greps each `route.ts` for a literal `requireUserId(` call, and moving auth into the wrapper would silently kill the only machine-enforced guard the app has. Resolving a session inside the limiter would also cost an extra lookup on every request. Keying on the IP costs nothing, and households behind one address share a limit set generously enough not to notice.

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from 'vitest'
import { CLASSES } from '../classes'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(__dirname, '../../..')

describe('what is limited', () => {
  it('never limits the generation loop', () => {
    // The runner reads ANY 429 as "park this run". A rate-limit 429
    // there would stop a twenty-minute generation and tell the reader
    // they had exhausted a quota they had not reached. This is the
    // exclusion a future change is most likely to undo by accident.
    for (const route of [
      'app/api/chunks/[id]/prepare/route.ts',
      'app/api/chunks/[id]/rendition/route.ts',
      'app/api/chunks/[id]/synthesize/route.ts',
    ]) {
      const src = fs.readFileSync(path.join(ROOT, route), 'utf8')
      expect(src, route).not.toMatch(/limit:\s*'/)
    }
  })

  it('gives every class a window and a limit', () => {
    for (const [name, c] of Object.entries(CLASSES)) {
      expect(c.limit, name).toBeGreaterThan(0)
      expect(c.windowSeconds, name).toBeGreaterThan(0)
    }
  })
})
```

- [ ] **Step 2: Run it and watch it fail**

```bash
npx vitest run lib/ratelimit/__tests__/classes.test.ts
```

Expected: FAIL — cannot resolve `../classes`.

- [ ] **Step 3: Define the classes**

```ts
/**
 * What each kind of route may be asked for, per IP.
 *
 * Sized to be invisible in honest use and boring for an abuser. The
 * generation loop is ABSENT on purpose — see the test, and §5 of the
 * design. `/api/auth/*` is absent too: Auth.js polls the session
 * endpoint on its own schedule, and limiting it breaks sign-in rather
 * than abuse.
 */
export const CLASSES = {
  /** Uploading books: the expensive writes. One call carries a whole book's chapters. */
  ingest: { limit: 60, windowSeconds: 60 },
  /** Client error reports. Spammable, and each one writes. */
  logs: { limit: 60, windowSeconds: 60 },
  /** Scans everything an account owns. */
  export: { limit: 5, windowSeconds: 300 },
} as const

export type LimitClass = keyof typeof CLASSES
```

- [ ] **Step 4: Teach withRoute to enforce them**

In `lib/api/with-route.ts`, add the import and an options parameter, leaving the existing behaviour untouched:

```ts
import { consume } from '@/lib/ratelimit'
import { CLASSES, type LimitClass } from '@/lib/ratelimit/classes'
import { createHash } from 'node:crypto'

/** The caller's address, hashed. Never store or log a raw IP. */
function callerKey(request: Request, cls: LimitClass): string {
  const fwd = request.headers.get('x-forwarded-for') ?? ''
  const ip = fwd.split(',')[0]?.trim() || 'unknown'
  return `${cls}:${createHash('sha256').update(ip).digest('hex').slice(0, 32)}`
}
```

Change the signature to `withRoute<C>(name: string, handler: RouteHandler<C>, options: { limit?: LimitClass } = {})` and insert this as the first thing inside `wrapped`, before the `try`:

```ts
    if (options.limit) {
      const cls = CLASSES[options.limit]
      const { allowed, retryAfterSeconds } = await consume(
        callerKey(request, options.limit),
        cls.limit,
        cls.windowSeconds,
      )
      if (!allowed) {
        log.log({ level: 'warn', event: 'http.rate_limited', route: name })
        return Response.json(
          { error: 'Too many requests', code: 'rate_limited' },
          { status: 429, headers: { 'Retry-After': String(retryAfterSeconds) } },
        )
      }
    }
```

- [ ] **Step 5: Apply the classes**

Add the third argument at each call site — and **only** these:

```ts
// app/api/books/route.ts
// The handler body is unchanged; only the third argument is new.
export const POST = withRoute('books.create', existingHandler, { limit: 'ingest' })
```

Same for `books.chapters` , `books.finalize`, `books.images` (all `'ingest'`), `logs.post` (`'logs'`), and `account.export` (`'export'`).

Do **not** touch any route under `app/api/chunks/` or `app/api/auth/`.

- [ ] **Step 6: Run the whole suite**

```bash
npx vitest run
```

Expected: PASS, including `auth-coverage` and the new classes test.

- [ ] **Step 7: Mutation-check the exclusion**

Add `{ limit: 'ingest' }` to `app/api/chunks/[id]/prepare/route.ts` and re-run `npx vitest run lib/ratelimit/__tests__/classes.test.ts`. Expected: the first test fails. Remove it.

- [ ] **Step 8: Commit**

```bash
git add lib/ratelimit app/api lib/api/with-route.ts
git commit -m "feat: rate limit ingestion, logs and export by hashed IP"
```

---

## Task 7: Health endpoint

**Files:**
- Create: `app/api/health/route.ts`
- Modify: `app/__tests__/auth-coverage.test.ts` (allowlist it)
- Test: `app/api/__tests__/health-route.test.ts`

**Interfaces:**
- Consumes: `db` from `lib/db`.
- Produces: `GET /api/health` answering `{ status: 'ok' | 'degraded' }`.

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from 'vitest'
import { GET } from '@/app/api/health/route'

describe('the health endpoint', () => {
  it('answers without a session, and says nothing diagnostic', async () => {
    // An uptime monitor cannot sign in. It also must not become a way
    // to fingerprint the stack, so the body carries a status and
    // nothing else.
    const res = await GET(new Request('http://localhost/api/health'))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.status).toBe('ok')
    expect(Object.keys(body).sort()).toEqual(['status'])
  })
})
```

- [ ] **Step 2: Run it and watch it fail**

```bash
npx vitest run app/api/__tests__/health-route.test.ts
```

Expected: FAIL — cannot resolve `@/app/api/health/route`.

- [ ] **Step 3: Implement**

```ts
import { sql } from 'drizzle-orm'
import { db } from '@/lib/db'

export const dynamic = 'force-dynamic'

/**
 * Liveness, for an uptime monitor that cannot sign in.
 *
 * Deliberately public and deliberately mute: a status and nothing
 * else. Version numbers, hostnames and error text here would make this
 * a free fingerprint of the stack.
 */
export async function GET(_request: Request): Promise<Response> {
  try {
    await db.execute(sql`select 1`)
    return Response.json({ status: 'ok' })
  } catch {
    return Response.json({ status: 'degraded' }, { status: 503 })
  }
}
```

- [ ] **Step 4: Allowlist it**

In `app/__tests__/auth-coverage.test.ts`, add to `ALLOWLIST`:

```ts
  // Public on purpose: an uptime monitor cannot sign in, and the
  // response carries a status and nothing else.
  'app/api/health/route.ts',
```

- [ ] **Step 5: Run the suite**

```bash
npx vitest run
```

Expected: PASS.

- [ ] **Step 6: Return to Task 2, Step 4**

Now that `/api/health` exists, run the `autocannon` concurrency measurements and add them to `docs/performance-2026-09-22.md`.

- [ ] **Step 7: Configure the monitor**

Create a free UptimeRobot monitor: HTTP(s), your production URL + `/api/health`, 5-minute interval, alert to the operator address. Record that it exists in `README.md` under §3.

- [ ] **Step 8: Commit**

```bash
git add app/api/health app/api/__tests__/health-route.test.ts app/__tests__/auth-coverage.test.ts docs/performance-2026-09-22.md README.md
git commit -m "feat: a public health endpoint for uptime monitoring"
```

---

## Task 8: Sentry, with book text scrubbed

**Files:**
- Create: `lib/observability/scrub.ts`, `instrumentation.ts`, `sentry.server.config.ts`, `sentry.edge.config.ts`, `instrumentation-client.ts`
- Modify: `.env.example`, `README.md`
- Test: `lib/observability/__tests__/scrub.test.ts`

**Interfaces:**
- Consumes: nothing from earlier tasks.
- Produces: `scrubEvent(event)` — the `beforeSend` shared by all three Sentry configs.

- [ ] **Step 1: Install**

```bash
npm install @sentry/nextjs
```

- [ ] **Step 2: Write the failing test**

```ts
import { describe, it, expect } from 'vitest'
import { scrubEvent } from '../scrub'

describe('what reaches Sentry', () => {
  it('never sends the book', () => {
    // POST /api/books/[id]/chapters carries entire chapters of a
    // user's book in its body, and the SDK attaches request data by
    // default. This protects a promise the privacy policy makes.
    const event = {
      request: {
        url: 'https://example.com/api/books/b1/chapters',
        data: { chapters: [{ text: 'It was a bright cold day in April' }] },
        headers: { cookie: 'session=abc', 'content-type': 'application/json' },
      },
      user: { id: 'u1', email: 'reader@example.com', ip_address: '1.2.3.4' },
    }

    const out = scrubEvent(structuredClone(event) as never) as typeof event

    expect(JSON.stringify(out)).not.toContain('bright cold day')
    expect(out.request.data).toBeUndefined()
    expect(out.request.headers.cookie).toBeUndefined()
    expect(out.user.email).toBeUndefined()
    expect(out.user.ip_address).toBeUndefined()
    expect(out.user.id).toBe('u1')
    expect(out.request.url).toBe('https://example.com/api/books/b1/chapters')
  })
})
```

- [ ] **Step 3: Run it and watch it fail**

```bash
npx vitest run lib/observability/__tests__/scrub.test.ts
```

Expected: FAIL — cannot resolve `../scrub`.

- [ ] **Step 4: Implement**

```ts
import type { ErrorEvent } from '@sentry/nextjs'

/**
 * Strips everything that could carry a reader's book or identity.
 *
 * Whole-body removal rather than field matching: `POST
 * /api/books/[id]/chapters` sends entire chapters, and a denylist of
 * field names is a promise you have to keep updating. The URL stays
 * because it names the route and carries only ids.
 *
 * The user keeps an opaque id and loses everything else, which is
 * enough to group errors by account without learning who it is.
 */
export function scrubEvent(event: ErrorEvent): ErrorEvent {
  if (event.request) {
    delete event.request.data
    delete event.request.cookies
    if (event.request.headers) {
      delete event.request.headers.cookie
      delete event.request.headers.authorization
    }
  }
  if (event.user) {
    delete event.user.email
    delete event.user.username
    delete event.user.ip_address
  }
  return event
}
```

- [ ] **Step 5: Run it and watch it pass**

```bash
npx vitest run lib/observability/__tests__/scrub.test.ts
```

Expected: PASS.

- [ ] **Step 6: Mutation-check**

Comment out `delete event.request.data` and re-run. Expected: FAIL on `bright cold day`. Restore it.

- [ ] **Step 7: Wire Sentry up, gated on the DSN**

`sentry.server.config.ts` (and an identical `sentry.edge.config.ts`):

```ts
import * as Sentry from '@sentry/nextjs'
import { scrubEvent } from '@/lib/observability/scrub'

// Unset DSN is a no-op, so a self-hosted deployment runs without the
// vendor - the same way the database, storage and TTS layers work.
Sentry.init({
  dsn: process.env.SENTRY_DSN,
  enabled: Boolean(process.env.SENTRY_DSN),
  // Errors only. Tracing is what turns a free tier into a bill.
  tracesSampleRate: 0,
  sendDefaultPii: false,
  beforeSend: scrubEvent,
})
```

`instrumentation-client.ts`:

```ts
import * as Sentry from '@sentry/nextjs'
import { scrubEvent } from '@/lib/observability/scrub'

Sentry.init({
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  enabled: Boolean(process.env.NEXT_PUBLIC_SENTRY_DSN),
  tracesSampleRate: 0,
  sendDefaultPii: false,
  beforeSend: scrubEvent,
})
```

`instrumentation.ts`:

```ts
import * as Sentry from '@sentry/nextjs'

export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') await import('./sentry.server.config')
  if (process.env.NEXT_RUNTIME === 'edge') await import('./sentry.edge.config')
}

export const onRequestError = Sentry.captureRequestError
```

- [ ] **Step 8: Document the variables**

Add to `.env.example`:

```bash
# Error reporting. Unset means no reporting and no vendor - the
# self-hosted path runs without it.
SENTRY_DSN=
NEXT_PUBLIC_SENTRY_DSN=
```

- [ ] **Step 9: Verify both ways**

```bash
npx vitest run && npm run build:verify
```

Expected: both pass with `SENTRY_DSN` unset — proving the no-op path works, which is the path the Pi uses.

- [ ] **Step 10: Commit**

```bash
git add lib/observability instrumentation*.ts sentry.*.config.ts .env.example package.json package-lock.json
git commit -m "feat: error reporting, gated on a DSN, with the book scrubbed out"
```

---

## Task 9: Continuous integration

**Files:**
- Create: `.github/workflows/ci.yml`
- Modify: `CLAUDE.md` (the line saying no CI exists)

**Interfaces:**
- Consumes: the Node 24 pin from Task 1.
- Produces: a required check on every pull request.

- [ ] **Step 1: Write the workflow**

```yaml
name: CI

on:
  pull_request:
  push:
    branches: [main]

jobs:
  verify:
    runs-on: ubuntu-latest

    # The suite talks to a real database; there are no database mocks.
    services:
      postgres:
        image: postgres:17-alpine
        env:
          POSTGRES_USER: postgres
          POSTGRES_PASSWORD: postgres
          POSTGRES_DB: audiobook_test
        ports: ['5432:5432']
        options: >-
          --health-cmd "pg_isready -U postgres"
          --health-interval 5s --health-timeout 5s --health-retries 10

    env:
      DATABASE_URL: postgres://postgres:postgres@localhost:5432/audiobook_test
      DATABASE_URL_TEST: postgres://postgres:postgres@localhost:5432/audiobook_test
      AUTH_SECRET: ci-not-a-real-secret
      ENCRYPTION_KEY: 0000000000000000000000000000000000000000000000000000000000000000
      AUDIO_STORAGE: browser
      NEXT_PUBLIC_AUDIO_STORAGE: browser
      TTS_PROVIDER: mock

    steps:
      - uses: actions/checkout@v4

      # Matches the pin in .nvmrc and what Vercel builds on. Local
      # development is on 26, which Vercel does not run.
      - uses: actions/setup-node@v4
        with:
          node-version-file: '.nvmrc'
          cache: npm

      - run: npm ci
      - run: npm run db:migrate
      - run: npm run typecheck
      - run: npx vitest run
      # build:verify, never bare build: it writes to .next-verify and
      # cannot collide with anything else.
      - run: npm run build:verify
```

- [ ] **Step 2: Push the branch and watch it run**

```bash
git add .github/workflows/ci.yml
git commit -m "ci: typecheck, test and build on every pull request"
git push -u origin <branch>
/opt/homebrew/bin/gh pr create --base main --title "ci: verify on every pull request" \
  --body "Runs typecheck, vitest and build:verify against a Postgres service container on the Node version in .nvmrc. Closes the gap recorded in CLAUDE.md, where the local run was the only gate."
/opt/homebrew/bin/gh pr checks
```

Expected: the `verify` job passes. If `npm run db:migrate` fails, the migration step needs `DATABASE_URL` pointing at the service container — check the `env` block above is at job level, not step level.

- [ ] **Step 3: Correct CLAUDE.md**

Replace the sentence *"There are no CI checks configured on this repository, so `gh pr checks` reports none and the local typecheck/test/build run is the only gate there is"* with:

```markdown
CI runs `typecheck`, `vitest` and `build:verify` on every pull request
against a Postgres service container, on the Node version in `.nvmrc`.
`gh pr checks <n>` reports it. The local run is still expected before
pushing — CI is the backstop, not the first line.
```

- [ ] **Step 4: Commit**

```bash
git add CLAUDE.md
git commit -m "docs: CI exists now"
```

---

## Task 10: Container delivery

**Files:**
- Create: `Dockerfile`, `.dockerignore`
- Modify: `next.config.ts`, `docker-compose.yml`, `README.md`

**Interfaces:**
- Consumes: the Node 24 pin from Task 1.
- Produces: `docker compose up app` serving the application on the Pi.

- [ ] **Step 1: Turn on standalone output**

In `next.config.ts`, add to the config object, keeping the existing `distDir` line and its comment:

```ts
  // Emits .next/standalone with a minimal server and only the
  // dependencies actually reached, which is what the container copies.
  output: 'standalone',
```

- [ ] **Step 2: Write .dockerignore**

```
node_modules
.next
.next-verify
.git
docs
*.md
.env*
public/vendor
```

`public/vendor` is excluded deliberately: the build regenerates it from `node_modules`, and copying a 34 MB stale tree into the image would both bloat it and risk shipping a mismatched runtime.

- [ ] **Step 3: Write the Dockerfile**

```dockerfile
# syntax=docker/dockerfile:1

# Node 24 to match .nvmrc and the production runtime on Vercel.
FROM node:24-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM node:24-alpine AS build
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# prebuild vendors the kokoro runtime out of node_modules into public/.
RUN npm run build

FROM node:24-alpine AS run
WORKDIR /app
ENV NODE_ENV=production
RUN addgroup -S app && adduser -S app -G app
COPY --from=build --chown=app:app /app/.next/standalone ./
COPY --from=build --chown=app:app /app/.next/static ./.next/static
COPY --from=build --chown=app:app /app/public ./public
USER app
EXPOSE 3000
CMD ["node", "server.js"]
```

- [ ] **Step 4: Add the app service**

In `docker-compose.yml`, alongside `postgres`:

```yaml
  app:
    build: .
    container_name: audiobook-app
    restart: unless-stopped
    depends_on:
      postgres:
        condition: service_healthy
    env_file: .env
    environment:
      DATABASE_URL: postgres://${POSTGRES_USER:-postgres}:${POSTGRES_PASSWORD:-postgres}@postgres:5432/${POSTGRES_DB:-audiobook}
    ports:
      - "${APP_PORT:-3000}:3000"
```

- [ ] **Step 5: Build and run it**

```bash
~/.docker/bin/docker compose build app
~/.docker/bin/docker compose up -d app
curl -s -o /dev/null -w "%{http_code}\n" http://localhost:3000/api/health
```

Expected: `200`. If the build fails on `sharp` or another native module, the Alpine base is the cause — switch the three `node:24-alpine` lines to `node:24-slim`.

- [ ] **Step 6: Document it**

In `README.md` §8, replace the Pi instructions with the compose form:

```bash
docker compose up -d postgres
DATABASE_URL='postgres://...' npm run db:migrate
docker compose up -d --build app
```

- [ ] **Step 7: Commit**

```bash
git add Dockerfile .dockerignore next.config.ts docker-compose.yml README.md
git commit -m "feat: a container image, so the Pi path is one command"
```

---

## Task 11: Icon and link preview

**Files:**
- Create: `app/icon.svg`, `app/opengraph-image.tsx`
- Modify: `app/layout.tsx` (metadata)

**Interfaces:**
- Consumes: nothing.
- Produces: a favicon and an OG image for every page.

- [ ] **Step 1: Draw the icon**

`app/icon.svg` — the product's own series band and reading accent, no text:

```svg
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
  <rect width="32" height="32" rx="2" fill="#f4f1ea"/>
  <rect x="4" y="5" width="24" height="5" fill="#1b4b8f"/>
  <rect x="4" y="13" width="17" height="2" fill="#15130f"/>
  <rect x="4" y="18" width="21" height="2" fill="#15130f"/>
  <rect x="4" y="23" width="12" height="2" fill="#15130f"/>
</svg>
```

- [ ] **Step 2: Write the OG image**

```tsx
import { ImageResponse } from 'next/og'

export const size = { width: 1200, height: 630 }
export const contentType = 'image/png'

export default function OpengraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%', height: '100%', display: 'flex', flexDirection: 'column',
          justifyContent: 'center', padding: 80, background: '#f4f1ea', color: '#15130f',
        }}
      >
        <div style={{ height: 14, width: 260, background: '#1b4b8f', marginBottom: 48 }} />
        <div style={{ fontSize: 68, fontWeight: 700, letterSpacing: -2 }}>
          Read along while it reads to you
        </div>
        <div style={{ fontSize: 30, marginTop: 24, color: '#4b463d' }}>
          Turn an EPUB you own into an audiobook, on your own device
        </div>
      </div>
    ),
    size,
  )
}
```

- [ ] **Step 3: Give the metadata a base URL**

In `app/layout.tsx`, extend the existing `metadata` export:

```ts
export const metadata: Metadata = {
  metadataBase: new URL(process.env.AUTH_URL ?? 'http://localhost:3000'),
  title: 'Audiobook',
  description: 'Turn EPUBs you own into audiobooks you can read along with.',
}
```

Without `metadataBase`, Next emits a relative OG URL and every social preview silently fails.

- [ ] **Step 4: Verify**

```bash
npm run build:verify
```

Then, with a dev server running, confirm `/icon.svg` and `/opengraph-image` both return 200.

- [ ] **Step 5: Commit**

```bash
git add app/icon.svg app/opengraph-image.tsx app/layout.tsx
git commit -m "feat: an icon and a link preview"
```

---

## Task 12: robots and sitemap

**Files:**
- Create: `app/robots.ts`, `app/sitemap.ts`
- Modify: `app/__tests__/auth-coverage.test.ts` if it inspects these (it matches `route.ts` and `page.tsx` only, so no change is expected)
- Test: `app/__tests__/sitemap.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `/robots.txt` and `/sitemap.xml`.

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from 'vitest'
import sitemap from '@/app/sitemap'

describe('the sitemap', () => {
  it('lists only pages a stranger can open', () => {
    // Listing /library or a book URL invites crawlers into a redirect
    // to sign-in, which is a crawl budget spent on 302s and a set of
    // indexed pages nobody can read.
    const urls = sitemap().map((e) => new URL(e.url).pathname)
    expect(urls.sort()).toEqual(['/', '/dmca', '/privacy', '/terms', '/try'])
  })
})
```

- [ ] **Step 2: Run it and watch it fail**

```bash
npx vitest run app/__tests__/sitemap.test.ts
```

Expected: FAIL — cannot resolve `@/app/sitemap`.

- [ ] **Step 3: Implement the sitemap**

```ts
import type { MetadataRoute } from 'next'

const BASE = process.env.AUTH_URL ?? 'http://localhost:3000'

/**
 * Only what a signed-out stranger can actually open.
 *
 * Everything else redirects to sign-in, and a sitemap full of
 * redirects spends crawl budget to index pages nobody can read.
 */
export default function sitemap(): MetadataRoute.Sitemap {
  const updated = new Date()
  return ['/', '/try', '/terms', '/privacy', '/dmca'].map((path) => ({
    url: new URL(path, BASE).toString(),
    lastModified: updated,
  }))
}
```

- [ ] **Step 4: Implement robots**

```ts
import type { MetadataRoute } from 'next'

const BASE = process.env.AUTH_URL ?? 'http://localhost:3000'

/**
 * The reader's own books are behind sign-in and a crawler cannot reach
 * them, but saying so explicitly keeps well-behaved bots off paths
 * that only ever answer a redirect.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: '*',
      allow: '/',
      disallow: ['/api/', '/library', '/books/', '/settings', '/logs'],
    },
    sitemap: new URL('/sitemap.xml', BASE).toString(),
  }
}
```

- [ ] **Step 5: Run it and watch it pass**

```bash
npx vitest run app/__tests__/sitemap.test.ts
```

Expected: PASS.

- [ ] **Step 6: Mutation-check**

Add `'/library'` to the sitemap array and re-run. Expected: FAIL. Remove it.

- [ ] **Step 7: Commit**

```bash
git add app/robots.ts app/sitemap.ts app/__tests__/sitemap.test.ts
git commit -m "feat: robots and a sitemap of the public pages only"
```

---

## Task 13: The Hugging Face disclosure

**Files:**
- Modify: `app/privacy/page.tsx`
- Modify: `app/__tests__/legal-pages.test.tsx`

**Interfaces:**
- Consumes: nothing.
- Produces: an accurate privacy policy.

- [ ] **Step 1: Write the failing test**

Add to the existing `describe` in `app/__tests__/legal-pages.test.tsx`:

```tsx
  it('discloses the model download', () => {
    // The client fetches the voice model from Hugging Face's CDN,
    // which tells them a device is downloading it. The policy's whole
    // value is that it describes what the code does.
    const privacy = fs.readFileSync(path.join(ROOT, 'app/privacy/page.tsx'), 'utf8')
    expect(privacy).toMatch(/Hugging Face/)
  })
```

- [ ] **Step 2: Run it and watch it fail**

```bash
npx vitest run app/__tests__/legal-pages.test.tsx
```

Expected: FAIL on the new test.

- [ ] **Step 3: Add the paragraph**

In `app/privacy/page.tsx`, inside the "Who else can see it" section, after the Google paragraph:

```tsx
      <p>
        <strong>Hugging Face</strong> hosts the speech model your browser downloads the first
        time you generate narration. Your browser fetches it from them directly, which tells
        them that a device is downloading the model. No part of your book is involved in that
        request, and the narration itself is produced on your machine.
      </p>
```

- [ ] **Step 4: Run it and watch it pass**

```bash
npx vitest run app/__tests__/legal-pages.test.tsx
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add app/privacy/page.tsx app/__tests__/legal-pages.test.tsx
git commit -m "docs: disclose the Hugging Face model download"
```

---

## Task 14: The connection pooler — before the first Vercel deploy

**Files:**
- Modify: `lib/db/index.ts`
- Modify: `README.md`, `.env.example`

**Interfaces:**
- Consumes: nothing.
- Produces: a `db` client that survives serverless concurrency.

**This task must land before the first production deploy.** It is not
an optimisation. `lib/db/index.ts` opens `postgres(url, { max: 5 })`,
and every serverless invocation is its own instance with its own pool,
so a handful of concurrent readers exhausts the database's connection
limit. Supabase's answer is the transaction pooler on port 6543 — and
pgBouncer in transaction mode cannot carry prepared statements, which
postgres.js uses by default.

Without both halves you get intermittent, load-dependent
`prepared statement "s1" already exists` — a failure that never appears
in development and appears immediately under real traffic.

- [ ] **Step 1: Make the client pooler-safe**

In `lib/db/index.ts`, replace the client construction:

```ts
// Vercel runs each invocation as its own instance with its own pool,
// so the connection URL must point at a transaction pooler (Supabase:
// port 6543) rather than the database directly. pgBouncer in
// transaction mode cannot carry prepared statements, which postgres.js
// uses by default - hence `prepare: false`. Both halves are required;
// either alone fails under concurrency, not in development.
const pooled = /:6543\//.test(url) || process.env.DATABASE_POOLED === 'true'
const client = postgres(url, {
  max: pooled ? 1 : 5,
  prepare: !pooled,
})
```

`max: 1` when pooled is deliberate: the pooler is doing the pooling, and
a per-instance pool on top of it multiplies connections for no gain.

- [ ] **Step 2: Verify nothing broke locally**

```bash
npx vitest run
```

Expected: PASS. The local URL is not port 6543 and `DATABASE_POOLED` is
unset, so the direct path is unchanged — which is the point: the Pi
keeps its real pool.

- [ ] **Step 3: Document it**

Add to `.env.example`:

```bash
# Set true when DATABASE_URL points at a transaction pooler that is not
# on port 6543. Disables prepared statements, which pgBouncer in
# transaction mode cannot carry.
DATABASE_POOLED=
```

In `README.md` §5, note that the Vercel `DATABASE_URL` must be the
pooler URL, and that the direct URL is only for running migrations.

- [ ] **Step 4: Commit**

```bash
git add lib/db/index.ts .env.example README.md
git commit -m "fix: make the database client safe behind a transaction pooler"
```

---

## Closing the programme

- [ ] Run the full gate one last time on `main` after every task is merged:

```bash
npm run typecheck && npx vitest run && npm run build:verify && npm run launch:check
```

- [ ] Work through `docs/pre-launch-checklist.md`, which the artifact tracks.
- [ ] Whatever `docs/performance-2026-09-22.md` recommends becomes its own plan, costed separately.
