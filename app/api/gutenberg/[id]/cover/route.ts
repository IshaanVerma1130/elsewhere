import { NextResponse } from 'next/server'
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
 *
 * Public, like the Store pages that show these covers: signed out, a
 * guarded route answered 401 and only covers already in the browser's
 * cache appeared. It serves Project Gutenberg's art and touches no
 * account; the per-IP 'gutenberg' limit keeps it from being a relay.
 */
export const GET = withRoute(
  'gutenberg.cover',
  async (request: Request, { params }: Ctx, log) => {
    const id = parseGutenbergId((await params).id)
    if (id === null) return NextResponse.json({ error: 'No such book' }, { status: 404 })
    return coverResponse(request, id, log)
  },
  { limit: 'gutenberg' },
)
