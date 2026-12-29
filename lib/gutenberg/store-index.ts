import postgres from 'postgres'
import { genreBySlug } from './genres'
import type { StoreQuery } from './store-query'

/**
 * The Store's search index: one flat table of the books it can list
 * (docker/gutendex/store_index.sql), in the catalogue's own Postgres, never
 * the app's. Gutendex answers the same questions with joins over authors,
 * subjects and bookshelves, about a second each on the VPS; this answers
 * them in milliseconds. Same rules as Gutendex's /books (search terms, topic,
 * languages, author years, sorts), so a Store page reads the same either way.
 *
 * Off unless GUTENDEX_DATABASE_URL is set. The caller falls back to the
 * Gutendex API when it is off or fails, so the index is never the only way
 * the Store works.
 */

/** Gutendex's page size, which the Store's "Load more" counts in. */
const PAGE_SIZE = 32
/** Gutendex takes the first four words of a search. */
const MAX_TERMS = 4

/** A row in Gutendex's own /books shape, for the same trimming. */
export type IndexBook = {
  id: number
  title: string
  authors: unknown
  translators: unknown
  summaries: string[]
  subjects: string[]
  bookshelves: string[]
  languages: string[]
  copyright: false
  download_count: number
  formats: Record<string, string>
}

export function storeIndexEnabled(): boolean {
  return Boolean(process.env.GUTENDEX_DATABASE_URL?.trim())
}

let client: ReturnType<typeof postgres> | null = null

function index() {
  // A few connections per app container: each query is a millisecond, and
  // the Store's answers are cached in memory on top (search.ts).
  client ??= postgres(process.env.GUTENDEX_DATABASE_URL!.trim(), {
    max: 3,
    idle_timeout: 60,
    connect_timeout: 5,
    connection: {
      application_name: 'audiobook-store',
      // Reads only, and never long enough to hold up a page.
      default_transaction_read_only: true,
      statement_timeout: 5000,
    },
  })
  return client
}

/** `term` as a LIKE pattern matching it anywhere, its wildcards taken literally. */
function contains(term: string): string {
  return `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
}

type Row = {
  id: number
  title: string
  downloads: number
  authors: unknown
  translators: unknown
  languages: string[]
  subjects: string[]
  bookshelves: string[]
  summaries: string[]
  epub_url: string
  cover_url: string | null
}

const COLUMNS = 'id, title, downloads, authors, translators, languages, subjects, bookshelves, summaries, epub_url, cover_url'

function toBook(row: Row): IndexBook {
  const formats: Record<string, string> = { 'application/epub+zip': row.epub_url }
  if (row.cover_url) formats['image/jpeg'] = row.cover_url
  return {
    id: row.id,
    title: row.title,
    authors: row.authors,
    translators: row.translators,
    summaries: row.summaries,
    subjects: row.subjects,
    bookshelves: row.bookshelves,
    languages: row.languages,
    copyright: false,
    download_count: row.downloads,
    formats,
  }
}

/** One page of the Store's catalogue, and how many books match in all. */
export async function searchStoreIndex(q: StoreQuery, page: number): Promise<{ books: IndexBook[]; count: number }> {
  const sql = index()
  const where = [sql`true`]
  // Case-insensitive like Gutendex: upper() here and in the index, by the same database.
  for (const term of q.q.split(' ').filter(Boolean).slice(0, MAX_TERMS)) {
    where.push(sql`search_text like upper(${contains(term)})`)
  }
  const topic = q.subject ?? (q.genre ? genreBySlug(q.genre)!.topic : null)
  // A newline separates bookshelves in the index, so one in a topic could match across two.
  if (topic) where.push(sql`topic_text like upper(${contains(topic.replace(/[\r\n]+/g, ' '))})`)
  if (q.langs.length > 0) where.push(sql`languages && ${q.langs}::text[]`)
  if (q.to !== null) where.push(sql`year_min <= ${q.to}`)
  if (q.from !== null) where.push(sql`year_max >= ${q.from}`)
  const filter = where.reduce((acc, part) => sql`${acc} and ${part}`)

  const order =
    q.sort === 'newest' ? sql`pk desc` : q.sort === 'oldest' ? sql`pk asc` : sql`downloads desc, id asc`

  const [rows, [{ count }]] = await Promise.all([
    sql<Row[]>`select ${sql.unsafe(COLUMNS)} from store_book where ${filter}
      order by ${order} limit ${PAGE_SIZE} offset ${(page - 1) * PAGE_SIZE}`,
    sql<{ count: number }[]>`select count(*)::int as count from store_book where ${filter}`,
  ])
  return { books: rows.map(toBook), count }
}

/** One book the Store can list, or null. */
export async function storeIndexBook(id: number): Promise<IndexBook | null> {
  const sql = index()
  const rows = await sql<Row[]>`select ${sql.unsafe(COLUMNS)} from store_book where id = ${id}`
  return rows[0] ? toBook(rows[0]) : null
}
