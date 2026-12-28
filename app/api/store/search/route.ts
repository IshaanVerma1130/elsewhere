import { NextResponse } from 'next/server'
import { withRoute } from '@/lib/api/with-route'
import { GutendexError } from '@/lib/gutenberg/gutendex'
import { cachedCatalog } from '@/lib/gutenberg/search'
import { parseStorePage, parseStoreQuery } from '@/lib/gutenberg/store-query'

/**
 * GET /api/store/search?<StoreQuery>&page= : the Store's "Load more".
 *
 * Public, like the Store pages that call it: it answers only Project
 * Gutenberg's catalogue and touches no account. The per-IP 'gutenberg'
 * limit is what keeps a stranger from using this server as a search
 * relay. Anything the Store cannot honour is a 400.
 */
export const GET = withRoute(
  'store.search',
  async (request: Request, _ctx: unknown, log) => {
    const url = new URL(request.url)
    const query = parseStoreQuery(url.searchParams)
    const page = parseStorePage(url.searchParams.get('page'))
    if (!query || page === null) {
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
