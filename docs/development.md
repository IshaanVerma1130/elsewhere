# Development

[The quick start](../README.md#quick-start) gets the app running. This page covers
what comes after.

## Commands

| Command | Does |
|---|---|
| `npm run dev` | The app on port 3000 |
| `npm test` | The whole test suite |
| `npx vitest run <path>` | One test file |
| `npm run typecheck` | Types |
| `npm run build:verify` | A production build in its own folder |
| `npm run i18n:check` | Translations match the English source |
| `npm run db:generate`, `npm run db:migrate` | Create and apply migrations |
| `npm run launch:check` | Is this configuration fit to be public? |

## Things that will catch you out

- **Do not run `npm run build` while the dev server is up.** They share `.next` and
  corrupt each other. Use `build:verify`.
- **Migrations apply to two databases.** Run them against `DATABASE_URL_TEST` too, or
  about sixty tests fail with "column does not exist":

  ```bash
  DATABASE_URL=postgres://postgres:postgres@localhost:5432/audiobook_test npm run db:migrate
  ```

- **Run `npm test` once before `npx vitest`.** Its first step builds the voice workers
  that some tests need.
- **A `route.ts` may only export route handlers** and Next's own config. Anything else
  breaks the build with an unhelpful error.
- **Nobody can sign in until `ALLOW_PUBLIC_SIGNUP=true`.**

## Tests

Tests run against a real Postgres; there are no database mocks. Write few, and make
each one fail when the behaviour it names is broken. Change the code to check that it
does.

## Checking against real books

```bash
npm run corpus                                   # EPUBs in corpus/books/
PDF_CORPUS_DIR=<folder> npm run pdf:score        # PDFs, against recorded expectations
npx tsx scripts/narration-say.mts "Dr. Smith"    # What the voice is given
```

`corpus/` is ignored by git. Never commit a book that is not in the public domain.
Run `corpus` after changing `lib/epub/`, and `pdf:score` after changing `lib/pdf/`.

## Optional services

| For | Set |
|---|---|
| A local Store | Start it with the command at the top of `docker-compose.local.yml`, then set `GUTENDEX_URL=http://localhost:8081`. The first catalogue import takes over an hour |
| Billing | The six `PADDLE_*` values, from a Paddle sandbox |
| The feedback form | `RESEND_API_KEY` |
| Error reports | `SENTRY_DSN` |

[self-hosting.md](self-hosting.md) explains every variable.

## Other notes

- [i18n.md](i18n.md): adding text and languages
- [voice-samples.md](voice-samples.md) and [sample-book.md](sample-book.md): rebuilding
  the voice previews and the `/try` sample
- [superpowers/](superpowers): design documents and plans from when each part was
  built. They are history, and may not match the code.
