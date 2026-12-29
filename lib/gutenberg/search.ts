import { searchCatalog, type GutenbergSearch } from '@/lib/gutenberg/gutendex'
import { DEFAULT_QUERY, toGutendexParams, type StoreQuery } from '@/lib/gutenberg/store-query'
import { shelves } from '@/lib/gutenberg/store-shelves'

/**
 * Searches are the same for everyone, change at most weekly, and Gutendex is
 * slow (the public one is flaky; the self-hosted one is a Django count over
 * tens of thousands of rows per request), so answers are kept in memory.
 * Per process, which is fine on one VPS and merely a smaller cache elsewhere.
 *
 * An answer is fresh for FRESH_MS. After that it is stale: still served,
 * while one background request replaces it, so a slow or down Gutendex costs
 * the reader nothing for a query they have seen before. Only a query never
 * answered waits on Gutendex.
 */
const FRESH_MS = 5 * 60_000
const STALE_MS = 24 * 60 * 60_000
const MAX_ENTRIES = 200

/**
 * A language switch asks for every shelf at once. Gutendex answers them one
 * after another anyway, so sent together each waits for all the others and
 * the last can pass the timeout; sent a few at a time they finish in turn.
 */
const MAX_CONCURRENT = 3

const cache = new Map<string, { at: number; value: GutenbergSearch }>()
const inflight = new Map<string, Promise<GutenbergSearch>>()

let running = 0
const waiting: (() => void)[] = []

async function limited<T>(work: () => Promise<T>): Promise<T> {
  // A finishing request hands its slot straight to the next in line, so `running` never dips for a newcomer to slip into.
  if (running >= MAX_CONCURRENT) await new Promise<void>((resolve) => waiting.push(resolve))
  else running += 1
  try {
    return await work()
  } finally {
    const next = waiting.shift()
    if (next) next()
    else running -= 1
  }
}

/** One request per key at a time: a second caller joins the first. */
function refresh(key: string, q: StoreQuery, page: number): Promise<GutenbergSearch> {
  const pending = inflight.get(key)
  if (pending) return pending
  const request = limited(() => searchCatalog(q, page))
    .then((value) => {
      // Delete first so a refreshed key moves to the back of the eviction order.
      cache.delete(key)
      if (cache.size >= MAX_ENTRIES) cache.delete(cache.keys().next().value as string)
      cache.set(key, { at: Date.now(), value })
      return value
    })
    .finally(() => inflight.delete(key))
  inflight.set(key, request)
  return request
}

/** The Store's searches, keyed on exactly what Gutendex is asked. */
export async function cachedCatalog(q: StoreQuery, page: number): Promise<GutenbergSearch> {
  const params = toGutendexParams(q, page)
  const key = `catalog:${params.toString()}`
  const hit = cache.get(key)
  const age = hit ? Date.now() - hit.at : Infinity
  if (hit && age < FRESH_MS) return hit.value
  if (hit && age < STALE_MS) {
    // Nobody is waiting on this one; a failure leaves the stale answer, and the next request tries again.
    refresh(key, q, page).catch(() => {})
    return hit.value
  }
  return refresh(key, q, page)
}

/**
 * Keeps the Store's front page answered before anyone asks.
 *
 * A cold query costs Gutendex 2-9 s, and the cache is per process and empty
 * after every deploy, so the first visitor to /store waited on eight of them.
 * Asked at boot and again just as the answers go stale, the default shelves
 * are always in memory, and a visitor only ever meets the stale-while-
 * revalidate path. Other languages and filters still pay once, then are kept.
 */
export function keepStoreWarm(): void {
  const warm = async () => {
    for (const shelf of shelves(DEFAULT_QUERY)) await cachedCatalog(shelf.query, 1).catch(() => {})
  }
  setTimeout(() => void warm(), 5_000).unref()
  setInterval(() => void warm(), FRESH_MS + 5_000).unref()
}
