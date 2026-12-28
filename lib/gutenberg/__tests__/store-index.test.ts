import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import postgres from 'postgres'
import { DEFAULT_QUERY, type StoreQuery } from '../store-query'

/**
 * The index has to answer exactly as Gutendex's /books would, or a Store
 * page changes depending on which one served it. These run the real SQL
 * against a store_book table in the test database, shaped as
 * docker/gutendex/store_index.sql builds it.
 */
const url = process.env.DATABASE_URL_TEST!
const admin = postgres(url, { max: 1, onnotice: () => {} })

type Seed = { id: number; pk: number; title: string; authors: string[]; langs: string[]; shelves?: string[]; downloads: number; years?: [number, number] }

const seed: Seed[] = [
  { id: 779, pk: 10, title: 'Doctor Faustus', authors: ['Marlowe, Christopher'], langs: ['en'], downloads: 900, years: [1564, 1593] },
  { id: 31666, pk: 30, title: 'Recreations of Christopher North', authors: ['Wilson, John'], langs: ['en'], downloads: 50, years: [1785, 1854] },
  { id: 84, pk: 20, title: 'Frankenstein', authors: ['Shelley, Mary'], langs: ['en'], shelves: ['Category: Science-Fiction & Fantasy'], downloads: 5000, years: [1797, 1851] },
  { id: 2000, pk: 40, title: 'Don Quijote', authors: ['Cervantes Saavedra, Miguel de'], langs: ['es'], downloads: 800, years: [1547, 1616] },
  { id: 5, pk: 50, title: '100% Pure_Fiction', authors: [], langs: ['en'], downloads: 1 },
]

beforeAll(async () => {
  await admin`drop table if exists store_book`
  await admin`create table store_book (
    id int primary key, pk int, title text, downloads int, authors jsonb, translators jsonb,
    languages text[], subjects text[], bookshelves text[], summaries text[],
    epub_url text, cover_url text, search_text text, topic_text text, year_min int, year_max int)`
  for (const b of seed) {
    await admin`insert into store_book values (
      ${b.id}, ${b.pk}, ${b.title}, ${b.downloads},
      ${admin.json(b.authors.map((name) => ({ name, birth_year: null, death_year: null })))}, ${admin.json([])},
      ${b.langs}, ${[]}, ${b.shelves ?? []}, ${[]},
      ${`https://www.gutenberg.org/ebooks/${b.id}.epub3.images`}, null,
      ${[b.title, ...b.authors].join('\n').toUpperCase()}, ${(b.shelves ?? []).join('\n').toUpperCase()},
      ${b.years?.[0] ?? null}, ${b.years?.[1] ?? null})`
  }
  process.env.GUTENDEX_DATABASE_URL = url
})

afterAll(async () => {
  await admin`drop table if exists store_book`
  await admin.end()
})

afterEach(() => vi.unstubAllGlobals())

const q = (over: Partial<StoreQuery>): StoreQuery => ({ ...DEFAULT_QUERY, langs: [], ...over })

describe('searchStoreIndex', () => {
  it('matches every search word against the title or an author, like Gutendex', async () => {
    const { searchStoreIndex } = await import('../store-index')
    // "christopher" alone: an author (Marlowe) and a title (North).
    expect((await searchStoreIndex(q({ q: 'christopher' }), 1)).books.map((b) => b.id)).toEqual([779, 31666])
    // Both words must match, each in either place.
    expect((await searchStoreIndex(q({ q: 'christopher faustus' }), 1)).books.map((b) => b.id)).toEqual([779])
    // A % or _ in a search is a character, not a wildcard.
    expect((await searchStoreIndex(q({ q: '100% pure_' }), 1)).books.map((b) => b.id)).toEqual([5])
    expect((await searchStoreIndex(q({ q: 'o%n' }), 1)).count).toBe(0)
  })

  it('filters by language, topic and author years, and sorts as Gutendex does', async () => {
    const { searchStoreIndex } = await import('../store-index')
    const ids = async (over: Partial<StoreQuery>) => (await searchStoreIndex(q(over), 1)).books.map((b) => b.id)
    expect(await ids({ langs: ['es'] })).toEqual([2000])
    expect(await ids({ genre: 'sci-fi-fantasy' })).toEqual([84])
    // An author alive in 1580-1600: Marlowe (d. 1593) and Cervantes, not Shelley.
    expect(await ids({ from: 1580, to: 1600 })).toEqual([779, 2000])
    // popular: most downloads first; newest/oldest: Gutendex's own key.
    expect(await ids({ langs: ['en'] })).toEqual([84, 779, 31666, 5])
    expect(await ids({ langs: ['en'], sort: 'newest' })).toEqual([5, 31666, 84, 779])
  })
})

describe('searchCatalog', () => {
  // The index is an accelerator, never the only way the Store works: with
  // it unreachable, the Gutendex API must still answer.
  it('falls back to the Gutendex API when the index fails', async () => {
    vi.resetModules()
    process.env.GUTENDEX_DATABASE_URL = 'postgres://nobody:nothing@127.0.0.1:1/none'
    const fetchMock = vi.fn(async () => Response.json({ count: 0, next: null, results: [] }))
    vi.stubGlobal('fetch', fetchMock)
    const { searchCatalog } = await import('../gutendex')
    expect(await searchCatalog(q({ q: 'anything' }), 1)).toEqual({ results: [], page: 1, hasMore: false, count: 0 })
    expect(fetchMock).toHaveBeenCalledOnce()
    process.env.GUTENDEX_DATABASE_URL = url
  })
})
