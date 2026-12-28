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

/** Postgres's integer: an id past it cannot be stored, so it is not a book. */
const MAX_BOOK_ID = 2_147_483_647
/** Gutendex pages are 32 books; past this is not browsing. */
const MAX_PAGE = 500

/** A Gutenberg book number from a URL segment, written plainly ("84", not "1e3"), or null. */
export function parseBookId(raw: string): number | null {
  if (!/^[1-9][0-9]*$/.test(raw)) return null
  const n = Number(raw)
  return n <= MAX_BOOK_ID ? n : null
}

/** "Load more"'s page: absent is the first; anything outside 1..500 is null. */
export function parseStorePage(raw: string | null): number | null {
  if (raw === null) return 1
  const n = Number(raw)
  return Number.isInteger(n) && n >= 1 && n <= MAX_PAGE ? n : null
}
