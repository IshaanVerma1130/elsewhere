# Working in this repository

Elsewhere is a self-hosted app. Someone should be able to clone it and run
`docker compose up -d` with no accounts, keys or settings. Do not add anything
that needs a hosted service.

## Changes

Never commit to `main`. Branch from it (`feat/`, `fix/`, `refactor/`, `chore/`,
`docs/`), open a pull request that says what was wrong, why, and how it was
checked, and merge it with a merge commit once CI passes. Commit subjects are
lowercase and imperative, under about 60 characters; the body says why, wrapped
at 72.

Before pushing, run the tests for what changed and `npm run typecheck`. Run the
whole suite for shared code (`lib/api/with-route.ts`, `lib/db/schema.ts`, the
configuration files), and `npm run build:verify` for a page or a route. Check the
exit code: piping a command hides it.

## Tests

Few, each earning its place: it must fail when the behaviour it names breaks, so
break the code and see. One per decision the code makes. Prefer driving the real
seam to mocking around it. A regression test says in a comment what went wrong.

## This repository is public

No names beyond the git author, addresses, emails, machine paths or server details
in commits, pull requests or issues. Test data uses `example.com`.

## Things that cause real damage

- **Sign-up fails closed.** After the first account, only `ALLOW_SIGNUP=true` lets
  anyone else in.
- **Every query is scoped by `userId`**, and another user's row answers 404, never
  403, which would confirm it exists. `app/__tests__/auth-coverage.test.ts` checks
  the guard on every route and page.
- **Rendition keys, storage keys, voice ids, the chunker and the names of browser
  databases are a compatibility contract** with audio people already have. Ask
  before changing one.
- **Migrations are additive** and run by themselves when a server starts. Locally
  they apply to two databases, `DATABASE_URL` and `DATABASE_URL_TEST`.
- **A `route.ts` exports only route handlers** and Next's own config.
- **`npm run build` and the dev server share `.next`.** Use `npm run build:verify`.
- **`.env` is never committed or printed.**
