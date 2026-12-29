import { NextResponse } from 'next/server'
import { requireUserId } from '@/lib/auth'
import { isUnauthorized } from '@/lib/api/validation'
import { withRoute } from '@/lib/api/with-route'
import { GutendexError } from '@/lib/gutenberg/gutendex'
import { cachedCatalog } from '@/lib/gutenberg/search'
import { parseStorePage, parseStoreQuery } from '@/lib/gutenberg/store-query'

/**
 * GET /api/store/search?<StoreQuery>&page= : the Store's "Load more".
 *
 * Anything the Store cannot honour is a 400.
 */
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
