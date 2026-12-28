# Library and Store Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a Project Gutenberg Store (browse, advanced search, book pages, Want to read). Then turn the Library into tabs, sort, search, and Select-to-delete.

**Architecture:**
- **One query model, used by three callers.** The Store's state is a `StoreQuery` parsed from the URL. One pure module turns it into Gutendex parameters, and the server pages, the client "Load more" and `/api/store/search` all share it.
- **Gutendex stays behind `lib/gutenberg/gutendex.ts`.** It is extended, not replaced: every API parameter, plus book details.
- **Additive schema.** `books.gutenberg_id` links a Library book to its Store entry. A `want_to_read` table holds saved Store books.
- **Library logic in pure helpers.** Tabs, sort and multi-delete live in small modules, so the page stays a thin renderer.

**Tech Stack:** Next.js 15 app router (server components plus client islands), React 19, Drizzle + Postgres, Tailwind v4 tokens, Vitest.

**Spec:** `docs/superpowers/specs/2026-10-14-library-and-store-design.md`

## Global Constraints

- **Branches and PRs.** Work on `feat/gutenberg-store`, which holds the spec. PR A is Tasks 1–6; merge it. Then branch `feat/library-organise` off the new `main` for PR B, Tasks 7–10.
- **Tests: few** (owner: "dont run tests for every small thing").
  - Only the tests named here, each RED then GREEN once.
  - Typecheck once per task.
  - UI and copy get no tests.
  - Each PR runs the full suite and `npm run build:verify` once, before its push.
- **Migrations** apply to both databases:
  - `npm run db:migrate`
  - `DATABASE_URL="$DATABASE_URL_TEST" npm run db:migrate`

  Additive only, with no `drizzle-kit` rename prompts: add the columns and table in one generate.
- **User scoping.** Every query touching `books` or `want_to_read` is scoped by `userId`. Another account's row answers **404, never 403**.
- **Route files.** A `route.ts` exports only handlers. New routes and pages use `requireUserId` or `requireUserIdOrRedirect` (enforced by `app/__tests__/auth-coverage.test.ts`).
- **Audio is untouched.** No changes to rendition keys, storage, the reader or the Studio.
- **Downloads.** Book bytes keep coming only through `/api/gutenberg/[id]/epub` (the checked proxy). Never fetch a client-supplied URL.
- **Tools.**
  - `gh` is at `/opt/homebrew/bin/gh`.
  - Never pipe a command whose exit code matters.
  - Use `npm run build:verify`, never `build`.
- **Copy** is plain and in sentence case.
  - Counts in words: "1,578 books", "96,353 downloads".
  - Genre labels are short: "Crime & mystery", not "Category: Crime, Thrillers and Mystery".

## Review Focus

1. **Gutendex down or slow.** `/store` and `/store/book/[id]` say "The Store is unavailable right now. Your Library is unaffected." with Try again. They never show a 500 or an empty grid. The Library never calls Gutendex.
2. **A book id that is copyrighted, has no EPUB, or doesn't exist** answers the not-found page, never a page with a broken Add button.
3. **`PUT /api/want-to-read/[id]` for an id Gutendex doesn't know or won't serve** answers 404 and writes nothing. A forged title is never stored.
4. **Deleting a book that is loaded in the player via Select** unloads the player, as a single delete does. Multi-delete reuses the single-delete steps.
5. **Select all with a search typed** selects only the books visible in that tab and search.

---

# PR A: the Store

### Task 1: The Store's query model, and Gutendex for everything it offers

**Files:**
- Create: `lib/gutenberg/genres.ts`
- Create: `lib/gutenberg/store-query.ts`
- Modify: `lib/gutenberg/gutendex.ts` (`RawBook`, a new `searchCatalog`, `searchGutendex` delegating to it, a new `lookupStoreBook`)
- Modify: `lib/gutenberg/search.ts` (cache keyed on the Gutendex parameter string)
- Test: `lib/gutenberg/__tests__/store-query.test.ts`

**Interfaces:**
- Produces:
  - `GENRES: readonly Genre[]`, where `type Genre = { slug: string; label: string; topic: string }`
  - `genreBySlug(slug): Genre | undefined`
  - `genresFromBookshelves(shelves: string[]): Genre[]`
  - `type StoreSort = 'popular' | 'newest' | 'oldest'`
  - `type StoreQuery = { q: string; genre: string | null; subject: string | null; langs: string[]; from: number | null; to: number | null; sort: StoreSort }`
  - `DEFAULT_QUERY: StoreQuery`
  - `parseStoreQuery(params: URLSearchParams): StoreQuery | null`
  - `storeQueryString(q: StoreQuery): string` (`''` for the default)
  - `isDefaultQuery(q: StoreQuery): boolean`
  - `toGutendexParams(q: StoreQuery, page: number): URLSearchParams`
  - `ERA_PICKS: { label: string; from: number | null; to: number | null }[]`
  - `searchCatalog(params: URLSearchParams, page: number): Promise<GutenbergSearch>`
  - `cachedCatalog(q: StoreQuery, page: number): Promise<GutenbergSearch>`
  - `type StoreBook = GutenbergBook & { people: { name: string; years: string | null }[]; translators: string[]; languages: string[]; summary: string | null; subjects: string[]; genres: Genre[] }`
  - `lookupStoreBook(id: number): Promise<StoreBook | null>`

- [ ] **Step 1: Write the failing test** (`lib/gutenberg/__tests__/store-query.test.ts`)

```ts
import { describe, it, expect } from 'vitest'
import { DEFAULT_QUERY, parseStoreQuery, storeQueryString, toGutendexParams } from '../store-query'

const p = (s: string) => parseStoreQuery(new URLSearchParams(s))

describe('the Store query', () => {
  it('turns every filter into the Gutendex parameter that does it', () => {
    const q = p('q=Sherlock Holmes&genre=crime-mystery&lang=en,fr&from=-500&to=1900&sort=newest')!
    const g = toGutendexParams(q, 2)
    expect(Object.fromEntries(g)).toEqual({
      search: 'sherlock holmes',
      topic: 'Category: Crime, Thrillers and Mystery',
      languages: 'en,fr',
      author_year_start: '-500',
      author_year_end: '1900',
      sort: 'descending',
      copyright: 'false',
      mime_type: 'application/epub+zip',
      page: '2',
    })
    // And back to the same URL, so Back and shared links land on it.
    expect(p(storeQueryString(q))).toEqual(q)
  })

  it('reads an absent language as English and "any" as every language', () => {
    expect(p('')).toEqual(DEFAULT_QUERY)
    expect(DEFAULT_QUERY.langs).toEqual(['en'])
    expect(p('lang=any')!.langs).toEqual([])
    expect(toGutendexParams(p('lang=any')!, 1).has('languages')).toBe(false)
  })

  it('takes a subject in place of a genre, never both', () => {
    const q = p('subject=Detective and mystery stories')!
    expect(toGutendexParams(q, 1).get('topic')).toBe('Detective and mystery stories')
    expect(p('genre=poetry&subject=Whales')).toBeNull()
  })

  it('refuses what it cannot honour rather than guessing', () => {
    expect(p('lang=xx')).toBeNull() // not a language the Store offers
    expect(p('genre=not-a-genre')).toBeNull()
    expect(p('from=1900&to=1800')).toBeNull() // backwards
    expect(p('from=-9999')).toBeNull() // out of range
    expect(p(`q=${'a'.repeat(101)}`)).toBeNull()
    expect(p('sort=title')).toBeNull() // Gutendex cannot sort A-Z
  })
})
```

- [ ] **Step 2: Run it.** `npx vitest run lib/gutenberg/__tests__/store-query.test.ts`. Expected: FAIL, the module is not found.

- [ ] **Step 3: Write `lib/gutenberg/genres.ts`**

```ts
/**
 * The catalogue's genres: Project Gutenberg's "Category: …" bookshelves,
 * which Gutendex matches with `topic` (a case-insensitive substring of a
 * bookshelf or subject). Ordered by size (local catalogue, 2026-10-14).
 * The Store shows the first eight and folds the rest.
 */
export type Genre = { slug: string; label: string; topic: string }

const g = (slug: string, label: string, category: string): Genre => ({ slug, label, topic: `Category: ${category}` })

export const GENRES: readonly Genre[] = [
  g('novels', 'Novels', 'Novels'),
  g('adventure', 'Adventure', 'Adventure'),
  g('children', 'Children & young adult', 'Children & Young Adult Reading'),
  g('crime-mystery', 'Crime & mystery', 'Crime, Thrillers and Mystery'),
  g('sci-fi-fantasy', 'Science fiction & fantasy', 'Science-Fiction & Fantasy'),
  g('romance', 'Romance', 'Romance'),
  g('poetry', 'Poetry', 'Poetry'),
  g('philosophy', 'Philosophy & ethics', 'Philosophy & Ethics'),
  g('historical-novels', 'Historical novels', 'Historical Novels'),
  g('short-stories', 'Short stories', 'Short Stories'),
  g('humour', 'Humour', 'Humour'),
  g('classics', 'Classics of literature', 'Classics of Literature'),
  g('biographies', 'Biographies', 'Biographies'),
  g('plays', 'Plays & drama', 'Plays/Films/Dramas'),
  g('mythology', 'Mythology & folklore', 'Mythology, Legends & Folklore'),
  g('essays', 'Essays, letters & speeches', 'Essays, Letters & Speeches'),
  g('religion', 'Religion & spirituality', 'Religion/Spirituality'),
  g('travel', 'Travel writing', 'Travel Writing'),
  g('british-literature', 'British literature', 'British Literature'),
  g('american-literature', 'American literature', 'American Literature'),
  g('french-literature', 'French literature', 'French Literature'),
  g('german-literature', 'German literature', 'German Literature'),
  g('russian-literature', 'Russian literature', 'Russian Literature'),
  g('history-modern', 'Modern history', 'History - Modern (1750+)'),
  g('history-american', 'American history', 'History - American'),
  g('history-european', 'European history', 'History - European'),
  g('history-british', 'British history', 'History - British'),
  g('history-ancient', 'Ancient history', 'History - Ancient'),
  g('history-medieval', 'Medieval history', 'History - Medieval/Middle Ages'),
  g('history-warfare', 'Military history', 'History - Warfare'),
  g('nature', 'Nature, gardening & animals', 'Nature/Gardening/Animals'),
  g('art', 'Art', 'Art'),
  g('music', 'Music', 'Music'),
  g('architecture', 'Architecture', 'Architecture'),
  g('science-biology', 'Biology', 'Science - Biology'),
  g('science-physics', 'Physics', 'Science - Physics'),
  g('engineering', 'Engineering & technology', 'Engineering & Technology'),
  g('health', 'Health & medicine', 'Health & Medicine'),
  g('psychology', 'Psychology', 'Psychiatry/Psychology'),
  g('politics', 'Politics', 'Politics'),
  g('law', 'Law & criminology', 'Law & Criminology'),
  g('sociology', 'Sociology', 'Sociology'),
  g('education', 'Teaching & education', 'Teaching & Education'),
  g('archaeology', 'Archaeology & anthropology', 'Archaeology & Anthropology'),
  g('how-to', 'How-to', 'How To ...'),
  g('cooking', 'Cooking & drinking', 'Cooking & Drinking'),
  g('sports', 'Sports & hobbies', 'Sports/Hobbies'),
  g('journals', 'Journals & diaries', 'Journals'),
  g('reference', 'Reference', 'Encyclopedias/Dictionaries/Reference'),
]

const BY_SLUG = new Map(GENRES.map((genre) => [genre.slug, genre]))
const BY_TOPIC = new Map(GENRES.map((genre) => [genre.topic, genre]))

export function genreBySlug(slug: string): Genre | undefined {
  return BY_SLUG.get(slug)
}

/** The genres a book's bookshelves name, in the list's order. */
export function genresFromBookshelves(shelves: string[]): Genre[] {
  const found = new Set(shelves.map((s) => BY_TOPIC.get(s)).filter((x): x is Genre => x !== undefined))
  return GENRES.filter((genre) => found.has(genre))
}
```

- [ ] **Step 4: Write `lib/gutenberg/store-query.ts`**

```ts
import { genreBySlug } from './genres'
import { GUTENBERG_LANGUAGES } from './languages'

/**
 * What the Store is showing, as the URL says it. One parser and one
 * translation, shared by the server pages, "Load more" and
 * /api/store/search, so the three can never disagree about what a filter
 * means. Everything maps onto a Gutendex /books parameter (spec §3).
 */
export type StoreSort = 'popular' | 'newest' | 'oldest'

export type StoreQuery = {
  q: string
  /** A slug from GENRES, or null. Exclusive with `subject`: Gutendex takes one `topic`. */
  genre: string | null
  subject: string | null
  /** Two-letter codes; empty means every language. */
  langs: string[]
  /** An author alive in [from, to]; negative years are BCE. */
  from: number | null
  to: number | null
  sort: StoreSort
}

export const DEFAULT_QUERY: StoreQuery = {
  q: '',
  genre: null,
  subject: null,
  langs: ['en'],
  from: null,
  to: null,
  sort: 'popular',
}

const MAX_QUERY = 100
const MAX_SUBJECT = 200
const MIN_YEAR = -3000
const MAX_YEAR = 2100
const LANGS = new Set<string>(GUTENBERG_LANGUAGES.map((l) => l.code).filter(Boolean))
const SORTS = new Set<StoreSort>(['popular', 'newest', 'oldest'])
const GUTENDEX_SORT: Record<StoreSort, string> = { popular: 'popular', newest: 'descending', oldest: 'ascending' }

export const ERA_PICKS: { label: string; from: number | null; to: number | null }[] = [
  { label: 'Ancient', from: null, to: 500 },
  { label: 'Medieval', from: 500, to: 1500 },
  { label: '1500–1800', from: 1500, to: 1800 },
  { label: '1800s', from: 1800, to: 1899 },
  { label: '1900s', from: 1900, to: 1999 },
]

function year(raw: string | null): number | null | undefined {
  if (raw === null || raw === '') return null
  const n = Number(raw)
  if (!Number.isInteger(n) || n < MIN_YEAR || n > MAX_YEAR) return undefined
  return n
}

/** Null when the URL asks for something the Store cannot honour, so the API answers 400 and the page falls back to the default. */
export function parseStoreQuery(params: URLSearchParams): StoreQuery | null {
  const q = (params.get('q') ?? '').replace(/\s+/g, ' ').trim()
  if (q.length > MAX_QUERY) return null

  const genre = params.get('genre') || null
  if (genre !== null && !genreBySlug(genre)) return null
  const subject = (params.get('subject') ?? '').trim() || null
  if (subject !== null && subject.length > MAX_SUBJECT) return null
  if (genre && subject) return null

  const langRaw = params.get('lang')
  const langs =
    langRaw === null ? ['en'] : langRaw === 'any' || langRaw === '' ? [] : langRaw.toLowerCase().split(',')
  if (langs.some((l) => !LANGS.has(l))) return null

  const from = year(params.get('from'))
  const to = year(params.get('to'))
  if (from === undefined || to === undefined) return null
  if (from !== null && to !== null && from > to) return null

  const sort = (params.get('sort') ?? 'popular') as StoreSort
  if (!SORTS.has(sort)) return null

  return { q, genre, subject, langs: [...new Set(langs)], from, to, sort }
}

export function isDefaultQuery(q: StoreQuery): boolean {
  return storeQueryString(q) === ''
}

/** The query string for a StoreQuery, leaving out whatever is default. */
export function storeQueryString(q: StoreQuery): string {
  const out = new URLSearchParams()
  if (q.q) out.set('q', q.q)
  if (q.genre) out.set('genre', q.genre)
  if (q.subject) out.set('subject', q.subject)
  const langs = q.langs.join(',')
  if (langs !== 'en') out.set('lang', langs === '' ? 'any' : langs)
  if (q.from !== null) out.set('from', String(q.from))
  if (q.to !== null) out.set('to', String(q.to))
  if (q.sort !== 'popular') out.set('sort', q.sort)
  return out.toString()
}

export function toGutendexParams(q: StoreQuery, page: number): URLSearchParams {
  const out = new URLSearchParams()
  if (q.q) out.set('search', q.q.toLowerCase())
  const topic = q.subject ?? (q.genre ? genreBySlug(q.genre)!.topic : null)
  if (topic) out.set('topic', topic)
  if (q.langs.length > 0) out.set('languages', q.langs.join(','))
  if (q.from !== null) out.set('author_year_start', String(q.from))
  if (q.to !== null) out.set('author_year_end', String(q.to))
  out.set('sort', GUTENDEX_SORT[q.sort])
  // Public domain in the US, and with an EPUB: every result can be added.
  out.set('copyright', 'false')
  out.set('mime_type', 'application/epub+zip')
  if (page > 1) out.set('page', String(page))
  return out
}
```

Check `lib/gutenberg/languages.ts` for an `''` (any) entry. The `.filter(Boolean)` drops it if present.

- [ ] **Step 5: Run the test again.** Expected: PASS, 4/4.

- [ ] **Step 6: Extend `lib/gutenberg/gutendex.ts`**

- Widen `RawBook`:

```ts
type RawBook = {
  id?: unknown
  title?: unknown
  authors?: unknown
  translators?: unknown
  summaries?: unknown
  subjects?: unknown
  bookshelves?: unknown
  languages?: unknown
  copyright?: unknown
  download_count?: unknown
  formats?: unknown
}
```

- Add `searchCatalog`. It takes already-built parameters, so the Store's translation is the only one. Then reduce `searchGutendex` to a call into it, so today's dialog keeps working until PR B removes it:

```ts
export async function searchCatalog(params: URLSearchParams, page: number): Promise<GutenbergSearch> {
  const { status, body } = await gutendexJson(`/books/?${params.toString()}`)
  // A page past the last one is a 404 from Gutendex: nothing more to show.
  if (status === 404) return { results: [], page, hasMore: false, count: 0 }
  const data = body as { count?: unknown; next?: unknown; results?: unknown } | null
  if (!data || !Array.isArray(data.results)) throw new GutendexError('Gutendex answered an unexpected shape')
  return {
    results: data.results.map((r) => trimBook(r as RawBook)).filter((b): b is GutenbergBook => b !== null),
    page,
    hasMore: typeof data.next === 'string',
    count: typeof data.count === 'number' ? data.count : 0,
  }
}

export async function searchGutendex(opts: { query: string; page: number; language: string }): Promise<GutenbergSearch> {
  const params = new URLSearchParams()
  if (opts.query) params.set('search', opts.query)
  if (opts.language) params.set('languages', opts.language)
  params.set('copyright', 'false')
  params.set('mime_type', EPUB_MIME)
  if (opts.page > 1) params.set('page', String(opts.page))
  return searchCatalog(params, opts.page)
}
```

- Add `StoreBook` and `lookupStoreBook` (import `genresFromBookshelves` and `Genre` from `./genres`):

```ts
export type StoreBook = GutenbergBook & {
  /** Authors with their years, for "Arthur Conan Doyle, 1859–1930". */
  people: { name: string; years: string | null }[]
  translators: string[]
  languages: string[]
  /** The first summary, as Gutendex gives it. */
  summary: string | null
  subjects: string[]
  genres: Genre[]
}

function strings(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((s): s is string => typeof s === 'string' && s.trim() !== '') : []
}

function people(raw: unknown): { name: string; years: string | null }[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((p) => {
    if (!p || typeof p !== 'object') return []
    const { name, birth_year: b, death_year: d } = p as { name?: unknown; birth_year?: unknown; death_year?: unknown }
    if (typeof name !== 'string' || !name.trim()) return []
    const y = (n: unknown) => (typeof n === 'number' ? (n < 0 ? `${-n} BC` : String(n)) : '?')
    const years = typeof b === 'number' || typeof d === 'number' ? `${y(b)}–${y(d)}` : null
    return [{ name: readableName(name), years }]
  })
}

/** One book for its Store page, or null when the Store would not list it (spec §4.3). */
export async function lookupStoreBook(id: number): Promise<StoreBook | null> {
  const { status, body } = await gutendexJson(`/books/${id}/`)
  if (status === 404 || !body || typeof body !== 'object') return null
  const raw = body as RawBook
  if (raw.id !== id) return null
  const base = trimBook(raw)
  if (!base) return null
  return {
    ...base,
    people: people(raw.authors),
    translators: people(raw.translators).map((t) => t.name),
    languages: strings(raw.languages),
    summary: strings(raw.summaries)[0] ?? null,
    subjects: strings(raw.subjects),
    genres: genresFromBookshelves(strings(raw.bookshelves)),
  }
}
```

- [ ] **Step 7: Generalise the cache in `lib/gutenberg/search.ts`.** Keep `parseSearchParams` and `cachedSearch`, which the old dialog route still uses. Add `cachedCatalog`, keyed on the exact Gutendex parameter string, through the same `cache` Map:

```ts
import { searchCatalog } from '@/lib/gutenberg/gutendex'
import { toGutendexParams, type StoreQuery } from '@/lib/gutenberg/store-query'

export async function cachedCatalog(q: StoreQuery, page: number): Promise<GutenbergSearch> {
  const params = toGutendexParams(q, page)
  const key = `catalog:${params.toString()}`
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value
  const value = await searchCatalog(params, page)
  if (cache.size >= MAX_ENTRIES) cache.delete(cache.keys().next().value as string)
  cache.set(key, { at: Date.now(), value })
  return value
}
```

- [ ] **Step 8: Typecheck and commit.** Run `npm run typecheck` (exit 0). Then:
  `git add lib/gutenberg && git commit -m "feat: the store's query model, and gutendex for all it offers"`.

---

### Task 2: Record where a book came from, and the Want to read table

**Files:**
- Modify: `lib/db/schema.ts` (`books.gutenbergId` and an index; new `wantToRead`)
- Create: `drizzle/0028_*.sql` (generated)
- Modify: `lib/api/validation.ts` (`parseCreateBookBody`: optional `gutenbergId`)
- Modify: `lib/pipeline/ingest.ts` (`createBook`: store it, clear the Want to read row)
- Modify: `lib/upload/client.ts` (`uploadBook(file, onStage, meta?)`)
- Modify: `lib/gutenberg/download-manager.ts` (`AddToLibrary` gets `meta`; the call passes `{ gutenbergId: entry.pub.id }`)
- Test: `lib/library/__tests__/want-to-read.test.ts` (created here, extended in Task 3)

**Interfaces:**
- Produces:
  - `books.gutenbergId: number | null`
  - table `wantToRead { userId, gutenbergId, title, author, createdAt }`
  - `createBook(userId, { …, gutenbergId?: number | null })`
  - `uploadBook(file, onStage, meta?: { gutenbergId?: number })`

- [ ] **Step 1: Schema.** In `lib/db/schema.ts`:
  - Add the column inside `books`, after `audioDeviceLabel`:

    ```ts
    /** Project Gutenberg's book number, when the book was added from the Store; null for uploads. */
    gutenbergId: integer('gutenberg_id'),
    ```

  - Add `index('books_user_gutenberg_idx').on(t.userId, t.gutenbergId)` to the books table's extras array. If the table has no extras callback yet, add `(t) => [ … ]` as its third argument.
  - Add the table after `books`:

```ts
/** Store books a reader saved to read later. Not downloaded; one row per account per book. */
export const wantToRead = pgTable(
  'want_to_read',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    gutenbergId: integer('gutenberg_id').notNull(),
    /** Copied from Gutendex when saved, so the list renders without it. */
    title: text('title').notNull(),
    author: text('author'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.gutenbergId] })],
)
```

  Make sure `integer` and `index` are imported from `drizzle-orm/pg-core`.

- [ ] **Step 2: Generate and apply.**
  - `npm run db:generate`. Expected: `drizzle/0028_<name>.sql`, containing only `ADD COLUMN`, `CREATE INDEX` and `CREATE TABLE`. If it prompts about a rename, answer "create column".
  - Then apply to both databases:
    - `npm run db:migrate`
    - `DATABASE_URL="$DATABASE_URL_TEST" npm run db:migrate`
  - Both must exit 0.

- [ ] **Step 3: Write the failing test** (`lib/library/__tests__/want-to-read.test.ts`)

```ts
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { and, eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { books, users, wantToRead } from '@/lib/db/schema'
import { createBook } from '@/lib/pipeline/ingest'

const USER = 'wtr-user'
const OTHER = 'wtr-other'

beforeAll(async () => {
  await db.insert(users).values([
    { id: USER, email: 'wtr-user@test.local' },
    { id: OTHER, email: 'wtr-other@test.local' },
  ])
})

afterAll(async () => {
  await db.delete(users).where(eq(users.id, USER))
  await db.delete(users).where(eq(users.id, OTHER))
})

describe('a book added from the Store', () => {
  it('remembers its Gutenberg number and leaves Want to read', async () => {
    await db.insert(wantToRead).values([
      { userId: USER, gutenbergId: 1661, title: 'The Adventures of Sherlock Holmes', author: 'Arthur Conan Doyle' },
      { userId: OTHER, gutenbergId: 1661, title: 'The Adventures of Sherlock Holmes', author: 'Arthur Conan Doyle' },
    ])
    const { id } = await createBook(USER, { title: 'The Adventures of Sherlock Holmes', author: 'Arthur Conan Doyle', sourceFilename: 'x.epub', gutenbergId: 1661 })

    const [book] = await db.select().from(books).where(eq(books.id, id))
    expect(book.gutenbergId).toBe(1661)
    const mine = await db.select().from(wantToRead).where(and(eq(wantToRead.userId, USER), eq(wantToRead.gutenbergId, 1661)))
    expect(mine).toHaveLength(0)
    // Another reader's list is theirs.
    const theirs = await db.select().from(wantToRead).where(eq(wantToRead.userId, OTHER))
    expect(theirs).toHaveLength(1)
  })
})
```

- [ ] **Step 4: Run it.** `npx vitest run lib/library/__tests__/want-to-read.test.ts`. Expected: FAIL, with a type error on `gutenbergId`, or `book.gutenbergId` being null.

- [ ] **Step 5: Implement.**
  - **`parseCreateBookBody`:** add `gutenbergId: number | null` to the return type, and:

```ts
  // Optional: set only by the Store's add. Not a security boundary - it
  // labels the reader's own book, so the Store can show "In your Library".
  let gutenbergId: number | null = null
  if (raw.gutenbergId !== undefined && raw.gutenbergId !== null) {
    if (typeof raw.gutenbergId !== 'number' || !Number.isInteger(raw.gutenbergId) || raw.gutenbergId <= 0) {
      throw new ValidationError('gutenbergId must be a positive integer')
    }
    gutenbergId = raw.gutenbergId
  }
```

    Return it alongside the rest.
  - **`createBook`:**
    - add `gutenbergId?: number | null` to `input`;
    - include `gutenbergId: input.gutenbergId ?? null` in the `books` insert;
    - after the insert:

```ts
    if (input.gutenbergId) {
      await db
        .delete(wantToRead)
        .where(and(eq(wantToRead.userId, userId), eq(wantToRead.gutenbergId, input.gutenbergId)))
    }
```

  - **`uploadBook` / `performUpload`:** add `meta: { gutenbergId?: number } = {}` and spread `...(meta.gutenbergId ? { gutenbergId: meta.gutenbergId } : {})` into the `/api/books` POST body.
  - **`download-manager.ts`:**
    - change `AddToLibrary` to `(file, onStage, meta: { gutenbergId: number }) => Promise<…>`;
    - the call at `addToLibrary(entry.file, …)` passes `{ gutenbergId: entry.pub.id }`;
    - `downloads.ts`'s `addToLibrary: uploadBook` keeps type-checking unchanged;
    - in `lib/gutenberg/__tests__/download-manager.test.ts`, any fake `addToLibrary` only needs to accept the third argument.

- [ ] **Step 6: Run the test again.** Expected: PASS. Run `npm run typecheck` (exit 0).

- [ ] **Step 7: Commit.** `git add lib drizzle && git commit -m "feat: remember which Gutenberg book a library book came from"`

---

### Task 3: Want to read, and the Store's search route

**Files:**
- Create: `lib/library/want-to-read.ts`
- Create: `app/api/want-to-read/[gutenbergId]/route.ts`
- Create: `app/api/store/search/route.ts`
- Test: `lib/library/__tests__/want-to-read.test.ts` (extend)

**Interfaces:**
- Consumes: `lookupStoreBook` (Task 1), `wantToRead` (Task 2), `NotFoundError` from `lib/pipeline/ingest`.
- Produces:
  - `saveWantToRead(userId: string, gutenbergId: number): Promise<void>`. It throws `NotFoundError` when Gutendex won't serve the book.
  - `removeWantToRead(userId: string, gutenbergId: number): Promise<void>`. It throws `NotFoundError` when the row is not this account's.
  - `listWantToRead(userId: string): Promise<{ gutenbergId: number; title: string; author: string | null; createdAt: Date }[]>`, newest first.
  - `savedIds(userId: string): Promise<Set<number>>`
  - `libraryGutenbergIds(userId: string): Promise<Map<number, string>>`, mapping Gutenberg id to book id.

- [ ] **Step 1: Write the failing test.** Append to `want-to-read.test.ts`:

```ts
import { vi } from 'vitest'
vi.mock('@/lib/gutenberg/gutendex', async (orig) => ({
  ...(await orig<typeof import('@/lib/gutenberg/gutendex')>()),
  lookupStoreBook: vi.fn(async (id: number) =>
    id === 84 ? { id: 84, title: 'Frankenstein', authors: ['Mary Wollstonecraft Shelley'] } : null,
  ),
}))
import { listWantToRead, removeWantToRead, saveWantToRead } from '@/lib/library/want-to-read'
import { NotFoundError } from '@/lib/pipeline/ingest'

describe('Want to read', () => {
  it('belongs to one account: another cannot remove it, and an unknown book is not saved', async () => {
    await saveWantToRead(USER, 84)
    await saveWantToRead(USER, 84) // twice is once
    expect((await listWantToRead(USER)).map((b) => [b.gutenbergId, b.title])).toEqual([[84, 'Frankenstein']])

    await expect(removeWantToRead(OTHER, 84)).rejects.toBeInstanceOf(NotFoundError)
    expect(await listWantToRead(USER)).toHaveLength(1)

    await expect(saveWantToRead(USER, 999999)).rejects.toBeInstanceOf(NotFoundError)
    await removeWantToRead(USER, 84)
    expect(await listWantToRead(USER)).toHaveLength(0)
  })
})
```

Put the `vi.mock` and imports at the top of the file with the others. Vitest hoists `vi.mock`.

- [ ] **Step 2: Run it.** Expected: FAIL, the module `@/lib/library/want-to-read` is not found.

- [ ] **Step 3: Write `lib/library/want-to-read.ts`**

```ts
import { and, desc, eq, isNotNull } from 'drizzle-orm'
import { db } from '@/lib/db'
import { books, wantToRead } from '@/lib/db/schema'
import { lookupStoreBook } from '@/lib/gutenberg/gutendex'
import { NotFoundError } from '@/lib/pipeline/ingest'

/**
 * Saves a Store book for later. The title and author come from Gutendex
 * here, never from the request: a client could otherwise put anything on
 * the reader's list. A book the Store would not list is not found.
 */
export async function saveWantToRead(userId: string, gutenbergId: number): Promise<void> {
  const book = await lookupStoreBook(gutenbergId)
  if (!book) throw new NotFoundError('book')
  await db
    .insert(wantToRead)
    .values({ userId, gutenbergId, title: book.title, author: book.authors[0] ?? null })
    .onConflictDoNothing()
}

export async function removeWantToRead(userId: string, gutenbergId: number): Promise<void> {
  const gone = await db
    .delete(wantToRead)
    .where(and(eq(wantToRead.userId, userId), eq(wantToRead.gutenbergId, gutenbergId)))
    .returning({ id: wantToRead.gutenbergId })
  if (gone.length === 0) throw new NotFoundError('book')
}

export async function listWantToRead(userId: string) {
  return db
    .select({ gutenbergId: wantToRead.gutenbergId, title: wantToRead.title, author: wantToRead.author, createdAt: wantToRead.createdAt })
    .from(wantToRead)
    .where(eq(wantToRead.userId, userId))
    .orderBy(desc(wantToRead.createdAt))
}

export async function savedIds(userId: string): Promise<Set<number>> {
  const rows = await db.select({ id: wantToRead.gutenbergId }).from(wantToRead).where(eq(wantToRead.userId, userId))
  return new Set(rows.map((r) => r.id))
}

/** Gutenberg number -> this reader's book id, for "In your Library". */
export async function libraryGutenbergIds(userId: string): Promise<Map<number, string>> {
  const rows = await db
    .select({ gutenbergId: books.gutenbergId, id: books.id })
    .from(books)
    .where(and(eq(books.userId, userId), isNotNull(books.gutenbergId)))
  return new Map(rows.map((r) => [r.gutenbergId as number, r.id]))
}
```

Check the signature of `NotFoundError` in `lib/pipeline/ingest.ts` and match it. If its constructor takes no argument, call `new NotFoundError()`.

- [ ] **Step 4: Run the test again.** Expected: PASS, 2/2.

- [ ] **Step 5: Write the routes.** Follow the guard style of `app/api/gutenberg/search/route.ts`: `withRoute`, then `requireUserId` with the 401/500 split.

`app/api/want-to-read/[gutenbergId]/route.ts`:

```ts
import { NextResponse } from 'next/server'
import { requireUserId } from '@/lib/auth'
import { isUnauthorized } from '@/lib/api/validation'
import { withRoute } from '@/lib/api/with-route'
import { GutendexError } from '@/lib/gutenberg/gutendex'
import { NotFoundError } from '@/lib/pipeline/ingest'
import { removeWantToRead, saveWantToRead } from '@/lib/library/want-to-read'

type Ctx = { params: Promise<{ gutenbergId: string }> }

async function handle(request: Request, ctx: Ctx, act: (userId: string, id: number) => Promise<void>) {
  let userId: string
  try {
    userId = await requireUserId()
  } catch (err) {
    if (isUnauthorized(err)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    return NextResponse.json({ error: 'Authentication check failed' }, { status: 500 })
  }
  const id = Number((await ctx.params).gutenbergId)
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  try {
    await act(userId, id)
    return new NextResponse(null, { status: 204 })
  } catch (err) {
    if (err instanceof NotFoundError) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    if (err instanceof GutendexError) return NextResponse.json({ error: 'The Store is unavailable right now' }, { status: 502 })
    throw err
  }
}

export const PUT = withRoute('wantToRead.save', (request: Request, ctx: Ctx) => handle(request, ctx, saveWantToRead), { limit: 'gutenberg' })
export const DELETE = withRoute('wantToRead.remove', (request: Request, ctx: Ctx) => handle(request, ctx, removeWantToRead))
```

`app/api/store/search/route.ts`:

```ts
import { NextResponse } from 'next/server'
import { requireUserId } from '@/lib/auth'
import { isUnauthorized } from '@/lib/api/validation'
import { withRoute } from '@/lib/api/with-route'
import { GutendexError } from '@/lib/gutenberg/gutendex'
import { cachedCatalog } from '@/lib/gutenberg/search'
import { parseStoreQuery } from '@/lib/gutenberg/store-query'

/** GET /api/store/search?<StoreQuery>&page= : the Store's "Load more" and filter changes. */
export const GET = withRoute(
  'store.search',
  async (request: Request, _ctx: unknown, log) => {
    try {
      await requireUserId()
    } catch (err) {
      if (isUnauthorized(err)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
      return NextResponse.json({ error: 'Authentication check failed' }, { status: 500 })
    }
    const url = new URL(request.url)
    const query = parseStoreQuery(url.searchParams)
    const page = Number(url.searchParams.get('page') ?? '1')
    if (!query || !Number.isInteger(page) || page < 1 || page > 500) {
      return NextResponse.json({ error: 'Invalid search' }, { status: 400 })
    }
    try {
      return NextResponse.json(await cachedCatalog(query, page))
    } catch (err) {
      if (!(err instanceof GutendexError)) throw err
      log.log({ level: 'warn', event: 'store.search.unavailable', msg: err.message })
      return NextResponse.json({ error: 'The Store is unavailable right now', code: 'unavailable' }, { status: 502 })
    }
  },
  { limit: 'gutenberg' },
)
```

If `withRoute`'s handler type differs, copy the exact signature from `app/api/gutenberg/search/route.ts`.

- [ ] **Step 6: Typecheck, and the auth-coverage test.** `npm run typecheck` and `npx vitest run app/__tests__/auth-coverage.test.ts`. Both exit 0.

- [ ] **Step 7: Commit.** `git add lib/library app/api && git commit -m "feat: want to read, and the store's search route"`

---

### Task 4: `/store`: shelves, the filter column, results

**Files:**
- Create: `app/store/page.tsx`, `app/store/loading.tsx`
- Create: `components/store/StoreFilters.tsx` (client; the side column, and the phone sheet)
- Create: `components/store/StoreShelf.tsx` (server; one horizontal row, fetched on its own)
- Create: `components/store/StoreResults.tsx` (client; the grid, count, chips and Load more)
- Create: `components/store/StoreCover.tsx` (client; cover, ✓ badge, bookmark toggle, link)
- Create: `components/store/StoreUnavailable.tsx`
- Create: `components/chrome/LibraryStoreTabs.tsx`
- Modify: `app/library/page.tsx` (render `<LibraryStoreTabs active="library" />` in its `TopBand` children)

**Interfaces:**
- Consumes:
  - `parseStoreQuery`, `DEFAULT_QUERY`, `isDefaultQuery`, `storeQueryString`, `ERA_PICKS`, `GENRES`, `genreBySlug`
  - `cachedCatalog`
  - `savedIds`, `libraryGutenbergIds`
- Produces:
  - `StoreCover` props: `{ book: GutenbergBook; inLibrary: string | null; saved: boolean }`
  - `LibraryStoreTabs` props: `{ active: 'library' | 'store' }`

- [ ] **Step 1: `LibraryStoreTabs`.** Two links styled like the reader's PILL buttons: Library (`/library`) and Store (`/store`). The active one has `aria-current="page"` and the filled style, `bg-ink text-ground`.

- [ ] **Step 2: `app/store/page.tsx`** (server):

```tsx
export const dynamic = 'force-dynamic'

export default async function StorePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const userId = await requireUserIdOrRedirect()
  const raw = new URLSearchParams()
  for (const [k, v] of Object.entries(await searchParams)) if (typeof v === 'string') raw.set(k, v)
  // A URL the Store cannot honour falls back to the default, not an error page.
  const query = parseStoreQuery(raw) ?? DEFAULT_QUERY
  const [inLibrary, saved] = await Promise.all([libraryGutenbergIds(userId), savedIds(userId)])
  // Plain objects cross the server/client line; Maps and Sets do not.
  const owned = Object.fromEntries(inLibrary)
  const savedList = [...saved]
  …
}
```

Render, inside `TopBand title="Store"` with `<LibraryStoreTabs active="store" />`:
- **Wide screens:** a grid `md:grid-cols-[14rem_1fr]`.
  - Left: `<StoreFilters query={query} />`.
  - Right: when `isDefaultQuery(query)`, eight `<Suspense fallback={<ShelfSkeleton/>}><StoreShelf … /></Suspense>`. Otherwise `<StoreResults query={query} first={await cachedCatalog(query, 1)} owned={owned} saved={savedList} />`.
- **The shelves**, in spec §4.2's order:
  - Most read: `{ ...query, sort: 'popular' }`;
  - Newly added: `{ ...query, sort: 'newest' }`;
  - then `crime-mystery`, `sci-fi-fantasy`, `adventure`, `romance`, `philosophy`, `poetry`, each as `{ ...query, genre: slug }`.

  `query` carries the selected languages, so every shelf respects them. "See all" links to `/store?${storeQueryString(shelfQuery)}`.
- **Errors:** wrap `cachedCatalog` calls in a try. A `GutendexError` renders `<StoreUnavailable />` ("The Store is unavailable right now. Your Library is unaffected." and a Try again link to the same URL).

- [ ] **Step 3: `StoreShelf`** (async server component, props `{ title, query, owned, saved }`):
  - It awaits `cachedCatalog(query, 1)` and shows the first 12 as a horizontal row of `StoreCover`: `flex gap-4 overflow-x-auto snap-x`, covers `w-28 sm:w-32`.
  - The heading is the title, with a "See all" link.
  - A `GutendexError` renders a one-line "This shelf could not load." instead of throwing, so the rest of the page stands.

- [ ] **Step 4: `StoreFilters`** (client):
  - It reads the current query from props and changes it with `router.push('/store?' + storeQueryString(next))`. A new query resets any loaded pages.
  - **Search box:** an input with a 400ms debounce, `aria-label="Search titles and authors"`. Enter submits at once.
  - **Genre:** a radiogroup of the first eight `GENRES`, plus "More genres", which shows the rest. Choosing one clears `subject`. An active `subject` shows as a first, selected row: "Subject: {subject}", with ✕.
  - **Language:** checkboxes from `GUTENBERG_LANGUAGES`, plus "Any language". Unchecking the last one means any.
  - **Author's era:** the `ERA_PICKS` as pills; two number inputs (From, To) with a BC/AD select each; Apply.
  - **Sort:** radios for Most read, Newest added, Oldest added.
  - **Clear all**, shown when `!isDefaultQuery`.
  - **On a phone (below md):** the column is hidden, and a "Filters · N" button opens it in `<Sheet anchor="bottom">` (`components/chrome/Sheet`). N counts the non-default filters.

- [ ] **Step 5: `StoreResults`** (client, props `{ query, first: GutenbergSearch, owned, saved }`):
  - The count line, `${first.count.toLocaleString()} books`.
  - The active filters as removable chips: each chip pushes the query without that filter.
  - A grid `grid-cols-2 sm:grid-cols-3 lg:grid-cols-5` of `StoreCover`.
  - **Load more** fetches `/api/store/search?${storeQueryString(query)}&page=${n}`, appends results, de-duplicates by id, and keeps `hasMore`. A failure shows "Could not load more. Try again." on the button.
  - **No results:** "No books match "{q}"" (or "No books match these filters"), with Clear all.

- [ ] **Step 6: `StoreCover`** (client):
  - A `Link` to `/store/book/${book.id}` wrapping the cover. Use `book.coverUrl`, or a typographic placeholder with the title on `bg-ground-sunk`. Then the title (2 lines max) and the first author.
  - When `inLibrary` is set, a "✓ In your Library" badge on the cover.
  - Otherwise a bookmark toggle button (Bookmark / BookmarkCheck from lucide), a **sibling** of the link, never inside it:
    - `aria-pressed={saved}`, `aria-label="Want to read"`;
    - optimistic `PUT`/`DELETE /api/want-to-read/${book.id}`;
    - on failure it reverts and shows a short `role="status"` note ("Could not save. Try again.").

- [ ] **Step 7: `app/store/loading.tsx`.** A skeleton of the filter column and two shelves, in the style of `app/library/loading.tsx`.

- [ ] **Step 8: Typecheck and commit.**
  - `npm run typecheck` and `npx vitest run app/__tests__/auth-coverage.test.ts`, both exit 0.
  - `git add app components && git commit -m "feat: the store - shelves, filters and results"`

---

### Task 5: `/store/book/[id]`

**Files:**
- Create: `app/store/book/[id]/page.tsx`
- Create: `components/store/AddToLibraryButton.tsx` (client)
- Create: `components/store/WantToReadToggle.tsx` (client; also used by `StoreCover`, so refactor its toggle to use this)

**Interfaces:**
- Consumes:
  - `lookupStoreBook`, `cachedCatalog`, `libraryGutenbergIds`, `savedIds`
  - `downloads()` and `useDownloads()` from `lib/gutenberg/downloads`
  - `StoreShelf` (Task 4)
- Produces:
  - `AddToLibraryButton` props: `{ id: number; title: string; inLibrary: string | null }`
  - `WantToReadToggle` props: `{ id: number; saved: boolean; variant: 'icon' | 'button' }`

- [ ] **Step 1: `AddToLibraryButton`:**
  - It reads `useDownloads()` and finds this book by id.
  - **States:**
    - `inLibrary` (from the server) or a download `added` / `duplicate`: a link styled as the primary button, "In your Library · Open", to `/books/${bookId}`. The book id comes from `inLibrary`, or `download.book.id`.
    - `queued`, `downloading`, `retrying`, `adding`: a disabled primary button showing "Adding… {percentOf(d)}%".
    - `failed`: the error text plus "Try again" (`downloads().retry(id)`).
    - Otherwise: "Add to Library" (`downloads().start({ id, title })`).
  - After `added`, call `router.refresh()`, so the server's `inLibrary` and saved state catch up.

- [ ] **Step 2: The page** (server):
  - `const id = Number((await params).id)`. When it isn't a positive integer, `notFound()`. `requireUserIdOrRedirect()` first.
  - `const book = await lookupStoreBook(id)`, inside a try:
    - a `GutendexError` renders `<StoreUnavailable />` in the page shell;
    - `null` → `notFound()`.
  - **Layout:** `TopBand title={book.title} eyebrow="Store"` with `LibraryStoreTabs`.
    - On md and up, two columns: the cover (`w-56`, with the shadow BookCard uses), then:
      - title in `font-text text-3xl`;
      - people: "{name}, {years}" each, linked to `/store?q=${surname}`;
      - "Translated by …" when there are translators;
      - languages;
      - downloads in words;
      - the actions: `AddToLibraryButton` and `WantToReadToggle variant="button"` (hidden when `inLibrary`).
    - **About this book:** the summary, in `max-w-[62ch]`.
    - **Genres:** links to `/store?genre=${slug}`.
    - **Subjects:** small links to `/store?subject=${encodeURIComponent(s)}`.
  - **Shelves** (Suspense, `StoreShelf`):
    - "More by {first author}": query `{ ...DEFAULT_QUERY, langs: [], q: book.authors[0] }`, with this book filtered out.
    - "More in {first genre}": `{ ...DEFAULT_QUERY, langs: [], genre: book.genres[0].slug }`, only when there is a genre.

    Give `StoreShelf` an optional `exclude?: number` prop for this.
  - On a phone the cover centres above the text, with the actions full width.

- [ ] **Step 3: Typecheck and commit.**
  - `npm run typecheck` and `npx vitest run app/__tests__/auth-coverage.test.ts`, both exit 0.
  - `git add app components && git commit -m "feat: a page for every book in the store"`

---

### Task 6: Verify and ship PR A

- [ ] **Step 1: Chrome on localhost.**
  - The dev server is on port 3000, and Gutendex runs locally (see memory `local-gutendex`; `GUTENDEX_URL=http://localhost:8081`).
  - **Desktop:**
    - `/store` shows eight shelves.
    - Search "holmes", then Genre "Crime & mystery", then add French, then era 1800s, then Newest added. The URL updates, and Back steps through it.
    - Load more.
    - Open a book: summary, genres and subjects are there, and a subject link filters the Store.
    - Want to read: on, reload, still on.
    - Add to Library: progress, then "In your Library · Open". Back in the Store the cover shows ✓.
  - **Phone width (390):** the Filters button opens the sheet, and the book page stacks.
  - **Gutendex stopped** (`~/.docker/bin/docker stop audiobook-gutendex`): `/store` shows the unavailable message, and `/library` still works. Start it again.
- [ ] **Step 2: RELEASES.md.** Add a line under a new "Unreleased" heading: "Migration `0028` adds `books.gutenberg_id` and the `want_to_read` table; additive, ignored by older releases."
- [ ] **Step 3: The full suite and `npm run build:verify` once.** Check both exit codes.
- [ ] **Step 4: Push and open the PR.**
  - Push, then open the PR "feat: a Store for Project Gutenberg books".
  - The body gives the problem, the decisions, and how it was verified.
  - Wait for CI with `gh run watch <id> --exit-status`, then read `gh pr view --json statusCheckRollup`.
  - Merge with `--merge`, and keep the branch.

---

# PR B: the Library

Branch `feat/library-organise` off `main` after PR A merges.

### Task 7: Tabs and sort, as pure functions

**Files:**
- Create: `lib/library/shelf.ts`
- Test: `lib/library/__tests__/shelf.test.ts`

**Interfaces:**
- Produces:
  - `type LibraryTab = 'reading' | 'not-started' | 'finished' | 'all' | 'want'`
  - `type LibrarySort = 'recent' | 'added' | 'title' | 'author'`
  - `type ShelfBook = { id: string; title: string; author: string | null; createdAt: string; finishedAt: string | null; readAt: string | null }`. Dates are ISO strings; `readAt` is the position's `updatedAt`, or null when there is no position.
  - `tabOf(b: ShelfBook): 'reading' | 'not-started' | 'finished'`
  - `defaultTab(books: ShelfBook[]): LibraryTab`
  - `parseLibraryParams(p: URLSearchParams, books: ShelfBook[]): { tab: LibraryTab; sort: LibrarySort }`
  - `shelfView(books: ShelfBook[], tab: LibraryTab, sort: LibrarySort, search: string): ShelfBook[]`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from 'vitest'
import { defaultTab, shelfView, tabOf, type ShelfBook } from '../shelf'

const b = (id: string, over: Partial<ShelfBook> = {}): ShelfBook => ({
  id, title: id, author: null, createdAt: '2026-01-01T00:00:00Z', finishedAt: null, readAt: null, ...over,
})

describe('the Library shelf', () => {
  it('sorts each book into one tab: finished wins, then started, else not started', () => {
    expect(tabOf(b('a', { finishedAt: '2026-02-01T00:00:00Z', readAt: '2026-02-01T00:00:00Z' }))).toBe('finished')
    expect(tabOf(b('b', { readAt: '2026-02-01T00:00:00Z' }))).toBe('reading')
    expect(tabOf(b('c'))).toBe('not-started')
  })

  it('opens on Reading only when something is being read', () => {
    expect(defaultTab([b('c')])).toBe('all')
    expect(defaultTab([b('c'), b('b', { readAt: '2026-02-01T00:00:00Z' })])).toBe('reading')
  })

  it('narrows to the tab and the search, then sorts', () => {
    const books = [
      b('Emma', { author: 'Jane Austen', readAt: '2026-03-01T00:00:00Z' }),
      b('Persuasion', { author: 'Jane Austen', readAt: '2026-04-01T00:00:00Z' }),
      b('Dracula', { author: 'Bram Stoker', readAt: '2026-05-01T00:00:00Z' }),
    ]
    expect(shelfView(books, 'reading', 'recent', 'austen').map((x) => x.id)).toEqual(['Persuasion', 'Emma'])
    expect(shelfView(books, 'all', 'title', '').map((x) => x.id)).toEqual(['Dracula', 'Emma', 'Persuasion'])
  })
})
```

- [ ] **Step 2: Run it.** Expected: FAIL, the module is not found.

- [ ] **Step 3: Implement `lib/library/shelf.ts`**

```ts
export type LibraryTab = 'reading' | 'not-started' | 'finished' | 'all' | 'want'
export type LibrarySort = 'recent' | 'added' | 'title' | 'author'
export type ShelfBook = { id: string; title: string; author: string | null; createdAt: string; finishedAt: string | null; readAt: string | null }

const TABS = new Set<LibraryTab>(['reading', 'not-started', 'finished', 'all', 'want'])
const SORTS = new Set<LibrarySort>(['recent', 'added', 'title', 'author'])

/** Finished wins; then a saved place past the start (positionsForShelf already drops {0,0}); else not started. */
export function tabOf(b: ShelfBook): 'reading' | 'not-started' | 'finished' {
  if (b.finishedAt) return 'finished'
  return b.readAt ? 'reading' : 'not-started'
}

export function defaultTab(books: ShelfBook[]): LibraryTab {
  return books.some((x) => tabOf(x) === 'reading') ? 'reading' : 'all'
}

export function parseLibraryParams(p: URLSearchParams, books: ShelfBook[]): { tab: LibraryTab; sort: LibrarySort } {
  const tab = p.get('tab') as LibraryTab | null
  const sort = p.get('sort') as LibrarySort | null
  return { tab: tab && TABS.has(tab) ? tab : defaultTab(books), sort: sort && SORTS.has(sort) ? sort : 'recent' }
}

const byText = (a: string | null, b: string | null) =>
  (a ?? '￿').localeCompare(b ?? '￿', undefined, { sensitivity: 'base' })

export function shelfView(books: ShelfBook[], tab: LibraryTab, sort: LibrarySort, search: string): ShelfBook[] {
  const needle = search.trim().toLowerCase()
  const kept = books.filter(
    (x) =>
      (tab === 'all' || tabOf(x) === tab) &&
      (!needle || x.title.toLowerCase().includes(needle) || (x.author ?? '').toLowerCase().includes(needle)),
  )
  const recent = (x: ShelfBook) => x.readAt ?? x.createdAt
  return [...kept].sort((a, b) => {
    switch (sort) {
      case 'recent': return recent(b).localeCompare(recent(a))
      case 'added': return b.createdAt.localeCompare(a.createdAt)
      case 'title': return byText(a.title, b.title)
      case 'author': return byText(a.author, b.author) || byText(a.title, b.title)
    }
  })
}
```

- [ ] **Step 4: Run the test again.** Expected: PASS, 3/3. Typecheck, then commit: `git add lib/library && git commit -m "feat: the library's tabs and sorts"`

---

### Task 8: The Library page: tabs, search, sort, Add EPUB, Want to read

**Files:**
- Modify: `app/library/page.tsx`
- Create: `components/library/LibraryShelf.tsx` (client: tabs, search, sort, grid, Select mode in Task 9)
- Create: `components/library/WantToReadGrid.tsx` (client)
- Create: `components/library/AddEpubButton.tsx` (client; a file input plus a page-level drop handler that reuse `UploadDropzone`'s upload logic)
- Delete: `components/library/FindFreeBooks.tsx`
- Modify: `lib/gutenberg/search.ts`, `app/api/gutenberg/search/route.ts`. Delete the old dialog route and `cachedSearch` / `parseSearchParams` if nothing else imports them (check with `grep -rn`). Delete `searchGutendex` likewise.

**Interfaces:**
- Consumes: `shelfView`, `parseLibraryParams`, `tabOf` (Task 7); `listWantToRead` (Task 3); `AddToLibraryButton` and `WantToReadToggle` (Task 5).
- Produces: `LibraryShelf` props:

```ts
{
  books: (ShelfBook & { card: BookCardProps })[]
  want: { gutenbergId: number; title: string; author: string | null }[]
  initialTab: LibraryTab
  initialSort: LibrarySort
}
```

  `BookCardProps` is the props object the page builds for `BookCard` today.

- [ ] **Step 1: The page.**
  - It builds `ShelfBook`s from `listBooks`, using `resume.get(id)?.updatedAt.toISOString() ?? null` as `readAt`.
  - It reads the tab and sort with `parseLibraryParams`, from `searchParams`.
  - It renders `<LibraryStoreTabs active="library" />`, the unchanged `ContinuePill`, and `<LibraryShelf … />`.
  - It drops the `UploadDropzone` strip and `FindFreeBooks`.
  - The empty-library state keeps its copy and adds "Browse the Store" beside "Hear what this is like first".

- [ ] **Step 2: `LibraryShelf`:**
  - **The tab row:** a `role="tablist"` of links (`?tab=…`, keeping `sort`). Each label shows its count: Reading 3 · Not started 5 · Finished 2 · All 10 · Want to read 4. The selected tab has `aria-selected` and an ink underline.
  - **A toolbar row:**
    - a search input (`aria-label="Search your books"`), held as client state and not put in the URL;
    - a sort select (Recently read / Recently added / Title / Author), which pushes `?sort=`;
    - `AddEpubButton`;
    - a "Browse the Store" link;
    - "Select" (Task 9).
  - **The grid:** the existing `BookCard` grid markup, for `shelfView(...)`.
  - **Empty tab:** one line, e.g. "Nothing finished yet." For an empty search: "No books match "x"."
  - **The Want to read tab:** renders `WantToReadGrid`.

- [ ] **Step 3: `WantToReadGrid`.** Covers from `/api/gutenberg/${id}/cover`. For each book:
  - title and author;
  - `AddToLibraryButton` (small);
  - `WantToReadToggle` as a remove control, `aria-label="Remove from Want to read"`;
  - a tap on the cover opens `/store/book/${id}`.

  Empty: "Books you save in the Store appear here", with a Store link.

- [ ] **Step 4: `AddEpubButton`:**
  - Move the upload call that `UploadDropzone` makes (it calls `uploadBook` with progress state) behind a small hook, `useEpubUpload()`, in `components/library/useEpubUpload.ts`, so both use it.
  - The button opens a hidden `<input type="file" accept=".epub,application/epub+zip">`.
  - A `dragover` and `drop` listener on `document` accepts a dropped EPUB anywhere on the page, with a full-page "Drop to add" overlay while dragging.
  - Progress shows in the button: "Adding… 40%". `UploadRing` can be reused.
  - Keep `UploadDropzone` and its tests if the hook extraction leaves it working; otherwise delete it with its test.

- [ ] **Step 5: Typecheck and run the library tests once.**
  - `npm run typecheck`
  - `npx vitest run components/library lib/library app/__tests__/auth-coverage.test.ts`

  Delete tests of removed components; fix imports in any others. Commit: `feat: the library in tabs, with search, sort and want to read`

---

### Task 9: Select, and delete several at once

**Files:**
- Create: `lib/library/delete-book.ts` (the non-React steps of `useDeleteBook`)
- Modify: `hooks/useDeleteBook.ts` (call it)
- Create: `lib/library/delete-many.ts`
- Create: `components/library/SelectBar.tsx`
- Modify: `components/library/LibraryShelf.tsx` (selection mode), `components/library/BookCard.tsx` (a `selecting` / `selected` / `onToggle` mode)
- Test: `lib/library/__tests__/delete-many.test.ts`

**Interfaces:**
- Produces:
  - `deleteBookEverywhere(bookId: string): Promise<{ ok: true } | { ok: false; message: string }>`. It removes the server rows, then this browser's audio, then unloads the player if it holds the book. These are the exact steps `useDeleteBook.destroy` does today.
  - `deleteMany(ids: string[], deleteOne: (id: string) => Promise<{ ok: true } | { ok: false; message: string }>, onProgress: (done: number, total: number) => void): Promise<{ failed: { id: string; message: string }[] }>`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect, vi } from 'vitest'
import { deleteMany } from '../delete-many'

describe('deleting several books', () => {
  it('carries on past one that fails, and says which', async () => {
    const deleteOne = vi.fn(async (id: string) =>
      id === 'b' ? { ok: false as const, message: 'The server refused' } : { ok: true as const },
    )
    const progress: number[] = []
    const result = await deleteMany(['a', 'b', 'c'], deleteOne, (done) => progress.push(done))
    expect(deleteOne.mock.calls.map((c) => c[0])).toEqual(['a', 'b', 'c']) // one at a time, in order
    expect(result.failed).toEqual([{ id: 'b', message: 'The server refused' }])
    expect(progress).toEqual([1, 2, 3])
  })
})
```

- [ ] **Step 2: Run it.** Expected: FAIL, the module is not found.

- [ ] **Step 3: Implement.**

`lib/library/delete-many.ts`:

```ts
type Outcome = { ok: true } | { ok: false; message: string }

/**
 * One after another, never in parallel: each delete also clears this
 * browser's audio store, and a dozen concurrent IndexedDB deletes would
 * fight over it. A failure is recorded and the rest go on.
 */
export async function deleteMany(
  ids: string[],
  deleteOne: (id: string) => Promise<Outcome>,
  onProgress: (done: number, total: number) => void,
): Promise<{ failed: { id: string; message: string }[] }> {
  const failed: { id: string; message: string }[] = []
  for (const [i, id] of ids.entries()) {
    let outcome: Outcome
    try {
      outcome = await deleteOne(id)
    } catch (err) {
      outcome = { ok: false, message: err instanceof Error ? err.message : 'Could not delete it' }
    }
    if (!outcome.ok) failed.push({ id, message: outcome.message })
    onProgress(i + 1, ids.length)
  }
  return { failed }
}
```

`lib/library/delete-book.ts`:
- Move the body of `useDeleteBook`'s `destroy`, from the `fetch` DELETE through `unloadBook` and the `clientLog`s, into `deleteBookEverywhere`.
- It returns `{ ok: false, message: FAILED_MESSAGE }` where `destroy` set the failed phase, and `{ ok: true }` at the end.
- `useDeleteBook.destroy` then becomes: set `deleting`; `const r = await deleteBookEverywhere(bookId)`; then `failed` or `onDeleted` / `router.push`, as before.

- [ ] **Step 4: Run the test again.** Expected: PASS. Also run `npx vitest run components/library/__tests__/DeleteBook.test.tsx`, which must stay green and proves the extraction kept behaviour.

- [ ] **Step 5: The UI.**
  - **`LibraryShelf` mode:**
    - A "Select" button toggles `selecting`. It is hidden on the Want to read tab.
    - In selecting, each `BookCard` renders as a `button` with `aria-pressed`, not a link, with a check circle top-left. Space and Enter toggle it, and per-card delete is hidden.
    - Esc leaves the mode.
    - Changing tab or search keeps only selections that are still visible.
  - **`SelectBar`:** fixed at `bottom-[var(--float-bottom)]`, centred, a rounded pill on `bg-ground` with a shadow. It reads "{n} selected", then **Select all** (the books visible in the current `shelfView`), **Delete** (disabled at 0) and **Cancel**.
    - Delete swaps the bar's content for the confirmation: "Delete {n} books? Their text, notes and all of their audio go too. This cannot be undone." with **Delete permanently** / **Keep them**.
    - While deleting: "Deleting {done} of {n}…".
    - Then, if any failed: "{k} could not be deleted: {titles}. {message}", with Dismiss. Then `router.refresh()`.
    - The player hides while the bar is up, so they never overlap: render the bar only, and give it `z-50`.
- [ ] **Step 6: Typecheck and commit.** `feat: select books in the library and delete them together`

---

### Task 10: Verify and ship PR B

- [ ] **Step 1: Chrome on localhost.**
  - **Desktop:** the tabs and their counts are right, and the default tab is right. Search "aus". Each sort. Add EPUB through the button, and by dropping a file. The Want to read tab: Add, and remove. Select two books, Select all with a search typed, Delete, then confirm the shelf refreshes.
  - **Delete failure:** delete a book while the server refuses (DevTools: block `/api/books/*`). The bar names it.
  - **Phone width:** the tabs scroll sideways, and the bar fits.
  - **A book loaded in the player:** Select-delete it, and the player unloads.
- [ ] **Step 2: The full suite and `npm run build:verify` once,** checking exit codes. Push, open the PR "feat: the library in tabs, with search, sort and select", wait for CI, read its state, merge with `--merge`, keep the branch.
- [ ] **Step 3: Update memory** `reader-redesign-and-releases.md`: Part 3 is done, with its PR numbers.
