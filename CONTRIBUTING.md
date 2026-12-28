# Contributing

Thank you for helping. Small fixes can go straight to a pull request. For anything
larger, open an issue first, so nobody builds something that cannot be merged.

## Making a change

1. Get the app running with the [quick start](README.md#quick-start).
2. Branch from `main`: `feat/`, `fix/`, `refactor/`, `chore/` or `docs/`, then a short
   name, such as `fix/narration-rail-overlap`.
3. Run the tests for what you touched, and `npm run typecheck`. If you changed a page or
   a route, run `npm run build:verify` too.
4. Open a pull request saying what was wrong, what caused it and how you checked the fix.
   Add screenshots for anything visible.

Commit subjects are lowercase and imperative, under about 60 characters. The body says
why.

## Ask before changing these

People's existing audio and notes depend on them:

- how text is split: `lib/text/chunk.ts`, `sentences.ts`, `cleanup.ts`, `prepare.ts`
- rendition keys, storage keys and voice ids
- names of browser databases, events and stored settings
- anything in the database that is not purely additive

[Chunking](docs/chunking.md) and [architecture](docs/architecture.md#compatibility-contracts)
explain why. If you change the schema, what the browser stores, or how a deployment runs,
add a line under **Unreleased** in [RELEASES.md](RELEASES.md).

## Good to know

- Tests are few on purpose. Add one that fails without your change.
- UI changes follow the [UI principles](docs/ui-principles.md).
- A new voice needs a licence that allows commercial use, with a source.
- Never commit a book that is not in the public domain, or anything from `.env`.
- `CLAUDE.md` holds the maintainer's instructions for AI coding tools. Its merge and
  deploy steps are for the maintainer only.

By contributing, you agree that your work is licensed under the [AGPL-3.0](LICENSE).
