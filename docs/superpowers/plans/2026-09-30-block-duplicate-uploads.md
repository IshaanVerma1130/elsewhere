# Block duplicate uploads — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Uploading an EPUB whose exact bytes are already on the reader's shelf is refused with "Already on your shelf" and a link to that book; uploading a different file whose title and author match an existing book goes ahead with a non-blocking note linking to the existing one.

**Architecture:** The browser hashes the file's bytes with SHA-256 (`crypto.subtle.digest`) and sends the hex digest with the create request. `books.content_hash` (nullable; old books have none) carries a unique index on `(user_id, content_hash)`, so the database itself refuses a duplicate even under a race. `createBook` checks first and throws a typed `DuplicateBookError` carrying the existing book; `POST /api/books` answers 409 `{ error: 'duplicate', book: { id, title } }`. The same create call looks for a same-title-and-author book and, if found, still creates and returns `{ id, similar: { id, title } }`. The upload zone renders per-file notices with links.

**Spec:** the owner's brief, item 3 (3 hours).

## Global Constraints

- Branch `feat/block-duplicate-uploads` off `main`. Never commit to `main`; `.env` never staged or printed.
- Migration applies to BOTH `DATABASE_URL` and `DATABASE_URL_TEST`; implementers only generate it (`npx drizzle-kit generate`, pure add; stop if it prompts for a rename); the controller applies it.
- Every lookup is scoped by `userId`. Another user's identical file is NOT a duplicate and must never reveal that user's book.
- `route.ts` exports only route handlers.
- The hash is optional on the wire (a browser without `crypto.subtle` sends none) — no hash means no duplicate check, never an error.
- Copy: "Already on your shelf" exactly for the blocked case; the warning names the existing book and does not block.
- Commit style: lowercase imperative subject under ~60 chars, why-body, trailer exactly `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Local DB-backed test runs need `LIMIT_DISK_FLOOR_BYTES=1`.
- Test budget (HARD RULE, verbatim from the owner):
  1. Run a test ONLY right after a code change that alters the app's behaviour. Never re-run a test on code that hasn't changed since it last passed — not to "confirm", not after a revert.
  2. TDD/mutation checks: RED run (new test, before the fix), GREEN run (after the fix), one run with the mutation applied. After reverting the mutation, do NOT re-run — confirm the revert with `git diff` instead.
  3. Comment-, copy-, docs- or type-only edits: `npm run typecheck` at most, no vitest.
  4. The full `npm test` + `npm run build:verify` run ONCE, after the whole set of changes for a branch is done, right before pushing. CI reruns everything on the PR.
  5. Reviewers and re-reviewers never run tests or builds.
- Implementers never push, open PRs or merge.

---

### Task 1: The server refuses a duplicate and flags a likely one

**Files:**
- Modify: `lib/db/schema.ts` (`books.contentHash: text('content_hash')`, plus `uniqueIndex('books_user_content_hash_uq').on(t.userId, t.contentHash)` beside the existing index), new drizzle migration, `lib/api/validation.ts` (`parseCreateBookBody` accepts optional `contentHash`: exactly 64 lowercase hex chars, else 400; absent → null), `lib/pipeline/ingest.ts` (`createBook`, `DuplicateBookError`), `app/api/books/route.ts` (409 mapping; response shape)
- Test: `lib/pipeline/__tests__/ingest.test.ts` (extend; DB-backed)

**Interfaces — Produces:**
```ts
// lib/pipeline/ingest.ts
export class DuplicateBookError extends Error {
  constructor(readonly book: { id: string; title: string }) { super('Already on your shelf'); this.name = 'DuplicateBookError' }
}
export async function createBook(
  userId: string,
  input: { title: string; author: string | null; sourceFilename: string; contentHash: string | null },
): Promise<{ id: string; similar: { id: string; title: string } | null }>
```
- Order inside `createBook`: `assertCanCreateBook(userId)`; if `contentHash`, select this user's book with that hash → throw `DuplicateBookError`; look up a similar book (same user, `lower(trim(title))` equal and `author` equal case-insensitively, both null counting as equal) → `similar`; insert with `contentHash`; if the insert fails on the unique index (Postgres code `23505`, constraint `books_user_content_hash_uq`) re-select and throw `DuplicateBookError` — the index is the guarantee, the pre-check is the fast path.
- Existing callers of `createBook` (grep) must be updated to the new return shape.
- Route: 201 `{ id, similar }`; `DuplicateBookError` → 409 `{ error: 'duplicate', book: { id, title } }`.
- Deleting a book frees its hash (row deleted), so re-uploading after delete works — confirm nothing soft-deletes books.

- [ ] Two tests (two decisions), DB-backed, in ingest.test.ts:
  - `'refuses the same file twice for one reader, but not across readers'`: user A creates with hash H → second create with H throws `DuplicateBookError` whose `book.id` is the first; user B creating with H succeeds.
  - `'flags a same-title-and-author book without refusing it'`: user A has "Dune" / "Frank Herbert" with hash H1; creating " dune " / "frank herbert" with hash H2 succeeds and returns `similar.id` = the first.
- [ ] RED/GREEN; mutation 1: drop the userId condition from the hash lookup AND the unique index scope — test 1 fails (do the lookup mutation only; the index is schema); mutation 2: skip the similar lookup — test 2 fails. Revert, `git diff`.
- [ ] When the tests need the column, stop and report NEEDS_CONTEXT; the controller applies the migration to both databases and resumes you. Do all code first.
- [ ] Run `LIMIT_DISK_FLOOR_BYTES=1 npx vitest run lib/pipeline/__tests__/ingest.test.ts lib/pipeline/__tests__/account.test.ts app/api; echo "exit=$?"` once after GREEN; typecheck once. Commit `feat: refuse a book already on the shelf`.

---

### Task 2: The browser hashes the file and says what happened

**Files:**
- Modify: `lib/upload/client.ts` (`uploadBook`), `components/library/UploadDropzone.tsx`
- Create: `lib/upload/hash.ts`
- Test: `lib/upload/__tests__/client.test.ts` (extend if it exists, else create) — one test

**Interfaces:**
```ts
// lib/upload/hash.ts
/** Lowercase hex SHA-256 of the bytes, or null where crypto.subtle is unavailable. */
export async function sha256Hex(buffer: ArrayBuffer): Promise<string | null>

// lib/upload/client.ts
export class DuplicateUploadError extends Error { constructor(readonly book: { id: string; title: string }) }
/** uploadBook resolves the new book, and any same-title book the server flagged. */
export async function uploadBook(file: File, onStage: (s: UploadStage) => void): Promise<{ id: string; similar: { id: string; title: string } | null }>
```
- Hash right after `file.arrayBuffer()`, before parsing is fine (parsing is needed for the title anyway); send `contentHash` in the create POST. A 409 with `error: 'duplicate'` throws `DuplicateUploadError` BEFORE any chapter is sent (nothing to clean up — no book was created).
- `UploadDropzone`: replace the single `error` string with a list of per-file notices `{ kind: 'error' | 'duplicate' | 'similar'; file: string; book?: { id; title } }`:
  - duplicate: "**<file>** — Already on your shelf" with a link "Open <title>" to `/books/<id>`.
  - similar (the book WAS added): "**<file>** was added. You already have <title> — open it" linking to the older book.
  - error: as today.
  Keep the existing look (the 3px rule beside the text; the `bg-failed` rule only for errors — use `bg-rule-strong` for similar and duplicate, which are information, not failure). Words carry the meaning, not only colour. Links are real `<Link>`s, keyboard reachable.
  - One duplicate in a multi-file selection does not stop the rest (same as errors today).
- [ ] One test: `uploadBook` with a mocked `fetch` answering 409 duplicate throws `DuplicateUploadError` carrying the book and never posts chapters; it sends a 64-hex `contentHash` in the create body (use a real small `File` of known bytes and compare against the known SHA-256 of those bytes — e.g. "abc" → `ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad`; mock `parseEpub` if needed the way the file's existing tests do). RED/GREEN/mutation (drop the hash from the body).
- [ ] Typecheck once; commit `feat: say when a book is already on the shelf`.

---

### Task 3 (controller): migrate, verify, PR
- [ ] Apply Task 1's migration to both databases.
- [ ] Full `npm test` (`LIMIT_DISK_FLOOR_BYTES=1`) + `build:verify` once.
- [ ] Chrome: upload an EPUB, upload the same file again → "Already on your shelf" with a working link and no new book; upload a re-zipped/different file with the same title and author → added, with the note linking to the older one. (Needs an EPUB file on disk: ask the owner for one if none is found under ~/Downloads, ~/Desktop or the repo's fixtures — the source EPUBs are not retained after ingest.) Delete the test books afterwards only if the owner agrees.
- [ ] Push, PR, merge on green.
