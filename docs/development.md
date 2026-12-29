# Development

You need Node 24 and Docker, for Postgres.

```bash
cp .env.example .env
docker compose up -d postgres
npm ci
npm run db:migrate
npm run dev
```

Open <http://localhost:3000> and create an account.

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

## Tests

Tests run against a real Postgres, in a database of their own; there are no database
mocks. Create it once, and migrate it whenever the schema changes:

```bash
docker compose exec postgres createdb -U postgres audiobook_test
DATABASE_URL=postgres://postgres:postgres@localhost:5432/audiobook_test npm run db:migrate
```

Write few, and make each one fail when the behaviour it names is broken. Change the code
to check that it does.

## Things that will catch you out

- **Do not run `npm run build` while the dev server is up.** They share `.next` and
  corrupt each other. Use `build:verify`.
- **Run `npm test` once before `npx vitest`.** Its first step builds the voice workers
  that some tests need.
- **A `route.ts` may only export route handlers** and Next's own config. Anything else
  breaks the build with an unhelpful error.
- **`drizzle-kit generate` asks a question** when a column looks renamed. Drop the old
  column in one migration and add the new one in another.
- **Never commit a book** that is not in the public domain.
