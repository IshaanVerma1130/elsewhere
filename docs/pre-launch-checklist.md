# Pre-launch walkthrough

Every check to make by hand before this is public. Work top to bottom:
section 0 decides whether the rest of the walkthrough means anything.

Production is one VPS running the compose stack, with Caddy on the box and
Cloudflare's free plan in front ([self-hosting.md §8](self-hosting.md)).
Section 0b is that server.

Legend: **[BLOCKER]** cannot launch without · **[CODE]** not a manual
check, something is missing or wrong in the repo · **[KNOWN]** a place
that has broken before, so look harder here.

---

## 0. Before you open a browser

These are config and deploy facts. A perfect walkthrough against the
wrong configuration tells you nothing.

- [ ] **Run `npm run launch:check` against the environment you are about
      to deploy.** It reads `.env` the way the app does and refuses while
      the service is unfit: legal placeholders, a closed sign-up, a
      missing `AUTH_URL`, or a privacy policy promising on-device
      narration while the configured provider would send text to Google.
      Caveat worth knowing: it reads the *local* `.env` and your shell,
      so it validates the machine you run it on, not the deployment.
- [ ] **Sign-up is open, on the host that matters.** The only switch is
      `ALLOW_PUBLIC_SIGNUP=true` in the production `.env`; the old
      `ALLOWED_EMAILS` allowlist is gone from the code. Then sign in with an
      account that was never on any list; nothing else proves it. (Rolling
      back to `v0.3.0` or earlier would honour a leftover `ALLOWED_EMAILS`
      again, and let it override the open flag.)
- [ ] **`ADMIN_EMAILS` is set.** It gates `/logs`, and it fails closed:
      unset means nobody, **including you**. The ring holds 500 events
      from every user — request ids, book ids, user ids — so keep the
      list to people who need it. Verify a non-admin account gets a 404,
      not a 403. These accounts also get Member limits, and the lapse
      job mails its dry-run plan to them.
- [ ] **`AUTH_URL` is `https://` + the real public domain** in the
      VPS's `.env`. Unset or internal, Auth.js builds callback URLs
      against the wrong origin, and `sitemap.xml`, `robots.txt` and the
      Open Graph image advertise `http://localhost:3000` to real crawlers.
- [ ] **The Google OAuth client lists the production redirect URI**
      exactly: `https://<domain>/api/auth/callback/google`.
- [ ] **Deliberately break it once.** Unset `ALLOW_PUBLIC_SIGNUP`, confirm
      nobody can sign in at all. The failure mode must be locked-out, never wide-open.
- [ ] **Quotas are what you meant.** `LIMIT_BOOKS`,
      `LIMIT_NARRATION_MS_PER_MONTH` and
      `LIMIT_CLOUD_AUDIO_BYTES` are the Free plan; unset, that is 5 books,
      20 hours of narration a month and 1 GiB of
      cloud audio. `LIMIT_MEMBER_CLOUD_AUDIO_BYTES` is a Member's (20 GiB).
      Decide whether those are the numbers you want strangers to have.
- [ ] `ENCRYPTION_KEY` on the production host differs from the one in
      local `.env`, and is stored somewhere you can recover it from.
- [ ] `.env` is not in the deploy image, the repo, or a log line.
- [ ] Production `DATABASE_URL` is not the same database as
      `DATABASE_URL_TEST`. The test suite truncates tables.
- [ ] Migrations have been applied to the production database. A missing
      migration reads as "column does not exist" on the first request.
- [ ] **[BLOCKER]** A database backup exists **off the VPS**, and you
      have restored it once, into a scratch database, to prove it works.
      Book text, positions and marks are not regenerable, and on a
      self-hosted box nothing backs them up but you.
- [ ] `LOG_LEVEL` is not debug in production, and logs carry no book text,
      email addresses, or tokens.
- [ ] **Sentry, if you want error reporting at all.** Set `SENTRY_DSN`
      **and** `NEXT_PUBLIC_SENTRY_DSN` to the same DSN in the VPS's
      `.env`. The client one is inlined at **build** time, so a restart
      does not pick it up — `docker compose up -d --build app`. Unset
      means no reporting and no vendor; with only the 500-event log ring
      to go on, a single public server is a good reason to set it.
      Expect minified stack traces: no source-map upload is configured.
- [ ] `npm run build:verify` passes on a clean checkout of `main` — never
      bare `build`, and never while a dev server is up.

---

## 0b. The server

The VPS is the product's uptime now. Everything here is a one-time setup
that is easy to skip and expensive to have skipped.

- [ ] **[BLOCKER] Postgres is not on the internet.** `docker-compose.yml`
      publishes its ports on every interface unless `.env` binds them:
      `POSTGRES_PORT=127.0.0.1:5432` and `APP_PORT=127.0.0.1:3000`.
      Docker's firewall rules bypass `ufw`, so a firewall does not save
      you here. Prove it from **another machine**:
      `nc -zv <vps-ip> 5432` and `nc -zv <vps-ip> 3000` must both fail.
- [ ] **[BLOCKER] `POSTGRES_PASSWORD` is not the default** `postgres`,
      and is written down somewhere you can recover it from.
- [ ] SSH is key-only; password login and root password login are off.
- [ ] `ufw` allows only SSH, 80 and 443.
- [ ] Unattended security upgrades are on.
- [ ] **Survives a reboot.** `reboot`, then confirm the site, the books
      and a reading position all come back without you touching it.
- [ ] **Cloudflare is proxying** (orange cloud), SSL/TLS mode is **Full
      (strict)**, and Caddy serves the Cloudflare origin certificate.
      `curl -I https://<domain>` shows `server: cloudflare`.
- [ ] **[KNOWN] The rate limiter sees the reader, not Cloudflare.** Caddy
      trusts Cloudflare's ranges and passes `CF-Connecting-IP` through as
      `X-Real-IP` (docs/self-hosting.md §8). Without that, every reader behind one
      Cloudflare edge shares a single rate-limit bucket, and a busy edge
      starts refusing strangers. Check with two different networks
      (home wifi and a phone's data) that one hitting a limit does not
      limit the other.
- [ ] **Backups run on their own**: the cron job has produced at least
      two nightly dumps (database and images), and they have arrived off
      the box.
- [ ] **The nightly sweep cron is installed, and you have read a real
      run's output** — not just confirmed the line exists in
      `crontab -l`. Check `/var/log/audiobook-sweep.log` after it fires.
- [ ] **A move to the cloud, and back, has been rehearsed on the VPS**
      with a real account: generate a passage into the cloud, move it to
      a device, and confirm the audio still plays and the file is gone
      from the file store (`renditions/` on the volume, or in the R2
      bucket once `R2_*` is set).
- [ ] You can deploy the previous commit in under five minutes, and have
      done it once.
- [ ] **Disk has headroom and you will notice when it does not.** 100 GB
      is years of books at 10–25 MB per reader, but Postgres bloat from
      deletes is real (docs/self-hosting.md §6) and the dumps live on the same disk
      until they are copied off. Check `df -h` monthly, or better, alert
      at **80%** — not 100%, which is the moment writes start failing,
      not the moment to have found out.

---

## 1. First contact — signed out

Do all of this in a private window. Being signed in hides exactly the
bugs that matter here.

- [ ] `/` redirects to something sensible rather than erroring.
- [ ] `/try` loads with no account, no cookie, no prompt.
- [ ] **[KNOWN]** No "Sign out" control anywhere on `/try`. This shipped
      broken once — the header mounted it unconditionally.
- [ ] Press play on `/try`. Audio starts within a second or two.
- [ ] The highlight follows the narration, sentence by sentence, and does
      not drift as the chapter goes on. Let a whole chapter play.
- [ ] Both chapters appear in the contents, and both play.
- [ ] The attribution line naming Project Gutenberg is visible.
- [ ] The margin bars appear beside passages and play from where you click.
- [ ] "Add your own" reaches sign-in.
- [ ] `/library`, `/settings`, `/logs` and a book URL all redirect to
      sign-in rather than rendering or erroring.
- [ ] A direct hit on an API route signed out (`/api/books`) answers 401 or
      redirects — never data.
- [ ] **[BLOCKER]** Terms, Privacy and DMCA are reachable from the footer
      of every page, and hold no placeholders (see §12).

---

## 2. Sign-up and first run

Use a real account that has **never** signed in here, not your own.

- [ ] Google sign-in completes and lands somewhere useful.
- [ ] The empty shelf explains what to do. A stranger with no book must
      not face a blank page.
- [ ] There is a route from the empty state to `/try` or to uploading.
- [ ] **[KNOWN]** The voice download (about 64 MB for a Piper voice) is
      stated *before* it starts, not after. Check the device assessment
      fires: low storage headroom, or ≤ the tight-memory threshold, each
      produce a plain-language warning. (A GPU is no longer checked; there
      is no WebGPU path.)
- [ ] Open the site on a phone. Generation works there with Piper voices.
      Whatever the page says about how long it takes, it must be honest:
      no whole book has been timed on a phone.

---

## 3. Upload and ingestion

- [ ] Upload one EPUB. It appears, parses, and reaches a readable state.
- [ ] Upload several at once. All of them land.
- [ ] Upload something that is not an EPUB. It is refused clearly, not
      silently swallowed.
- [ ] Upload a corrupt or truncated EPUB. The error names the problem.
- [ ] Upload a DRM-protected EPUB. It fails gracefully.
- [ ] **[KNOWN]** Upload a book with no internal structure (an old or
      badly made EPUB). The text still renders, and passages are still
      clickable to listen from — this path has silently missed three
      features in a row.
- [ ] **[KNOWN] Upload an illustrated book — 50+ pictures.** Each image
      is its own request. They used to count against a 60/minute budget,
      so an illustrated upload exhausted it, the 429s were swallowed
      silently, and the 429 on `finalize` then **deleted the whole
      book**. Images are now exempt from rate limiting entirely. Confirm
      every picture arrives and the book survives.
- [ ] A book with a cover shows it; one without falls back to type.
- [ ] Front matter is hidden behind the "show front matter" control, and
      the running text starts at the preface or first chapter.
- [ ] Back matter — index, acknowledgements — is readable but never
      offered for narration.
- [ ] Chapter titles in the contents match the book's own headings.
- [ ] Headings are visibly larger and in the accent colour, not merged
      into the prose.

---

## 4. Generation

- [ ] Start generation. Progress advances and the count in the header
      matches the progress bar.
- [ ] **[KNOWN]** Play audio *while* generation continues. The narration
      must not repeat words or restart a line when a new chunk arrives.
- [ ] Stop mid-generation. It stops promptly and what exists is kept.
- [ ] Resume. It continues from where it stopped, not from the beginning.
- [ ] Reload mid-generation. The page recovers and knows what exists.
- [ ] Switch voice mid-book. Existing audio is not silently discarded or
      mixed with the new voice in one playback.
- [ ] Generate a whole book of a realistic size, end to end, without
      babysitting it.
- [ ] **[KNOWN]** Watch memory in Chrome's Task Manager across that run.
      The old GPU-process growth (3.1GB to 8.0GB under Kokoro on WebGPU)
      is gone with WebGPU. Piper's peak tab and worker memory has not been
      measured; confirm it plateaus.
- [ ] Leave a generated book idle for an hour, then play. Audio still there.

---

## 5. The reader and transport

- [ ] The scrubber shows chunk bars that stop at the edge of the page.
- [ ] Play, pause, next, previous all do what they say.
- [ ] Speed selector persists across a reload.
- [ ] Voice selector persists across a reload.
- [ ] Sleep timer: set it, confirm it actually stops playback.
- [ ] Keyboard: Space plays/pauses without scrolling the page, ←/→ move
      between segments, J/K work. None of them fire while you are typing
      in a text field.
- [ ] Clicking a passage listens from that passage.
- [ ] **[KNOWN]** Clicking the *third paragraph* of a long passage starts
      near that paragraph, and the highlight agrees with where it started.
- [ ] Scroll away while playing. The narration rail appears, names the
      line, and takes you back when used.
- [ ] "Time left in chapter" is accurate against the real audio.
- [ ] Reload mid-playback. Position is preserved.
- [ ] Close the tab, return tomorrow, position still preserved.

---

## 6. Highlights and notes

- [ ] Select text, pick each of the five colours. Each applies.
- [ ] Underline applies and is visible on both light and dark grounds.
- [ ] Add a note, reload, the note survives.
- [ ] Tap an existing mark: it reopens with its colour and note, and can be
      recoloured and deleted.
- [ ] Select across a paragraph boundary. It marks as one passage.
- [ ] A marked line that is *also* the line being spoken shows both.
- [ ] Marks appear in the account export.

---

## 7. Export

- [ ] Export a generated book to MP3. It downloads.
- [ ] It plays in a real player, with chapter markers, in order.
- [ ] Export a partly generated book. It either refuses clearly or exports
      only what exists — not silence in the gaps.

---

## 8. Account and data

- [ ] **[KNOWN] Reach `/settings` from the UI, not by typing the URL.**
      A gear sits left of the theme toggle in the running head. Nothing
      linked to that page for months, which is why the data export and
      account deletion below counted as "built" while nobody could find
      them — and why `user_settings` has no rows.
- [ ] `/settings` loads and every control on it works.
- [ ] Data export downloads and actually contains books, positions and
      marks.
- [ ] **Account deletion**: delete a throwaway account, then confirm in the
      database that its rows are gone — not merely hidden.
- [ ] After deletion, that account can sign up again cleanly.
- [ ] Sign out returns to a signed-out state, and the back button does not
      restore a signed-in page from cache.

---

## 9. Security — do this with two accounts

Make a second account. Call them A and B. This is the section where a
mistake is unrecoverable once strangers are on the site.

- [ ] As B, open A's book URL. **404, never 403** — a 403 confirms the row
      exists.
- [ ] As B, hit A's `/api/books/<id>/manifest`, `/chapters`, `/position`,
      `/progress`, `/voice`. All 404.
- [ ] As B, hit A's `/api/chunks/<id>/rendition`, `/prepare`, `/synthesize`.
      All 404.
- [ ] As B, `PATCH` and `DELETE` A's marks via `/api/marks/<id>`. All 404.
- [ ] As B, fetch A's `/api/images/<id>` and `/api/audio/<key>`. All 404.
- [ ] As B, `DELETE` A's book. 404, and A's book still exists afterwards.
- [ ] `/logs` and `/api/logs` are not readable by an ordinary user.
- [ ] Upload a book whose text contains `<script>` and confirm it renders
      as text, in the reader and in the contents list.
- [ ] A book title containing quotes or angle brackets renders safely on
      the shelf and in the page title.

---

## 10. Limits and abuse

- [ ] **Rate limiting does not bite honest use.** Upload several books
      at once, generate a book end to end, and export one. The classes
      are ingest 120/min, logs 60/min, export 5/5min, health 60/min, all
      per IP. Nothing in the generation loop is limited, and neither are
      images.
- [ ] **[KNOWN] The generation loop is still unlimited.** The browser
      reads ANY 429 as "you are out of quota" and parks the run, so a
      rate-limit 429 there would stop a twenty-minute generation and lie
      about why. `lib/ratelimit/__tests__/classes.test.ts` pins this;
      confirm nobody has since added a limit to a `chunks` route.
- [ ] **Behind Cloudflare and Caddy, check the limiter can see the
      caller.** It reads `x-real-ip`, then the right-most
      `x-forwarded-for` entry. If neither reaches it, every visitor
      shares one bucket — look for `http.rate_limit.unresolved_ip` in the
      logs. If they *do* reach it but carry Cloudflare's address, the
      logs look healthy and it is still one bucket per edge; that is the
      §0b check.
- [ ] Exceed `LIMIT_BOOKS`. The refusal is clear and the shelf still works.
- [ ] Exceed the character cap. Same.
- [ ] Use up the month's narration hours (set
      `LIMIT_NARRATION_MS_PER_MONTH` to a few minutes to test). The run parks
      as paused, not failed; the message names the cap and the date it
      resets (UTC); replaying audio that already exists still works and
      costs no hours.
- [ ] Confirm a quota-exhausted user can still *read and play what they
      already have*.

- [ ] Every limit gives a way forward: the books, text, hours and cloud
      audio sheets offer Member, and a full shelf also offers the Store.
      (Billing off, the button reads "Coming soon".)

---

## 10b. Membership and billing

Skip while the six `PADDLE_*` values are unset; do all of it before they
are set in production, in the Paddle sandbox first.

- [ ] **The pages Paddle reviews are real and public**: `/pricing`,
      `/terms`, `/privacy`, `/refunds`, with no placeholders left in
      `lib/legal.ts`.
- [ ] **A sandbox purchase makes you a Member only after the webhook.**
      `/welcome` waits, then the profile menu shows Member. Cancelling in
      the portal and a full refund from the dashboard both end up as a
      cancelled subscription here.
- [ ] **A webhook with a bad signature is refused**, and the same event
      delivered twice changes nothing (`paddle_events`).
- [ ] **Deleting an account with a live subscription cancels it first.**
- [ ] **The lapse job, dry run.** `scripts/lapse.sh` mails the plan to
      `ADMIN_EMAILS` and changes nothing. Read `/var/log/audiobook-lapse.log`
      after a real 04:30 run. Look for `other_subscription` (error level).
      Switch `LAPSE_CLEANUP_DRY_RUN=false` (no quotes) only after a
      rehearsal with a sandbox account whose period you have ended.
- [ ] **R2 cutover**: `scripts/copy-to-r2.sh` ends with `mismatched=0`;
      after the deploy, a book's cover and a cloud-stored passage still
      load; `--missing-only` finds nothing left; the volume is untouched.

---

## 11. Presentation

- [ ] Every page at 375px wide: no horizontal scroll, nothing clipped,
      every feature reachable.
- [ ] Every page at tablet width.
- [ ] Light theme and dark theme on every page — especially the reader,
      where the running-line highlight has been invisible in light theme
      before.
- [ ] Tab through the reader and the transport. Focus is always visible.
- [ ] The narration highlight is distinguishable from a yellow mark.
- [ ] Zoom to 200%. The reader is still usable.
- [ ] A screen reader reaches the transport controls and the contents.

---

## 12. Legal and content — [BLOCKER]

The pages exist (`/terms`, `/privacy`, `/dmca`); what is missing is the
facts in `lib/legal.ts`, which `npm run launch:check` refuses to pass
while they hold placeholders. You will be hosting other people's book
text.

- [ ] Operator name, contact inbox and jurisdiction filled in
      `lib/legal.ts`, and the inbox is one you actually read.
- [x] **The hosting line in `lib/legal.ts` names the real region.** It
      names **Contabo** and **Cloudflare**, and the region, the European
      Union, was confirmed by the operator on 2026-09-29.
- [ ] Privacy policy that matches what the app actually does — narration
      is made in the reader's browser; audio is stored there by default,
      or on the server (in the region above) when the reader chooses the
      cloud for it. Say what *is* always stored server-side regardless
      (book text, images, positions, marks).
- [ ] DMCA takedown process published, and the designated agent
      **registered** with the U.S. Copyright Office ($6, renew every three
      years).
- [ ] A line about what users may upload — books they own. The product
      must not read as a piracy tool.
- [ ] Cookie/consent posture decided.

---

## 13. Operations

- [ ] **Errors actually reach you — prove it, do not assume it.** Make a
      route throw in production and watch the issue appear in Sentry.
      `instrumentation.ts` returns before the SDK is even imported when
      `SENTRY_DSN` is unset, so a misconfiguration is completely silent.
- [ ] **`/api/health` answers 200 without a session**, and an uptime
      monitor polls it. UptimeRobot's free tier at a 5-minute interval is
      enough; point it at `https://<your-domain>/api/health`.
- [ ] **`/logs` works for you and 404s for everyone else.** Needs
      `ADMIN_EMAILS`. On the VPS it is one process, so the ring is real —
      but it holds only 500 events and empties on every restart or
      deploy. Sentry (or a log sink) is what remembers.
- [ ] **CI is green on `main`.** It runs on Linux, x86 and the Node in
      `.nvmrc` — what the production container runs — while you develop
      on macOS, arm64 and a newer Node. A test once hung forever on Linux because it used a
      path under `/proc`; the local suite stayed green throughout. A
      green local run is evidence about your laptop, not production.
- [ ] **Decide about branch protection.** CI reports on pull requests but
      is not a *required* check, so nothing stops a red branch merging.
      If you make it required, note that the workflow now skips docs-only
      changes, and GitHub treats a required check that never runs as
      pending — a docs PR would be unmergeable until you add an
      always-passing job of the same name.
- [ ] You know what happens at 10 concurrent users generating at once.
      Generation runs in their browsers, so the server sees `prepare`
      calls and small writes, not inference — confirm that holds by
      watching `docker stats` while a few people generate.
- [ ] Contabo's "unmetered under fair use" is not a problem at this
      scale. The voice model never touches your origin, but cloud-stored
      audio does — `/api/audio/[key]` streams it from disk for any book
      a reader moved to the cloud, so a book with many readers on the
      cloud path adds real, if modest, egress. Know where to see traffic
      in Contabo's panel if a book ever goes viral.

---

## 14. The last pass

- [ ] Hand the URL to someone who has never seen it, say nothing, and
      watch. Do not help. Write down where they hesitate.
