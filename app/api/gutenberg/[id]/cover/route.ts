import { NextResponse } from 'next/server'
import { requireUserId } from '@/lib/auth'
import { isUnauthorized } from '@/lib/api/validation'
import { withRoute } from '@/lib/api/with-route'
import { coverResponse, parseGutenbergId } from '@/lib/gutenberg/proxy'

type Ctx = { params: Promise<{ id: string }> }

/**
 * GET /api/gutenberg/[id]/cover - a search result's cover, from this origin.
 *
 * The app's pages are cross-origin isolated (next.config.ts), so a plain
 * <img> pointing at gutenberg.org, which sends no CORP header, would not
 * load. Same rules as the EPUB route: the URL comes from Gutendex, the host
 * is checked on every hop.
 */
export const GET = withRoute(
  'gutenberg.cover',
  async (request: Request, { params }: Ctx, log) => {
    try {
      await requireUserId()
    } catch (err) {
      if (isUnauthorized(err)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
      return NextResponse.json({ error: 'Authentication check failed' }, { status: 500 })
    }
    const id = parseGutenbergId((await params).id)
    if (id === null) return NextResponse.json({ error: 'No such book' }, { status: 404 })
    return coverResponse(request, id, log)
  },
  { limit: 'gutenberg' },
)
