# Working in this repository

## Branch, push, PR, merge — do this without being asked

Never commit to `main`. Every change goes on its own branch, is pushed,
becomes a pull request, and is merged when the checks are green. Start this
as soon as the work has a shape; do not wait to be told.

**1. Branch.** Off the latest `main`, named for what the change *is*:

| Prefix | For |
|---|---|
| `feat/` | new behaviour a user can see |
| `fix/` | a defect in behaviour that already shipped |
| `refactor/` | changes with no behavioural difference |
| `chore/` | dependencies, config, tooling, CI |
| `docs/` | documentation only |
| `release/` | cutting a version |

Short, hyphenated, no ticket numbers: `fix/narration-rail-overlap`, not
`fix/bug-3`.

**2. Commit** in the style the log already uses: a lowercase imperative
subject under ~60 characters, then a body explaining *why*, wrapped at 72.
Say what went wrong and what the fix rests on, not what the diff shows.

**3. Before pushing**, run what the change can actually break — not the
whole suite every time. CI runs everything on every pull request; locally
the point is fast feedback, not a second full pass.

| The change touches | Run locally |
|---|---|
| One component or module | that module's own tests, and `npm run typecheck` |
| Shared infrastructure — `lib/api/with-route.ts`, `lib/db/schema.ts`, `vitest.config.ts`, `next.config.ts`, `package.json` scripts, `vitest.setup.ts` | the full suite, plus `npm run build:verify` |
| A route, a page, or anything Next compiles specially | `npm run build:verify` — it catches a stray export in a `route.ts`, which fails in a way the error does not name |
| Docs only | nothing — CI skips markdown entirely, so nothing runs at all |

Whatever you run, **check its exit code rather than eyeballing its
output**. A pipe swallows the exit code — `npm run typecheck | tail -5`
reports `tail`'s success, which is how a broken typecheck once got
committed. Never pipe a command whose status matters.

`build:verify`, never bare `build`. `next dev` and `next build` write
incompatible artifacts to the same directory, so building while a dev
server is up corrupts it — and the dev server repopulates `.next` *during*
the build, so even `rm -rf .next && npm run build` loses the race.
`build:verify` sets `NEXT_DIST_DIR=.next-verify` and cannot collide.

**CI is not a duplicate of the local run.** It runs on Linux, x86 and the
Node version in `.nvmrc` — what Vercel runs — while development here is
macOS, arm64 and a newer Node. A test once hung forever on Linux because
it used a path under `/proc`, which does not exist on macOS; the local
suite was green the whole time it was broken. So a green local run is
evidence about this machine, not about production.

**4. Push and open a PR** against `main`, with a body that states the
problem, the cause, and how it was verified.

**5. Merge it** once the checks pass, with a merge commit. Do not wait for
approval on your own work; the pull request is the record, not the gate.

**Keep the branch.** Do not pass `--delete-branch`, and do not delete it
afterwards. Merged branches stay on the remote as the history of how each
change was arrived at.

Stop and ask only when the change is genuinely irreversible — rewriting
published history, force-pushing a shared branch, or deleting a branch that
holds work not present anywhere else.

### Tooling

`gh` is installed at `/opt/homebrew/bin/gh` but is **not on this shell's
PATH** — `which gh` fails, which reads exactly like "not installed" and
once cost a round trip. Call it by full path:

```bash
/opt/homebrew/bin/gh pr create --base main --title "…" --body "…"
/opt/homebrew/bin/gh pr checks <n>
/opt/homebrew/bin/gh pr merge <n> --merge      # never --delete-branch
```

The account is authed with `repo` scope. CI runs `typecheck`, `vitest` and
`build:verify` on every pull request against a Postgres service container,
on the Node version in `.nvmrc`. `gh pr checks <n>` reports it. The local
run is still expected before pushing — CI is the backstop, not the first
line.

## Releases: record what a change does to them

Any deployment can switch to any release, forward or back, by deploying
its tag (RELEASES.md). That only stays true if every change says what it
does to a running release. So a pull request that touches any of these
adds a line under **Unreleased** in RELEASES.md, in the same PR:

- **The schema:** a migration. Name the column or table and the number,
  and why the last release still works on it. Additive only: nullable
  columns or columns with defaults, and new tables. A change that cannot
  be additive says so and ships its own way back.
- **What the browser keeps:** `localStorage` keys, IndexedDB stores and
  their shapes. Say what an older release does with them.
- **Audio:** rendition keys, storage keys, the chunker. These are a
  compatibility contract; a change here needs the owner first.
- **How a deployment runs:** deploy scripts, compose, Caddy, workflows.

A change that touches none of these needs no line. Cutting a release turns
the Unreleased notes into that release's entry and its GitHub release
notes.

Two builds answer for about a minute during every deploy (docs/self-hosting.md §8), so
the same rules hold within a release: a change must work with the
previous build's client and the previous build's schema. Add a column in
one deploy, use it in the next, drop the old one in a third.

## Deploying: merge, then a release to production

**The hosted service does not deploy from this repository yet.** Its server
follows the maintainer's private one, so `deploy-vps.yml` is switched off
here: `PROD_URL` and the `VPS_*` secrets are not set. Do not set them or
dispatch it unless the owner says production has moved. The rest of this
section is how a deploy works where it is switched on.

Merging to `main` deploys nothing. docs/self-hosting.md §8 is the full runbook;
RELEASES.md ("Versioning") holds the rules for what reaches production.

**Changes go straight to production.** There is no staging and no soak, so the pull
request's CI and your local checks are all that stands before a release. A
change to the deploy tooling cannot be tried first, so say so before
merging it.

1. **Merge** the PR as above. That is the end of a change.
2. **Production runs a release, never `main`.** `deploy-vps.yml` refuses
   anything but a `vX.Y.Z` tag. A release is cut only when the owner says.
   Then:
   `gh workflow run deploy-vps.yml -f ref=vX.Y.Z -f notes="…"`: an amd64
   image, two containers swapped one at a time behind Caddy, automatic
   rollback if `/api/health` never answers. Any earlier tag deploys the same
   way: that is how a release is switched.

**Choosing the bump** (RELEASES.md has the table). Until launch every
version is `0.x`: new things and redesigns are the next minor, fixes a patch,
and launch is `v1.0.0` (the owner says when). After that a different product
is a major, something new to do is a minor, a fix is a patch; `docs/`, `chore/`
and `refactor/` PRs never make a release by themselves. A release PR bumps
`package.json`, adds the entry to `lib/changelog/entries.ts` and turns the
Unreleased notes into the release's entry. When about 15 PRs sit unreleased,
say a minor is due. Never deploy production without being told to.

**Deploys and releases do not run CI again.** The pull request's CI is the
check; the code that ships is the code it tested. `deploy-vps.yml` runs
none (an image build, then the swap), and nothing should add one. A release pull request carries only the version bump,
changelog and RELEASES.md, so its commit message ends with `[skip ci]` and
it merges without a second run. Actions minutes are metered; never trigger a
workflow just to see it pass.

A deploy always runs `main`'s deploy tooling; the ref only picks the app.
`deploy/vps/audiobook-deploy` and
`deploy/vps/Caddyfile` are not updated by a deploy: after changing either,
the box needs `setup.sh` again (docs/self-hosting.md §8, step 6).

## Tests

Write **few tests, each earning its place**. The bar is: would this test
fail if someone broke the behaviour it names, and would that failure tell
them what they broke? A test that cannot fail, or that restates the
implementation, is worse than no test — it costs review attention and
implies a guarantee it does not give.

Concretely:

- One test per *decision the code makes*, not per branch, per prop, or per
  rendered element.
- Prefer one test that drives the real seam over three that mock around it.
- Before adding a test, mutate the code and check it actually fails. If it
  passes, delete it.
- Do not test framework behaviour, type-level guarantees, or that a
  constant equals itself.
- A regression test names the bug in its title and says in a comment what
  went wrong. That is the test worth keeping.

## Leftovers go in a TODO

Anything you leave unfinished, could not verify, or tell the owner to do
later is written down, as a checkbox with enough to act on cold: the
command, the file, why it waits. Do this before wrapping up, not only when
asked. The repository is public, so there are two files:

- **`TODO.md`** (public): open work on the code that anyone could pick up.
- **`private/TODO.md`** (git-ignored, on the owner's machine): steps only the
  owner can take, anything about production, accounts, marketing or money,
  and **every security weakness that is not fixed yet**. In a worktree or on
  another machine that folder is absent: say the item in your reply instead.

Find the area it belongs to; add a section if none fits. A public line goes
in the pull request that leaves the work behind. When an item is done and
verified, delete it. Do not use either for what shipped (that is the log and
RELEASES.md) or for ideas nobody has asked for.

## This repository is public

Nothing personal goes in a commit, a pull request, an issue or a comment: no
names beyond the git author, addresses, personal email, machine paths
(`/Users/…`), server addresses, account ids, income or analytics. Test data
uses `example.com` and invented names. Operator facts come from the
environment (`lib/legal.ts`). Private notes live in `private/`, which is
ignored by git and by Docker.

## Things that have caused real damage here

- **Sign-up fails closed.** Unless `ALLOW_PUBLIC_SIGNUP` is `true` (case and
  surrounding spaces ignored), nobody can sign in, deliberately: an empty
  allowlist used to mean "open", so a typo exposed the service.
- **`.env` is never staged, committed, or printed.** It holds the Google
  OAuth credentials and the Gemini API key. `git add -A` is fine because it
  is gitignored; confirm that before trusting it.
- **Every book, chapter, chunk and rendition query is scoped by `userId`,**
  and another user's row answers **404, never 403** — a 403 confirms the row
  exists. `app/__tests__/auth-coverage.test.ts` enforces the guard on every
  route and page.
- **A `route.ts` exports only route handlers** plus Next's own config
  exports. Anything else breaks the build in a way the error does not name.
- **Migrations apply to two databases.** `DATABASE_URL` and
  `DATABASE_URL_TEST` are separate; a migration run against only the first
  fails ~60 tests with "column does not exist".
- **`drizzle-kit generate` prompts interactively** when a column looks
  renamed, and the prompt reads the TTY, so piping a newline does not answer
  it. Split it into two generates: drop in one, add in the other.
- **The production build and the dev server share `.next`.** A build that
  fails with `Cannot find module './611.js'`, `_document`, or
  `PageNotFoundError` for pages that plainly exist is this, not a real
  failure. Use `npm run build:verify`. Wiping `.next` is *not* the fix —
  the dev server refills it mid-build, so the wipe is a race you lose
  about half the time.
