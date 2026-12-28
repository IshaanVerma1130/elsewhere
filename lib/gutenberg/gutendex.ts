/**
 * Project Gutenberg, through Gutendex (a JSON API over its catalogue).
 *
 * Server-side only. Two jobs, and the second is the one that matters:
 *
 *   1. Search and book details, trimmed to what the Store shows.
 *   2. Decide where a book's bytes may come from. The URL of an EPUB is
 *      taken from Gutendex's own answer for that book id, never from the
 *      client, and every hop it takes (gutenberg.org answers a redirect
 *      before the file) is checked against the allowlist again. A proxy
 *      that fetches a caller-chosen URL is an open relay and a way into
 *      the server's private network.
 */

import { getLogger } from '@/lib/log'
import { genresFromBookshelves, type Genre } from './genres'
import { searchStoreIndex, storeIndexBook, storeIndexEnabled } from './store-index'
import { toGutendexParams, type StoreQuery } from './store-query'

const DEFAULT_GUTENDEX_URL = 'https://gutendex.com'

/** Gutendex's own page size. Not ours to change. */
export const GUTENDEX_PAGE_SIZE = 32

/** A search or lookup that takes longer than this is "unavailable". The public instance is slow and flaky. */
const GUTENDEX_TIMEOUT_MS = 20_000

/** gutenberg.org answers one or two redirects before the file. More is a loop or an attack. */
const MAX_REDIRECTS = 5

export function gutendexBase(): string {
  return (process.env.GUTENDEX_URL?.trim() || DEFAULT_GUTENDEX_URL).replace(/\/+$/, '')
}

// ---------------------------------------------------------------------------
// The allowlist
// ---------------------------------------------------------------------------

export class HostNotAllowedError extends Error {
  constructor(readonly url: string) {
    super('Refusing to fetch from a host outside gutenberg.org')
    this.name = 'HostNotAllowedError'
  }
}

/**
 * `https://gutenberg.org` and any subdomain of it, on the default port, with
 * no credentials in the URL. `evilgutenberg.org` and
 * `gutenberg.org.evil.example` both fail: the match is on whole labels.
 */
export function isGutenbergUrl(raw: string): boolean {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return false
  }
  if (url.protocol !== 'https:') return false
  if (url.username !== '' || url.password !== '' || url.port !== '') return false
  const host = url.hostname.toLowerCase()
  return host === 'gutenberg.org' || host.endsWith('.gutenberg.org')
}

/**
 * `fetch`, following redirects by hand so the allowlist is applied to every
 * hop and not only to the first URL. `redirect: 'follow'` would check the
 * door and then let gutenberg.org (or anything that can make it answer a
 * 302) walk the request anywhere.
 *
 * Returns the first non-redirect response. The caller owns its body.
 */
export async function fetchFromGutenberg(start: string, init: RequestInit = {}): Promise<Response> {
  let url = start
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    if (!isGutenbergUrl(url)) throw new HostNotAllowedError(url)
    const response = await fetch(url, { ...init, redirect: 'manual' })
    const location = response.headers.get('location')
    if (response.status >= 300 && response.status < 400 && location) {
      // Not read, so the connection is released rather than left to a GC.
      await response.body?.cancel().catch(() => {})
      url = new URL(location, url).toString()
      continue
    }
    return response
  }
  throw new Error('Too many redirects from gutenberg.org')
}

// ---------------------------------------------------------------------------
// Gutendex
// ---------------------------------------------------------------------------

export class GutendexError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message)
    this.name = 'GutendexError'
  }
}

/** What Gutendex returns for one book. Only the fields read here. */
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

export type GutenbergBook = {
  id: number
  title: string
  /** "Jane Austen", not "Austen, Jane". */
  authors: string[]
  language: string
  downloads: number
  /** Our own cover route, or null: gutenberg.org's images cannot load in this app's page directly. */
  coverUrl: string | null
}

export type GutenbergSearch = {
  results: GutenbergBook[]
  page: number
  hasMore: boolean
  /** Gutendex's count of matches, before any we drop. */
  count: number
}

const EPUB_MIME = 'application/epub+zip'
const COVER_MIME = 'image/jpeg'

function formatUrl(raw: RawBook, mime: string): string | null {
  const formats = raw.formats
  if (!formats || typeof formats !== 'object') return null
  const url = (formats as Record<string, unknown>)[mime]
  return typeof url === 'string' ? url : null
}

/** "Austen, Jane" -> "Jane Austen". Anything with more than one comma is left as catalogued. */
function readableName(name: string): string {
  const parts = name.split(',')
  if (parts.length !== 2) return name.trim()
  return `${parts[1].trim()} ${parts[0].trim()}`.trim()
}

/**
 * A catalogue title without its MARC subfield markers.
 *
 * Project Gutenberg's catalogue stores a library record's title with the
 * subfield code left in: "The Musgrave controversy : $b being a collection
 * of...". Gutendex copies it verbatim and gutenberg.org strips it on display,
 * so only we showed the `$b`: about 4,800 books, Peter Pan among them. A
 * marker is `$` and one letter standing alone between spaces, which leaves
 * "$30,000 Bequest" and "$1,000 a Plate" alone.
 */
export function cleanTitle(title: string): string {
  return title
    .replace(/(^|\s)\$[a-z](?=\s|$)/g, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()
}

/**
 * One Gutendex book as the Store shows it, or null when it cannot be added:
 * no EPUB, or not confirmed public domain in the US.
 *
 * The copyright test is `=== false`, not "not true". Gutendex answers null
 * for a book whose status the catalogue does not say, and the Store offers
 * every result to add as public domain in the US: it must not offer a book
 * nobody has said that about.
 */
export function trimBook(raw: RawBook): GutenbergBook | null {
  if (typeof raw.id !== 'number' || !Number.isInteger(raw.id) || raw.id <= 0) return null
  if (typeof raw.title !== 'string' || raw.title.trim() === '') return null
  if (raw.copyright !== false) return null
  if (formatUrl(raw, EPUB_MIME) === null) return null

  const authors = Array.isArray(raw.authors)
    ? raw.authors
        .map((a) => (a && typeof a === 'object' ? (a as { name?: unknown }).name : null))
        .filter((n): n is string => typeof n === 'string' && n.trim() !== '')
        .map(readableName)
    : []
  const language =
    Array.isArray(raw.languages) && typeof raw.languages[0] === 'string' ? raw.languages[0] : 'en'

  return {
    id: raw.id,
    title: cleanTitle(raw.title),
    authors,
    language,
    downloads: typeof raw.download_count === 'number' ? raw.download_count : 0,
    coverUrl: formatUrl(raw, COVER_MIME) === null ? null : `/api/gutenberg/${raw.id}/cover`,
  }
}

async function gutendexJson(path: string): Promise<{ status: number; body: unknown }> {
  let response: Response
  try {
    response = await fetch(`${gutendexBase()}${path}`, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(GUTENDEX_TIMEOUT_MS),
    })
  } catch (err) {
    throw new GutendexError(err instanceof Error ? err.message : 'Gutendex is unreachable')
  }
  // 404 is an answer ("no such book", "page past the end"), not a failure.
  if (response.status === 404) return { status: 404, body: null }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {})
    throw new GutendexError(`Gutendex answered ${response.status}`, response.status)
  }
  try {
    return { status: response.status, body: await response.json() }
  } catch {
    throw new GutendexError('Gutendex answered something that is not JSON')
  }
}

/** The index failed: say so, and let the Gutendex API answer instead. */
function indexFailed(step: string, err: unknown) {
  getLogger().log({
    level: 'warn',
    event: 'store.index.failed',
    step,
    msg: err instanceof Error ? err.message : String(err),
  })
}

/**
 * One page of the Store's catalogue. From the search index when there is
 * one (store-index.ts), otherwise, or when it fails, from Gutendex.
 */
export async function searchCatalog(q: StoreQuery, page: number): Promise<GutenbergSearch> {
  if (storeIndexEnabled()) {
    try {
      const { books, count } = await searchStoreIndex(q, page)
      return {
        results: books.map((b) => trimBook(b)).filter((b): b is GutenbergBook => b !== null),
        page,
        hasMore: page * GUTENDEX_PAGE_SIZE < count,
        count,
      }
    } catch (err) {
      indexFailed('search', err)
    }
  }
  const { status, body } = await gutendexJson(`/books/?${toGutendexParams(q, page).toString()}`)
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

/** One book as Gutendex describes it, from the index when there is one; null when there is no such book. */
async function rawBook(id: number): Promise<RawBook | null> {
  if (storeIndexEnabled()) {
    try {
      // The index holds only books the Store can list; anything else is
      // refused below exactly as Gutendex's answer for it would be.
      return await storeIndexBook(id)
    } catch (err) {
      indexFailed('book', err)
    }
  }
  const { status, body } = await gutendexJson(`/books/${id}/`)
  if (status === 404 || !body || typeof body !== 'object') return null
  return body as RawBook
}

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
  const raw = await rawBook(id)
  if (!raw || raw.id !== id) return null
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

/** Where one book's EPUB and cover live, as Gutendex says. Null when there is no such book. */
export async function lookupGutenbergBook(
  id: number,
): Promise<{ title: string; epubUrl: string; coverUrl: string | null } | null> {
  const raw = await rawBook(id)
  if (!raw) return null
  // Not trimBook: the proxy has to answer for a book the Store would not
  // list, with the same refusal. And the id in the answer must be the one
  // asked for, or a confused upstream could hand over some other book.
  if (raw.id !== id || raw.copyright !== false) return null
  const epubUrl = formatUrl(raw, EPUB_MIME)
  if (epubUrl === null) return null
  return {
    title: typeof raw.title === 'string' ? cleanTitle(raw.title) : `Gutenberg ${id}`,
    epubUrl,
    coverUrl: formatUrl(raw, COVER_MIME),
  }
}
