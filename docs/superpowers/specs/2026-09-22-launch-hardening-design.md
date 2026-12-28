# Launch hardening — design

**Status:** approved 22 September 2026
**Scope:** everything standing between the current `main` and a service
strangers can use. Legal work (the `lib/legal.ts` facts, DMCA agent
registration) is explicitly **out of scope** — it is not engineering.

---

## 1. Purpose and constraints

The application works. What is missing is everything around it: nothing
stops a stranger hammering it, nothing tells the operator when it
breaks, nothing stops a red commit reaching `main`, and it has never
been built on the Node version it will run on.

**Deployment shape, decided:**

- **Production: Vercel + Supabase Postgres.**
- **Second target: a Raspberry Pi**, for testing and for access by
  close friends. Genuinely supported, not gold-plated.

Every design below must work on both. That single constraint decides
most of the choices: state that must be shared goes in Postgres, which
exists on both targets, rather than in a serverless key-value store
that exists on one.

**Success criteria.** The service survives strangers; the operator
learns of failures without a user reporting them; `main` cannot go red
unnoticed; and the thing deploys the same way twice.

---

## 2. Decomposition

Five sub-projects, ordered. They share one spec because each is small;
the decomposition exists to keep the seams clean, not to generate five
documents.

| | Sub-project | Question it answers |
|---|---|---|
| **0** | Groundwork | Are we measuring the real stack? |
| **A** | Performance analysis | Where does the time actually go? |
| **B** | Abuse & availability | Does it survive strangers? |
| **C** | Observability | Do we find out when it breaks? |
| **D** | Delivery | Does it build and deploy repeatably? |
| **E** | Presence & disclosure | Does it look and read like a real service? |

**Programme shape: measure first.** Sub-project A precedes the
hardening because its findings can move work into the plan (reader
virtualisation) or out of it (if the backend is already fast at 50
concurrent users), and because **rate-limit thresholds cannot be
invented** — the generation loop legitimately fires one request per
chunk, and a cap below its natural rate breaks normal use.

Sub-project 0 precedes A: measuring a stack that starts an unused
container, on an unpinned Node, measures the wrong thing.

---

## 3. Sub-project 0 — groundwork (1 h)

- Delete the `redis` service from `docker-compose.yml`. Nothing in
  `lib/`, `app/`, `components/` or `hooks/` imports Redis or BullMQ; it
  is left over from a queue design the client-driven runner replaced.
- Pin Node to **24.x** in `engines` and `.nvmrc`.

**The Node pin is not a formality.** Local development runs Node
26.8.2. Vercel supports 24.x (default), 22.x and 20.x for builds and
functions; 26 is available only for Sandboxes. The application has
therefore never been built or tested on the version it will run on in
production. Pin to 24.x, run the suite, and fix what surfaces. Budget
an hour; accept that it may cost nothing.

---

## 4. Sub-project A — performance analysis (4 h)

Output is **evidence, not fixes**: `docs/performance-2026-09-22.md`,
with numbers, the three or four things worth fixing, and an estimate
against each. No optimisation happens in this sub-project.

### Frontend, in Chrome against a real book

- Cold load and interaction on `/books/[id]`. The reader renders
  **every chunk of the book at once** — 4,533 spans on the measured
  book, with no virtualisation. Long tasks, layout thrash, time to
  first painted text.
- Cost during playback. The highlight re-renders on every `timeupdate`;
  measure re-render count and scripting time per second of audio.
- `useChunkBars`: one measured pass over every bar on mount and on
  every resize. At 4,533 chunks this is the first suspect.
- Memory across a long session — tab and GPU process. Known history:
  3.1 GB → 8.0 GB before worker recycling.
- Mobile viewport with CPU throttling.

### Backend, against local Postgres with production-shaped data

- `pg_stat_statements` for the real query mix — what dominates total
  time, not what is slow once.
- N+1 patterns on `/books/[id]`, which loads chapters, chunks, blocks,
  marks and the manifest.
- Index coverage against the actual `WHERE` and `ORDER BY` clauses,
  especially the `userId` scoping every query carries.
- Concurrency with `autocannon` at 10/25/50 against read paths,
  watching the `max: 5` pool per instance and the Supabase pooler.

### Known before measuring

`lib/db/index.ts` opens `postgres(url, { max: 5 })`. Every serverless
invocation is its own instance, so Vercel **must** connect through the
transaction pooler — Supabase port 6543 with `prepare: false`, because
pgBouncer in transaction mode cannot carry prepared statements.
Without it: intermittent `prepared statement "s1" already exists`.
This is a required production change, not a finding.

---

## 5. Sub-project B — abuse & availability (6 h)

### Rate limiting

**Fixed-window counters in Postgres.** One table keyed by
`(key, bucket)` where `bucket = floor(epoch / window)`. A single
`INSERT … ON CONFLICT DO UPDATE SET count = count + 1 RETURNING count`
is atomic, needs no lock, and behaves identically on Supabase and the
Pi.

Rejected: a sliding-window log (a row per request, for accuracy that
abuse control does not need) and a token bucket (smoother, more logic,
no benefit here). The burst a fixed window permits at its edge is
acceptable.

Cleanup is **opportunistic** — expired buckets are deleted on a small
fraction of requests — so there is no scheduled job to own on either
target.

Enforcement lives in the existing `withRoute` wrapper, declared per
route class, so a new route cannot quietly ship unlimited.

**Keys.** `user:<id>` when signed in, otherwise `ip:<hash>`. The IP is
**hashed, never stored raw**, which keeps the privacy policy honest.
On Vercel `x-forwarded-for` is set by the platform and trustworthy;
behind a self-managed proxy it is only as trustworthy as that proxy,
and the README must say so.

**Failure mode: fail open.** If the limiter's own query fails, the
request proceeds. A limiter that takes the site down when the database
hiccups amplifies an outage instead of containing abuse.

### What is NOT limited, and why — the decision this design turns on

**The generation loop is excluded from the rate limiter.** It touches
exactly two endpoints — `POST /api/chunks/[id]/prepare` and
`/api/chunks/[id]/rendition` — and neither is limited.

The reason is a collision that would otherwise produce a lie. The
server already answers **429** for quota exhaustion, and the browser
runner reads any 429 as *park this run*:

```ts
if (prepareResponse.status === 429) {
  onEvent({ type: 'quota' })   // stops the whole book
  return
}
```

A rate-limit 429 means the opposite — *retry shortly*. Indistinguishable,
a one-second speed bump would stop a twenty-minute generation and tell
the reader they had exhausted a monthly allowance they had not touched.
That is the worst possible moment to be wrong: the longest, most
fragile interaction in the product, which the reader is watching.

Excluding those two endpoints means **the only 429 a user can ever
receive keeps the single meaning it has always had.** One code, one
meaning, one behaviour.

Nothing is left unprotected by the exclusion. `assertCanGenerate`
already caps renditions at `LIMIT_RENDITIONS_PER_MONTH` (2,600) per
account, so total generation volume is bounded however fast a client
goes; and the burst rate is naturally throttled because the browser
performs seconds of GPU work between calls. A limiter there would buy
protection against a burst that cannot happen, at the cost of editing
the most defect-prone code in the repository.

**Deferred, with its trigger.** If generation ever becomes expensive
server-side — cloud synthesis being the obvious case — it will need a
cap, and then the right answer is a machine-readable `code` in the body
(`quota_exhausted` versus `rate_limited`) with the runner branching on
it. That is a deliberate change with its own tests, not a rider on this
one.

### Thresholds

Derived from sub-project A, not invented here. The binding constraint
is that generation fires one request per chunk and must not be capped
below its natural rate.

### Health

`GET /api/health`, public, unauthenticated: a `select 1` behind a short
timeout, returning status and nothing diagnostic. **UptimeRobot free
tier** polls it every five minutes.

---

## 6. Sub-project C — observability (2 h)

`@sentry/nextjs`, **gated on `SENTRY_DSN`**. Unset means no-op, so the
Pi and any self-host run without the vendor — the same adapter
philosophy the database, storage and TTS layers already follow.

**Scrubbing is the substance.** `POST /api/books/[id]/chapters` carries
entire chapters of book text in its body, and Sentry attaches request
data by default. Therefore:

- `beforeSend` drops request bodies wholesale.
- The existing rules in `lib/log/redact.ts` are reused rather than
  reinvented.
- `userId` is sent; email never is.
- Errors only, traces off — which is what keeps 5,000 events a month
  sufficient.

The in-memory ring stays for the Pi, where it works. `/logs` is already
operator-gated behind `ADMIN_EMAILS`.

---

## 7. Sub-project D — delivery (4 h)

**CI.** GitHub Actions on pull request and on `main`: `typecheck`,
`vitest`, `build:verify`. The suite needs a real database, so the
workflow runs a `postgres:17-alpine` service container and applies
migrations before the tests. It runs on **Node 24.x**, matching
production.

This closes the gap recorded in CLAUDE.md: *"There are no CI checks
configured on this repository… the local run is the only gate there
is."*

**Dockerfile.** Multi-stage, `output: 'standalone'` added to
`next.config.ts`, arm64 for the Pi, running the kokoro vendor step at
build. `docker-compose.yml` gains an `app` service.

---

## 8. Sub-project E — presence & disclosure (2 h)

- `app/icon.svg`, `app/opengraph-image.tsx`.
- `app/robots.ts`.
- `app/sitemap.ts` listing **only** public routes: `/`, `/try`,
  `/terms`, `/privacy`, `/dmca`. Listing `/library` would invite
  crawlers into a redirect loop.
- The privacy policy gains a sentence naming **Hugging Face**: the
  client fetches the voice model from their CDN, which discloses to
  them that a device is downloading it. The policy's value is its
  accuracy, and this is currently missing from it.

---

## 9. Testing

Per CLAUDE.md: few tests, each mutation-checked.

- **Rate limiting** — the window arithmetic as a pure function; one
  test through `withRoute` proving a limited route answers 429 once the
  window is full. And the test most worth keeping: **the two generation
  endpoints are not limited.** That exclusion is the design decision a
  future change is most likely to undo by accident, and undoing it
  silently parks readers' books.
- **Health** — one test that it answers without a session.
- **Sentry scrubbing** — one test that `beforeSend` strips a request
  body containing book text. This protects a privacy promise, so it
  earns its place.
- **Sitemap** — one test that it contains no authenticated route.
- **CI** — proves itself by running.

Performance work (A) produces a document, not tests.

---

## 10. Estimates

| | Work | Estimate |
|---|---|---|
| 0 | Redis removal, Node pin to 24.x | 1 h |
| A | Performance analysis | 4 h |
| B | Rate limiting, health, uptime | 4 h |
| C | Sentry with body scrubbing | 2 h |
| D | CI with Postgres service, Dockerfile, compose | 4 h |
| E | robots, sitemap, OG, icon, HF disclosure | 2 h |
| | **Total** | **≈ 17 h, two and a half days** |

Whatever sub-project A finds arrives on top, as its own costed list.

---

## 11. Explicitly not in scope

- Legal facts and DMCA agent registration — not engineering.
- Payments. Launch free; add billing when there are users to bill.
- Analytics. Nothing is wired, by design.
- Moving images out of Postgres. Measured at ~2.1 MB for an
  image-heavy book; it is the right first move when the database
  grows, and it is not yet.
- A persistent log sink. Sentry covers the failure case; the ring
  covers the Pi.
- Rate limiting the generation endpoints, and the `code` field that
  would require. See §5 — excluded deliberately, with the trigger that
  would bring it back.
