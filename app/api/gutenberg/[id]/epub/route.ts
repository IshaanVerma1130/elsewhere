import { NextResponse } from 'next/server'
import { requireUserId } from '@/lib/auth'
import { isUnauthorized } from '@/lib/api/validation'
import { withRoute } from '@/lib/api/with-route'
import { epubResponse, parseGutenbergId } from '@/lib/gutenberg/proxy'

type Ctx = { params: Promise<{ id: string }> }

/**
 * GET /api/gutenberg/[id]/epub - one Project Gutenberg EPUB, streamed through.
 *
 * `id` is Gutenberg's own book number and the only input. The URL fetched is
 * the one Gutendex reports for that number; see lib/gutenberg/proxy.ts for
 * the allowlist, the size cap and the Range passthrough. There is no per-user
 * row to scope: the file is public and nothing about it is stored.
 */
export const GET = withRoute(
  'gutenberg.epub',
  async (request: Request, { params }: Ctx, log) => {
    try {
      await requireUserId()
    } catch (err) {
      if (isUnauthorized(err)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
      return NextResponse.json({ error: 'Authentication check failed' }, { status: 500 })
    }
    const id = parseGutenbergId((await params).id)
    if (id === null) return NextResponse.json({ error: 'No such book' }, { status: 404 })
    return epubResponse(request, id, log)
  },
  { limit: 'gutenberg' },
)
