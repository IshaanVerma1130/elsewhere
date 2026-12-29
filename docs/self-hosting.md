# Self-hosting

How to run your own Elsewhere: what runs where, what stores what, which
accounts to set up, and the production runbook. To run it on a laptop, the
[quick start](../README.md#quick-start) is enough.

`books.example.com` stands for your domain throughout. If you host a
modified version for other people, the [licence](../LICENSE) (AGPL-3.0)
requires you to offer them your source.

---

## 1. What the thing actually is

A Next.js 15 App Router application with three unusual properties, and
every deployment decision follows from them:

1. **Synthesis happens on the client.** The server never generates
   audio. It stores text, hands out work, and records what exists.
2. **Audio lives where the reader chooses**: in their browser
   (IndexedDB) by default, so it costs you nothing, or on the server when
   they move a book to the cloud: under `LOCAL_STORAGE_DIR`, or in a
   Cloudflare R2 bucket when the `R2_*` variables are set. Cloud audio is
   capped per account: `LIMIT_CLOUD_AUDIO_BYTES` on Free,
   `LIMIT_MEMBER_CLOUD_AUDIO_BYTES` for a Member.
3. **The voice models are fetched from Hugging Face by the client.**
   Each Piper voice (`rhasspy/piper-voices`, 21-128 MB, usually about 63 MB)
   is downloaded the first time a reader uses it and cached whole in the
   browser's Cache API. The ten Supertonic voices share one 400 MB model
   (`supertone-oss-archive/supertonic-3`, a pinned revision) fetched and
   cached the same way, and run on WebGPU. It is not served from your origin and is not your bandwidth.
   Kokoro is still in the code but hidden: it is parked as future
   server-side voices ([text-to-speech](text-to-speech.md)).

The practical consequence: this is a **small database application**
with a heavy client, not a media service. It is cheap to host and it
does not scale with usage the way an audiobook service normally would.

---

## 2. Where everything is stored

| What | Where | Notes |
|---|---|---|
| Accounts, sessions | Postgres (`user`, `session`, `account`) | Auth.js Drizzle adapter |
| **Book text** | Postgres (`chunks.raw_text`, `chapters`) | The full text of every EPUB is uploaded and stored. Say so in your privacy policy — it does. |
| Chapter structure, blocks | Postgres (`chapters.blocks` JSON) | Recovered from the EPUB at ingest, with the book's formatting: marks, tables, MathML, notes, links ([chunking](chunking.md)) |
| Sentence offsets | Postgres (`chunks.sentence_offsets`) | Drives the read-along highlight |
| **Cover and inline images** | Files under `images/` in the file store (`LOCAL_STORAGE_DIR`, or the R2 bucket when `R2_*` is set); Postgres holds only `book_images.storage_key` | Irreplaceable (the EPUB is not kept), so they are backed up — §8 |
| Reading position | Postgres (`playback_positions`) | Per user, per book |
| Highlights and notes | Postgres (`highlights`) | `(chunkId, start, end, colour, style, note)` |
| Bookmarks | Postgres (`bookmarks`) | A passage and a character offset into it |
| Want to read | Postgres (`want_to_read`) | Store books saved for later; a Store add sets `books.gutenberg_id` |
| Reading settings, tour state | Postgres (`user_settings`) | Margins, justify, bold, the default reading view, and whether each first-run tour was seen. The theme and the Scroll/Pages choice are in `localStorage` |
| Membership | Postgres (`subscriptions`, `paddle_events`) | One row per subscriber, written only from verified Paddle webhooks (`paddle_events` dedupes them). It also carries the lapse state: which warnings were mailed and what a cleanup removed |
| Narration used this month | Postgres (`narration_usage`) | A ledger, so deleting a book does not refund hours |
| Rendition *records* | Postgres (`audio_renditions`) | Duration, voice, status — **not** the audio |
| **The audio itself** | The reader's browser (IndexedDB) by default; `renditions/` in the file store for a book moved to the cloud | Browser copy is never uploaded and clearing site data deletes it; export or an audio backup is the escape hatch. Cloud copy is capped per account and regenerable |
| The voice models | Hugging Face CDN → browser Cache API | 21-128 MB per Piper voice (usually about 63 MB), fetched once per device per voice; one 400 MB model for all ten Supertonic voices |
| ONNX runtime + kokoro-js | `public/vendor/kokoro`, ~34 MB | Built at `predev`/`pretest`/`prebuild` by `scripts/vendor-kokoro.mjs` from `vendor/kokoro-js` (bundle) and `node_modules/onnxruntime-web` (runtime); gitignored. Piper and Supertonic use the same `.wasm` and runtime from here |
| Supertonic worker | `public/vendor/supertonic`, ~7 KB | Bundled by `scripts/vendor-supertonic.mjs` from `lib/adapters/tts/supertonic-worker-entry.ts`; it imports the ONNX runtime from `public/vendor/kokoro` by URL, so the runtime is not bundled twice; gitignored |
| Piper worker | `public/vendor/piper`, ~1.4 MB | Bundled by `scripts/vendor-piper.mjs` from `lib/adapters/tts/piper-worker-entry.ts`, with the eSpeak NG phonemizer inlined; gitignored |
| foliate-js (book parsing) | `public/vendor/foliate`, ~13 MB | Copied by `scripts/vendor-foliate.mjs` from `vendor/foliate-js/` (upstream snapshot, kept unmodified); gitignored. Used only during upload; the reader never loads it |
| The `/try` sample | `public/sample/` in the repo | 14 MP3s, ~4.7 MB, committed |
| Logs | An in-memory ring, 500 events | Process-global, lost on restart. Operator-only via `ADMIN_EMAILS` |
| Sessions cookie | The browser | No server-side session store beyond Postgres |

**There is no cache layer, and none is needed.** No Redis, no
Memcached, no CDN cache to manage. `docker-compose.yml` starts Postgres,
Gutendex (§3) and the app (three times on the VPS: `app`, `app2` and `app3`, §8), and
nothing else.

---

## 3. Accounts and platforms you must configure

### Google OAuth — required, the only way in

1. Google Cloud Console → **APIs & Services → Credentials → OAuth client
   ID**, type *Web application*.
2. **Authorised redirect URI**: `https://books.example.com/api/auth/callback/google`.
   Add `http://localhost:3000/api/auth/callback/google` for local work.
3. **OAuth consent screen**: publish it (not "Testing", which caps you at
   100 users and expires refresh tokens weekly). Set the app name, the
   support email, the **privacy policy URL** (`/privacy`) and the
   **terms URL** (`/terms`) — Google's API Services User Data Policy
   requires the privacy policy to be reachable without signing in, which
   is why those pages are public.
4. Copy the client id and secret into `AUTH_GOOGLE_ID` / `AUTH_GOOGLE_SECRET`.

Only the `email`, `profile` and `openid` scopes are used, so no
verification review is needed.

### The server — required

A small VPS (4 vCPU, 8 GB RAM and 100 GB of disk is comfortable) runs
everything: Postgres 17 and the app, from this repo's `docker-compose.yml`.
See §5 for why, §8 for the runbook.

### A domain and Cloudflare — required

Any registrar for the domain; point its nameservers at **Cloudflare
(free plan)**, which gives DNS, the proxy, TLS at the edge and caching of
static assets. The origin certificate Caddy uses comes from Cloudflare
too (§8).

### Somewhere off the box for backups — required

Nightly database dumps and the book images must leave the VPS, or a dead
disk takes every reader's library with it. Cloudflare R2 (10 GB free, card
on file) or Backblaze B2 both work with `rclone`; setup is §8 step 5.

### Turnstile keys — required before public launch

Cloudflare's free bot check on the sign-in page. Same Cloudflare account as
the DNS, no card needed.

1. dash.cloudflare.com → **Turnstile** in the left menu → **Add widget**.
2. Name it, add your production hostname (`books.example.com`), widget mode
   **Managed**, then **Create**.
3. Copy the **Site Key** into `TURNSTILE_SITE_KEY` and the **Secret Key**
   into `TURNSTILE_SECRET_KEY`. Set both: the secret alone makes the server
   demand a token the page cannot produce.

For local work leave both unset, or use Cloudflare's published test pair
(site `1x00000000000000000000AA`, secret `1x0000000000000000000000000000000AA`).

### Sentry — recommended before public launch

1. sentry.io → sign up (the free Developer plan is 5,000 errors a month).
2. **Create Project** → platform **Next.js** → name it → **Create**.
3. The DSN is shown on the next screen; later it is under **Settings →
   Projects → *your project* → Client Keys (DSN)**. It looks like
   `https://<key>@o<org>.ingest.sentry.io/<project>`.
4. Put the same value in `SENTRY_DSN` (server and edge) and
   `NEXT_PUBLIC_SENTRY_DSN` (browser; inlined at build time, so a change
   needs a deploy, not a restart).
5. Add an alert for new issues to your email. Only errors are sent
   (`tracesSampleRate: 0`, no PII); source maps are not uploaded.

### Resend — the feedback form and the lapse mails

resend.com → **Domains → Add Domain** (`books.example.com`) and add the
DNS records it shows in Cloudflare → **API Keys → Create API Key** (sending
access) → `RESEND_API_KEY`. `FEEDBACK_FROM` must be an address on that
verified domain, and is the sender of the lapse and renewal mails too.
Without a key the form answers 503 and the lapse job cannot mail. Incoming mail to
`contact@` can be forwarded for free with Cloudflare **Email Routing**.

### Paddle — billing

Paddle Billing is the merchant of record: it sells the Member plan, adds
tax and VAT, and runs the customer portal. The app builds no card form.
Billing is **on only when all six values are set** (it is on in
production); with any missing, the pricing page shows "Coming soon" and
nothing opens a checkout.

1. A Paddle account for the live environment (and a sandbox one for
   rehearsal; they share nothing). Create one product with two prices, $6
   a month and $60 a year, in USD, with tax mode "based on customer
   location" (US sales tax is added at checkout, EU VAT is included in the
   price, as the Terms say).
2. **Developer tools → Notifications**: a destination at
   `https://books.example.com/api/webhooks/paddle` subscribed to
   `subscription.*` and `adjustment.*`. Its signing secret is
   `PADDLE_WEBHOOK_SECRET`.
3. A server API key (`PADDLE_API_KEY`) and a client-side token
   (`NEXT_PUBLIC_PADDLE_CLIENT_TOKEN`), the two price ids
   (`PADDLE_PRICE_MONTHLY`, `PADDLE_PRICE_YEARLY`), and `PADDLE_ENV`
   (`sandbox` or `production`).
4. Dunning set to cancel the subscription after 14 days, matching the app's grace.

Membership is granted only from a verified webhook, never from the browser
returning from checkout; `/welcome` waits for the webhook. A full refund
cancels the subscription, and deleting an account cancels it first. To
rehearse against the sandbox from a laptop, run
`cloudflared tunnel --url http://localhost:3000` and point the sandbox
destination at the tunnel.

### Cloudflare R2 — stored files, optional

Book images and cloud audio live under `LOCAL_STORAGE_DIR` on the VPS disk
unless all four of `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`,
`R2_SECRET_ACCESS_KEY` and `R2_BUCKET` are set, in which case they live in
that bucket under the same keys. Setting some but not all refuses to boot,
so a typo cannot quietly put files on the wrong store. Create the bucket
with the **EU jurisdiction** if you want one, and set `R2_JURISDICTION=eu`
(its S3 endpoint then contains `.eu.`). Use a bucket and token of their
own, separate from the backup bucket below. The cutover from the disk is
§8, step 8.

### Gutendex — included

The Store (`/store`) browses and searches Project Gutenberg through **Gutendex**, a
small Django API over Gutenberg's catalogue. `docker-compose.yml` runs
its own, so the public `gutendex.com` (slow, and down more than it
should be) is not in the path:

- `gutendex` serves the API on port 8000 **inside the compose network
  only**. It has no `ports:`, so nothing outside the box can reach it and
  the app finds it at `http://gutendex:8000` (compose sets `GUTENDEX_URL`
  for the app). It is built from one **pinned commit** of
  `garethbjohnson/gutendex` (`GUTENDEX_COMMIT` in
  `docker/gutendex/Dockerfile`); bumping it is a deliberate edit and a
  rebuild.
- Its data is a database called `gutendex` in its **own Postgres**,
  `gutendex-db` (volume `gutendex-pgdata`), apart from the app's: a
  catalogue import or a burst of searches never competes with the app's
  queries or touches its data. `docker/gutendex/bootstrap_db.py` makes sure
  the database and role exist on every start. Set `GUTENDEX_DB_PASSWORD` in
  `.env`.
- **The Store reads a search index, not Gutendex's joins.**
  `docker/gutendex/store_index.sql` builds `store_book`, one row per book
  the Store can list with everything it shows already joined, upper-cased
  and trigram-indexed. A search is a few milliseconds instead of about a
  second. `gutendex-catalog` rebuilds it when it starts and after every
  import, swapping the new table in atomically. The app reads it over
  `GUTENDEX_DATABASE_URL` (compose sets it), read-only, three connections per
  app container, and falls back to the Gutendex API if it cannot.
- Memory is capped: `gutendex-db` 512 MB (`shared_buffers` 128 MB),
  `gutendex` 512 MB, `gutendex-catalog` 1536 MB (a refresh parses the whole RDF archive; a
  weekly refresh on the VPS peaked at 615 MB, 2026-11-02).
- `gutendex-catalog` runs the same image and imports the catalogue (~80k
  books, from Project Gutenberg's RDF archive) the first time it starts,
  then again every seven days. The first import takes over an hour (86 minutes for 79,557 books where it was tried) and
  searches return nothing until it has made progress; follow it with
  `docker logs -f audiobook-gutendex-catalog`. It needs outbound HTTPS to
  `gutenberg.org` and, at build time, `github.com` and PyPI. A failed run
  is retried after an hour and a run counts only if the catalogue it left
  is plausibly complete.
- Nothing is cached on disk by the app: EPUBs stream through
  `/api/gutenberg/[id]/epub`, and Gutendex's volume holds only the
  extracted catalogue (about 2.5 GB, twice that while an import is running).

`docker compose up -d --build app` starts all of it. To try it on a
development machine without freeing port 5432 or 3000, see
`docker-compose.local.yml`.

### Postgres — included

Runs in the compose stack; nothing to sign up for. Any Postgres 15+
works if you ever move it out.

### A monitored inbox — required before public launch

Privacy requests, DMCA notices and the feedback form all arrive at the
`email` in `lib/legal.ts`: change it to an inbox of your own. An agent who cannot be reached forfeits the
safe harbour the copyright page exists to claim.

### DMCA designated agent — required before public launch

Register with the **U.S. Copyright Office** (dmca.copyright.gov), $6,
and **renew at least every three years** or the safe harbour lapses.
Publishing `/dmca` does not create it.

### Optional, and genuinely optional

- **Gemini API key** — only if you switch `TTS_PROVIDER` off `kokoro`
  (the name of the in-browser provider; it runs Piper voices) or enable
  LLM text normalisation. The default path needs neither.
- **Error reporting** — Sentry is wired and gated on `SENTRY_DSN` /
  `NEXT_PUBLIC_SENTRY_DSN`; unset means no reporting and no vendor. See
  §7.
- **Uptime monitoring** — see §7.
- **Analytics** — nothing third-party is wired, by design. Product-funnel
  events go to the app's own log and the `funnel_events` table
  (`FUNNEL_SINK=off` stops them).

---

## 4. Environment variables

```bash
# Database
DATABASE_URL=postgres://user:pass@host:5432/audiobook
DATABASE_URL_TEST=postgres://user:pass@host:5432/audiobook_test  # tests only
# Set true if DATABASE_URL points at a transaction pooler (not port 6543).
# Disables prepared statements, which pgBouncer in transaction mode cannot carry.
DATABASE_POOLED=

# Auth
AUTH_SECRET=              # openssl rand -base64 32
AUTH_GOOGLE_ID=
AUTH_GOOGLE_SECRET=
AUTH_URL=https://books.example.com          # required behind a proxy
ENCRYPTION_KEY=           # openssl rand -hex 32

# Who operates this deployment, shown on /privacy, /terms and /dmca.
# LEGAL_ADDRESS is one line, with | between the lines of the address.
LEGAL_OPERATOR=
LEGAL_ADDRESS=
LEGAL_DMCA_REGISTRATION=
LEGAL_JURISDICTION=       # whose law and courts apply
LEGAL_HOSTING=            # full sentences: who hosts the service, and where

# Who may sign in. FAILS CLOSED: unless this is true (case and spaces ignored), nobody can.
# The old ALLOWED_EMAILS allowlist is gone; this is the only switch.
ALLOW_PUBLIC_SIGNUP=true

# Who may read /logs. Also fails closed. These accounts also get Member
# entitlements: no book or narration caps, and the larger
# cloud allowance below.
ADMIN_EMAILS=you@example.com

# Per-account caps for a FREE account. Unset means these same numbers by default.
LIMIT_BOOKS=5
LIMIT_NARRATION_MS_PER_MONTH=          # free narration per UTC month; empty = 72000000 (20 h)
LIMIT_CLOUD_AUDIO_BYTES=1073741824     # 1 GiB of cloud-stored audio, per free account
LIMIT_MEMBER_CLOUD_AUDIO_BYTES=        # a Member's cloud audio; empty = 21474836480 (20 GiB)
LIMIT_DISK_FLOOR_BYTES=10737418240     # 10 GiB of free disk the server keeps in reserve

# Where stored files live: book images, and any book's audio a reader has
# moved to the cloud. Either the local disk or a Cloudflare R2 bucket.
LOCAL_STORAGE_DIR=./storage            # required unless R2 is set; compose overrides it with its volume
# R2 wins when all four are set; some but not all refuses to boot (§3).
# R2_ACCOUNT_ID=  R2_ACCESS_KEY_ID=  R2_SECRET_ACCESS_KEY=  R2_BUCKET=
# R2_JURISDICTION=eu                   # only for a bucket created in the EU jurisdiction

# Billing (Paddle, §3). Off - the pricing page shows "Coming soon" - until
# all six are set. PADDLE_ENV is sandbox or production.
# PADDLE_ENV=  PADDLE_API_KEY=  PADDLE_WEBHOOK_SECRET=
# NEXT_PUBLIC_PADDLE_CLIENT_TOKEN=  PADDLE_PRICE_MONTHLY=  PADDLE_PRICE_YEARLY=

# The nightly lapse job (scripts/lapse.sh). THIS DELETES BOOKS. Only the
# exact string false, with no quotes, makes it delete; anything else,
# including empty, is a dry run that mails the plan to ADMIN_EMAILS.
LAPSE_CLEANUP_DRY_RUN=

# Synthesis. TTS_PROVIDER defaults to "gemini" when unset. kokoro runs
# Piper voices in the browser - each voice (~63 MB) fetched once from
# Hugging Face, no API key, no server cost. gemini is the only server-side
# provider and requires GEMINI_API_KEY (or readers add their own key in Settings).
TTS_PROVIDER=kokoro
# GEMINI_API_KEY=
# GEMINI_TTS_MODEL=gemini-2.5-flash-preview-tts
NORMALIZER_PROVIDER=rules
# GEMINI_NORMALIZER_MODEL=gemini-2.5-flash

LOG_LEVEL=info
# FUNNEL_SINK=off             # stop writing product-funnel events
# LOG_DIR=./logs              # enables rotating file sink; auto-set in dev
# LOG_FILE_MAX_BYTES=10485760
# LOG_FILE_MAX_FILES=5

# Turnstile on /signin. Unset = no challenge. Secret set = server requires a
# passing token; site key shows the widget, so set both. Not a secret: the site key.
# TURNSTILE_SITE_KEY=
# TURNSTILE_SECRET_KEY=

# Error reporting. Unset means no reporting and no vendor - see §7.
# SENTRY_DSN=
# NEXT_PUBLIC_SENTRY_DSN=

# Feedback form and lapse mail (Resend, §3). Unset = the form answers 503.
# RESEND_API_KEY=
# FEEDBACK_FROM=Elsewhere <feedback@example.com>

# docker-compose, on the VPS. Both ports default to 127.0.0.1: compose
# publishes on every interface otherwise, and Docker's own firewall rules
# bypass ufw - a public Postgres.
POSTGRES_PASSWORD=        # openssl rand -hex 24; never the default, never -base64
                          # (the / and + break the postgres:// URL it is placed in)
GUTENDEX_DB_PASSWORD=     # openssl rand -hex 24; the Store's catalogue database
# POSTGRES_USER=postgres  POSTGRES_DB=audiobook   (defaults)
# POSTGRES_PORT=127.0.0.1:5432
# APP_PORT=127.0.0.1:3000
# COMPOSE_PROFILES=replica  APP2_PORT=127.0.0.1:3001  APP3_PORT=127.0.0.1:3002   # the second and third app containers (production)
# GUTENDEX_URL= is for `npm run dev` only; compose points the app at its own.
```

`npm run launch:check` reads this file the way the app does and refuses
while the legal pages hold placeholders or sign-up is not genuinely
open.

**Where each variable lives.** The app and `docker-compose.yml` read
`/opt/audiobook/.env` (production template:
`deploy/vps/env.production.example`; local: `.env.example`). Docker passes
values through literally, so no quotes. Three things are *not* in it:

| What | Where | Why |
|---|---|---|
| `BACKUP_REMOTE`, `BACKUP_PING_URL`, `VERIFY_PING_URL` | `/etc/audiobook-backup.env`, mode 600 | Read by the backup cron jobs only, as root |
| The rclone remote and its crypt passwords | `/root/.config/rclone/rclone.conf` | Keep a copy in your password manager (§8 step 5) |
| `VPS_HOST`, `VPS_SSH_KEY`, `VPS_HOST_KEY` (secrets), `PROD_URL` (variable) | GitHub Actions settings | The deploy workflow (§8 step 6) |

---

## 5. Where to host

One VPS running the compose stack, with Caddy terminating TLS on the box and
Cloudflare's free plan in front.

| Layer | What runs it |
|---|---|
| DNS, TLS at the edge, static-asset cache | Cloudflare, free plan, proxied |
| TLS to the origin, reverse proxy | Caddy on the VPS, with a Cloudflare origin certificate |
| The app | `audiobook-app` container (Next.js standalone, Node 24), on `127.0.0.1:3000` |
| The database | `audiobook-postgres` container (Postgres 17), on `127.0.0.1:5432`, volume `postgres-data` |
| Audio | Each reader's browser by default; `LOCAL_STORAGE_DIR` on the VPS for books moved to the cloud |
| The voice model | Hugging Face's CDN, straight to the browser |
| Backups | Nightly `pg_dump` and `images/`, encrypted with `rclone` crypt, off the box to R2 (§8) |

Why a VPS suits this app: it is a small database application with a
heavy client. Audio grows your disk only for books readers move to the
cloud, and only up to `LIMIT_CLOUD_AUDIO_BYTES` per account; the disk is
100 GB where Supabase's free database is 500 MB (which images filled at
roughly 20–50 readers back when they were bytes in Postgres — §6), there is no
serverless connection pooling to get right, and the `/logs` ring is one
process that lives until a restart.

**Put the box in the region nearest most readers.** Cloudflare serves
`/_next/static` and the ~34 MB speech runtime from edges near the reader
wherever the origin is; API calls are small.

### Vercel is not a supported target

Files no longer need a local disk (set the `R2_*` variables), but nothing
else here is built for a serverless host: the compose stack runs Postgres
and Gutendex beside the app, the `/logs` ring is per instance, and the rolling deploy, the nightly jobs
and the lapse cron all assume the VPS. If you ever try it, connect through
a transaction pooler (`lib/db/index.ts` switches to `max: 1` and
`prepare: false` on port 6543 or `DATABASE_POOLED=true`), run migrations
against the direct URL, and set `AUTH_URL` explicitly, because
`app/robots.ts`, `app/sitemap.ts` and the Open Graph tags read it directly.

### What you do *not* need

No CDN beyond Cloudflare's free proxy, no queue, no cache, no media
server. Audio is the only thing that would have needed them, and by
default it never reaches your infrastructure. Cloud audio is capped per
account (1 GiB Free, 20 GiB Member) and served from the disk or, once
the `R2_*` variables are set, from **Cloudflare R2** (no egress fees),
not S3 or Supabase Storage, whose egress is billed.

---

## 6. Capacity, measured

Measured against one real 700,000-character book (1,306 chunks, 90
images) in the development database:

| | Size |
|---|---|
| Book text (`raw_text`) | 683 kB |
| Sentence offsets | 265 kB |
| Chunk indexes | 2.3 MB |
| Images (actual bytes) | 2.1 MB |
| **Realistic total per image-heavy book** | **~5.5 MB** |
| A text-only novel | ~1.5–2 MB |

At `LIMIT_BOOKS=5`, budget **10–25 MB per active user**: 100 readers is
1–2.5 GB, well inside the VPS's 100 GB. (On a 500 MB managed free tier
the same arithmetic fills up at roughly **20–50 users**, which is part of
why the VPS won.) Stored audio is separate and is what the Member plan is
priced around: 1 GiB of 64 kbps MP3 is about 37 hours.

Two cautions from the same measurement:

- **Images dominate.** They were bytes in Postgres when this was
  measured; they are files under `LOCAL_STORAGE_DIR/images` now, so the
  figure is disk rather than database. If you grow, the first thing to
  move out is images — to object storage, keeping only the key in the row.
- **Churn leaves bloat.** In the development database, repeated
  upload-and-delete cycles left `book_images` at 83 MB of allocated
  space for 2.1 MB of live bytes, and `chunks` at 14 MB of heap for
  under 1 MB of rows. Autovacuum reclaims that space *for reuse* but
  does not return it to the operating system, so a busy instance's
  disk usage will look much worse than its content. Watch the trend,
  not the number.

---

## 7. What is not built, and what it costs to add

Honest list. Rows marked **done** were gaps in an earlier audit and are
kept here so the table can be checked against the code; everything else
is still outstanding.

| Gap | Effort | Why it matters |
|---|---|---|
| **Legal facts** | 30 min + a lawyer's read | Set the five `LEGAL_*` variables, and change the contact email in `lib/legal.ts` to yours. `npm run launch:check` refuses while a placeholder is left. The pricing, terms, privacy and refund pages are what Paddle's domain review reads |
| **DMCA agent registration** | 30 min, $6 | Safe harbour does not exist without it |
| **Rate limiting** | done | Per-IP, Postgres-backed (`lib/ratelimit`), applied through `withRoute`'s `limit` option and sized per class in `lib/ratelimit/classes.ts`. The generation loop is deliberately exempt — a 429 there parks a run. It fails **open** if its own query fails |
| **Error reporting** | 5 min | Wired (`instrumentation.ts`, `lib/api/with-route.ts` + Sentry). Set `SENTRY_DSN` and `NEXT_PUBLIC_SENTRY_DSN` to turn it on; unset, the SDK is never even imported and the log ring is the only record. Every API route error is reported and flushed before the response returns. Request bodies, cookies, auth headers, PII and stack-frame locals are stripped before send — see `lib/observability/scrub.ts` |
| **Health endpoint + uptime monitor** | 15 min | `/api/health` exists: public, uncached, `{"status":"ok"}` or a 503, rate-limited to 60/min. **Point a monitor at it** — the endpoint alone tells nobody anything |
| **CI** | done | `.github/workflows/ci.yml` runs migrate, typecheck, test and `build:verify` against a real Postgres on every PR and every push to `main` |
| **Backups** | 1 hour | **Required on the VPS.** Book text, positions, marks and images are not regenerable — the source EPUB is not kept — and nothing backs them up but you. Nightly `pg_dump` plus `LOCAL_STORAGE_DIR/images` copied off the box (not `renditions/`: cloud audio can always be regenerated or moved back to a device), and one restore of each rehearsed — §8 |
| **`robots.txt`, sitemap, OG image, favicon** | done | `app/robots.ts`, `app/sitemap.ts`, `app/opengraph-image.tsx` / `app/twitter-image.tsx` (text over `app/og-art.jpg`), `app/icon.svg`. All four derive their origin from `AUTH_URL` and fall back to `localhost:3000` — see §8 |
| **Dockerfile** | done | Multi-stage build on the standalone output, run as a non-root user; `docker compose up -d --build app` is the whole VPS path. `NEXT_PUBLIC_*` is inlined at build time, so it is passed as a build ARG rather than read from `.env` — which is kept out of the image on purpose |
| **Node version pin** | done | `engines: node >=24 <25` in `package.json`, matching `.nvmrc` and what CI and the Docker image build on |
| **Persistent log sink** | half a day | Only needed once the ring's limits bite |
| **Payments** | done in code | Paddle checkout, webhook, portal, refunds, promotions and the lapse job are built. Off until the six `PADDLE_*` values are set (§3) |
| **CSP header** | partly | `frame-ancestors`, `object-src` and `base-uri` are enforced; the full policy is still report-only (`next.config.ts`) |
| **Sentry source maps** | not built | Errors reach Sentry without readable stack frames |

---

## 8. Deploying

### The VPS

Everything below is scripted and lives in the repo; nothing on the box is
hand-built except the secrets only you hold.

| Piece | Where it comes from |
|---|---|
| Host hardening, swap, docker log rotation, fail2ban, the `deploy` user, cron | `deploy/vps/setup.sh` (idempotent: run it again any time) |
| Reverse proxy | `deploy/vps/Caddyfile`, rendered by `setup.sh` |
| Deploys | `.github/workflows/deploy-vps.yml` → `scripts/deploy.sh` |
| Restart on hang | `deploy/vps/watchdog.sh`, every minute |
| Backups | `scripts/backup.sh` nightly, `scripts/backup-verify.sh` weekly |
| Storage sweep | `scripts/sweep.sh` nightly |
| Lapse job | `scripts/lapse.sh` nightly at 04:30: mails accounts whose membership stopped, trims them to the Free limits after 14 days, and reminds yearly members before a renewal. **A dry run unless `LAPSE_CLEANUP_DRY_RUN=false`** (step 8) |
| The production `.env` | `deploy/vps/env.production.example` (you fill it in) |

**1. The box, once, by hand.** Ubuntu 24.04, key-only ssh, `docker.io`,
`docker-compose-v2`, `ufw` (22, 80, 443), `caddy` from its own apt
repository (Ubuntu's is older than `client_ip_headers`), and the repo cloned
to `/opt/audiobook`. A public
repository can be cloned over HTTPS; for a private fork, use a **read-only
deploy key** (GitHub → repo → Settings → Deploy keys), so no GitHub token
lives on the box.

`ufw` does **not** protect ports Docker publishes — Docker writes its own
rules ahead of it. `docker-compose.yml` therefore binds Postgres and the app
to `127.0.0.1` by default, and `setup.sh` ends by listing anything on 5432 or
3000 that listens beyond loopback.

**2. Provision.** From a checkout on the box (`git pull` first):

```bash
sudo DEPLOY_PUBKEY="<public half of the CI deploy key>" \
  sh /opt/audiobook/deploy/vps/setup.sh books.example.com
```

It adds 4 GB of swap (a Next build, Postgres and a Gutendex import together
must not meet the OOM killer), rotates docker logs (10 MB × 3 per container)
and turns on `live-restore` (a docker package upgrade no longer stops the
containers), installs `fail2ban`, makes Caddy restart after a crash (the
package ships `Restart=no`), reboots at 04:30 only when a kernel update needs
one, creates the `deploy` user, installs the cron jobs and refreshes
Cloudflare's address ranges. The `deploy` user can do one thing over ssh:
run `/usr/local/bin/audiobook-deploy` with a commit sha, which refuses any
commit not on `main`. A leaked CI key can redeploy `main`; it cannot open a
shell.

**3. Secrets and the origin certificate — yours.**

```bash
scp .env root@<vps>:/opt/audiobook/.env
ssh root@<vps> 'chown deploy:deploy /opt/audiobook/.env && chmod 600 /opt/audiobook/.env'
```

`.env` is built from `deploy/vps/env.production.example`; §4 explains every
variable and §3 says where each credential comes from. Generate
`POSTGRES_PASSWORD` and `GUTENDEX_DB_PASSWORD` with `openssl rand -hex 24`,
**not** `-base64`: the password goes into a `postgres://` URL, where the `/`
and `+` of base64 break parsing.

In Cloudflare, SSL/TLS → Origin Server → Create Certificate (15 years,
your domain and `*.books.example.com`). Save them on the box as
`/etc/caddy/origin.pem` and `/etc/caddy/origin.key`, then run `setup.sh`
again: it renders the Caddyfile, validates it and reloads Caddy, and leaves
the old one in place if the new one does not validate.

**4. Cloudflare dashboard.** DNS: an `A` record for the apex (and `www` if
wanted) to the VPS, **proxied**. SSL/TLS mode **Full (strict)**; Always Use
HTTPS on; minimum TLS 1.2. Security → WAF → Rate limiting: a rule on
`/api/auth/*` (Turnstile gates the sign-in page only; Auth.js's own POST is
not gated). Bot Fight Mode on. Once the site loads through Cloudflare, lock
the origin to it so the box cannot be reached around the proxy:

```bash
ssh root@<vps> /opt/audiobook/deploy/vps/cloudflare-ips.sh --firewall
```

Never run that before DNS is proxied; until then a direct visit is your
only way in. Caddy trusts `CF-Connecting-IP` from exactly those ranges —
the rate limiter keys on `x-real-ip`, and without that every reader behind
one edge would share a bucket. **Origins and CORS.** The app is same-origin only: the pages, `/api/*`
and the Auth.js endpoints are all served from `https://books.example.com`,
and nothing in the code sends `Access-Control-*` headers or checks `Origin`.
Do **not** add a CORS allow-list or a wildcard; there is no cross-origin
consumer to allow, and one would only open the API to other sites. The
places the domain does have to be registered are:

| Where | Value |
|---|---|
| `AUTH_URL` in `.env` | `https://books.example.com` (no trailing slash). Auth.js trusts the host because this is set, and `sitemap`, `robots` and Open Graph tags read it |
| Google Cloud → OAuth client → Authorised redirect URI | `https://books.example.com/api/auth/callback/google` |
| Google Cloud → OAuth client → Authorised JavaScript origins | `https://books.example.com` (harmless; the sign-in is a server redirect) |
| Cloudflare Turnstile widget → Hostnames | `books.example.com` |
| Resend domain | `books.example.com`, so `FEEDBACK_FROM` can use it |
| `PROD_URL` GitHub variable | `https://books.example.com` |

Next.js checks `Origin` against `Host` on Server Actions (the sign-in form
is one). Caddy forwards `Host` and `X-Forwarded-Host` untouched, so they
match; if sign-in ever answers "Invalid Server Actions request" the proxy is
rewriting `Host`. Cross-origin loads from the page itself (the Piper voices
from Hugging Face, the Turnstile iframe, Sentry's ingest) are governed by
those services' CORS and by the COOP/COEP headers in `next.config.ts`, not
by anything on this box. `www.books.example.com` redirects to the apex
(Caddy does it; proxy the `www` DNS record too).

**5. Backups.** Nightly at 03:00, off the box, from `scripts/backup.sh`:

- the database, `pg_dump -Fc`, verified readable before it replaces anything,
  14 days kept on the box and 30 days offsite;
- `images/`, with `rclone copy`: incremental, never deleting, read from the
  storage volume or, once the `R2_*` variables are set, from the R2 bucket.
  An image cannot be recreated (the EPUB it came from is not kept).
  **`renditions/` is not backed up**: cloud audio can always be moved back
  to a device or regenerated;
- `.env`, but only through an rclone **crypt** remote. It holds
  `ENCRYPTION_KEY`, without which stored API keys are unreadable. Through a
  plain remote the script refuses and says so.

Every Sunday at 04:00 `scripts/backup-verify.sh` downloads the newest
*offsite* dump, restores it into a scratch database, compares its table count
with the live one and checks every image on disk is also offsite. A backup
never restored is a hope, not a backup. The Gutendex catalogue is not backed
up: it re-imports from gutenberg.org in about 90 minutes.

Set up the offsite remote once, on the VPS. Cloudflare R2 (10 GB free; the
dashboard asks for a card) → R2 → create bucket `my-backups` →
Manage R2 API tokens → create a token, *Object Read & Write*, scoped to that
bucket. Then:

```bash
rclone config create r2 s3 provider=Cloudflare acl=private no_check_bucket=true \
  access_key_id=<id> secret_access_key=<secret> \
  endpoint=https://<account-id>.r2.cloudflarestorage.com
rclone config create offsite crypt remote=r2:my-backups \
  password="$(rclone obscure "$(openssl rand -hex 24)")" \
  password2="$(rclone obscure "$(openssl rand -hex 24)")"
install -m 600 /dev/null /etc/audiobook-backup.env
cat > /etc/audiobook-backup.env <<'ENV'
BACKUP_REMOTE=offsite:
BACKUP_PING_URL=https://hc-ping.com/<uuid>
VERIFY_PING_URL=https://hc-ping.com/<other-uuid>
ENV
/opt/audiobook/scripts/backup.sh && /opt/audiobook/scripts/backup-verify.sh
```

**Copy `/root/.config/rclone/rclone.conf` (`rclone config file`) into your
password manager now.** The crypt passwords in it are the only key to
everything offsite; lose the box and the file together and the backups are
unreadable. The two `*_PING_URL` values are optional dead-man's switches from
[healthchecks.io](https://healthchecks.io) (free): create one check per job
with a period of 1 day / 1 week and a grace of a few hours, and it emails you
when a night passes without a backup instead of you finding out at restore time.

To restore (new box, or a bad day):

```bash
rclone lsf offsite:db                       # pick a dump
rclone copyto offsite:db/audiobook-<date>.dump /tmp/restore.dump
cd /opt/audiobook && docker compose stop app
docker exec -i audiobook-postgres pg_restore -U postgres -d audiobook \
  --clean --if-exists --no-owner < /tmp/restore.dump
rclone copy offsite:images \
  "$(docker volume inspect -f '{{.Mountpoint}}' audiobook_storage-data)/images"
docker compose exec -T -u root app chown -R app:app /data/storage   # after `up -d app`
rclone copyto offsite:config/env /opt/audiobook/.env       # only on a new box
docker compose up -d app
```

**6. Deploying, and rolling back.** Merging to `main` does not deploy.
Shipping is a manual run of `deploy-vps.yml` (Actions → "Deploy to
production" → Run workflow, or `gh workflow run deploy-vps.yml -f ref=vX.Y.Z
-f notes="…"`), so shipping is a decision rather than a side effect of a
merge. It takes a release tag and refuses anything else ([RELEASES.md](../RELEASES.md) says
when one may be cut). Any hour is fine: nobody notices a deploy (below). The workflow ssh-es to the box with the restricted key, which fetches the
commit and runs `main`'s `scripts/deploy.sh` for it. The commit only picks
the app: its image and its migrations. The checkout sits at `main`, and
`/opt/audiobook/.deployed` records which commit is running, so a rollback
knows what to put back. The script migrates when going forward changed
`drizzle/` or the database has never been migrated (a dump first; going back
never migrates), pulls the image GitHub Actions built for that commit
(`.github/workflows/image.yml`, `ghcr.io/<owner>/audiobook-app:<sha>-amd64`),
replaces the app containers **one at a time**, and waits for
`/api/health` on each. If a new container never answers it puts the previous
commit back, and the container that was not yet replaced has kept serving the
old build throughout. The workflow then hits `$PROD_URL/api/health` through
Cloudflare. Two runs never overlap: a second one queues behind the first.

Nothing is built on the box. A `next build` beside the running app used to
saturate its CPU for minutes, and readers waited up to 28 s while it ran. The
image job builds each commit once per architecture and reuses the tag after
that, so redeploying or rolling back to a commit already built is a pull. The
box holds no registry credential: the workflow hands it the run's own
`GITHUB_TOKEN` on stdin, which expires with the run. Run by hand without one
(`ssh deploy@<vps> <sha> </dev/null`), or for a commit the registry does not
have, `deploy.sh` builds on the box as before. Client-side Sentry needs the
repository variable `NEXT_PUBLIC_SENTRY_DSN`, because it is inlined at build
time. The registry keeps the newest 10 images; the box keeps 3.

Nobody sees a deploy. The box runs three app containers (`app` on 3000, `app2`
on 3001, `app3` on 3002, the compose `replica` profile, `COMPOSE_PROFILES=replica` in
`.env`) and Caddy balances across them. While one is replaced the other answers,
and a request already running on the old one finishes (it drains on SIGTERM,
up to `stop_grace_period`). Measured with `next build` running on
the same box: 2,367 requests across a full replace, none failed, slowest 1.3 s.
Caddy also serves `/_next/static` from `/srv/audiobook-static`, which every
deploy adds to, so a tab opened before a deploy keeps finding its chunks.
Because two builds answer for about a minute, a change must work against the
previous build's client and the previous build's database schema: add a column
in one deploy, use it in the next, and drop the old one in a third.

Capacity: on a 4-core box, 200 simultaneous visitors to the public pages were
all served without a failure, but slowly. The app is CPU-bound there, and the
lever is caching the public pages at the edge.

One-time wiring, in GitHub → Settings → Secrets and variables → Actions:

| Kind | Name | Value |
|---|---|---|
| Environment | `production` | the deploy job runs in it. Limit it to `main` and add yourself as a required reviewer; the three secrets can live in it or on the repository |
| Secret | `VPS_HOST` | the VPS's IP address |
| Secret | `VPS_SSH_KEY` | the private half of the CI deploy key |
| Secret | `VPS_HOST_KEY` | `ssh-keyscan -t ed25519 <vps> \| cut -d' ' -f2,3`, so the host key is pinned and not trusted on first use |
| Variable | `PROD_URL` | `https://books.example.com`. **The workflow is skipped until this is set**; set it last |

To redeploy, roll back or switch release: Actions → "Deploy to production"
→ Run workflow with any commit or release tag already on `main`
(`-f ref=v0.3.0`). The deploy tooling is always `main`'s, so an older
commit still gets two containers, the rolling swap and a CI-built image
([RELEASES.md](../RELEASES.md)). A migration is not undone by a rollback;
`/var/backups/audiobook/audiobook-before-<sha>.dump` is the way back.

A deploy updates the app, compose and `watchdog.sh` (cron runs it from the
checkout). It does **not** touch three things outside the checkout, which
only `setup.sh` installs. After a change to any of them, merge, deploy, then
run `setup.sh` on the box as root, as in step 2 (or apply just that file by
hand):

| File in the repo | Installed as |
|---|---|
| `deploy/vps/audiobook-deploy` | `/usr/local/bin/audiobook-deploy`, the ssh forced command |
| `deploy/vps/Caddyfile` | `/etc/caddy/Caddyfile`, with `__DOMAIN__` filled in, validated, then `systemctl reload caddy` |
| the crontab and lock in `setup.sh` | `/etc/cron.d/audiobook`, `/etc/tmpfiles.d/audiobook.conf` |

There is nowhere to try a change to how a deployment runs before production,
so say that in its pull request, then merge and deploy by hand.

**7. Staying up.**

| Failure | What recovers it |
|---|---|
| A container exits or is OOM-killed | `restart: unless-stopped`; dockerd itself is `Restart=always` |
| One app container is up but hung or erroring | `watchdog.sh`, per container: three minutes without a healthy answer, then `docker compose restart <that one>` (silent during a deploy). Log: `/var/log/audiobook-watchdog.log` |
| Caddy crashes | systemd drop-in, `Restart=always` |
| Reboot, power loss | docker and Caddy are enabled; every container restarts on boot |
| A docker package upgrade | `live-restore`: containers keep running |
| A bad deploy | `deploy.sh` health check and automatic rollback |
| Disk fills | docker logs are capped, build cache is pruned and only the newest 3 pulled images are kept each deploy, and `LIMIT_DISK_FLOOR_BYTES` stops cloud uploads before the disk is full |

None of this tells *you*. Point an external monitor — UptimeRobot or Better
Stack, both free — at `https://books.example.com/api/health` with an email
alert, and add the healthchecks.io pings above. Sentry covers errors, not
outages.

**8. Turning membership on, and moving storage to R2.** Both are optional, and
each step is safe on its own.

1. **Move stored files to R2.** Create the bucket (§3), put the four
   `R2_*` values and `R2_JURISDICTION` in the box's `.env`, then:

   ```bash
   scripts/copy-to-r2.sh --dry-run     # what would be copied
   scripts/copy-to-r2.sh               # copy what is missing or a different size, then verify every size
   ```

   Deploy so the containers read the new `.env`, then run
   `scripts/copy-to-r2.sh --missing-only` once more to pick up what the old
   container wrote to the volume during the rolling deploy. Only then let
   the nightly sweep run. Keys are copied byte for byte, so no reader's
   audio changes. The volume is never modified.
2. **Configuration.** `ALLOW_PUBLIC_SIGNUP=true`, `RESEND_API_KEY`,
   `FEEDBACK_FROM`, `ADMIN_EMAILS` and the six `PADDLE_*` values from the
   *live* Paddle account (§3).
3. **Re-run `setup.sh` as root** (step 2) to install the lapse cron. A
   deploy does not.
4. **Rehearse in the Paddle sandbox first**, with the lapse job on its
   default dry run, which mails the plan to `ADMIN_EMAILS` and changes
   nothing. Watch `/var/log/audiobook-lapse.log` and the app log for an
   `other_subscription` event (error level): a lapsed account whose
   customer holds another live subscription.
5. **Only then** set `LAPSE_CLEANUP_DRY_RUN=false`, without quotes: any
   other value, quoted or empty, stays a dry run. The job keeps an
   account's newest books up to the Free count (`LIMIT_BOOKS`, five by
   default), then removes whole books' cloud audio, oldest upload first,
   until it fits the Free allowance. Audio saved in a
   browser is never touched.

### After any deploy

1. `npm run launch:check` against the configuration you just deployed —
   it reads the local `.env`, not the running deployment.
2. Sign in with an account that has never signed in before.
3. Open `/try` in a private window and press play.
4. Work through [pre-launch-checklist.md](pre-launch-checklist.md).
5. `curl -I https://books.example.com/api/health` answers 200 through
   Cloudflare, and an uptime monitor is pointed at it.
