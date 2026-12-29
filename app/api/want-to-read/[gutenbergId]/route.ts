import { NextResponse } from 'next/server'
import { requireUserId } from '@/lib/auth'
import { isUnauthorized } from '@/lib/api/validation'
import { withRoute } from '@/lib/api/with-route'
import { GutendexError } from '@/lib/gutenberg/gutendex'
import { NotFoundError } from '@/lib/pipeline/ingest'
import { removeWantToRead, saveWantToRead } from '@/lib/library/want-to-read'
import { parseBookId } from '@/lib/gutenberg/store-query'

type Ctx = { params: Promise<{ gutenbergId: string }> }

/**
 * PUT saves a Store book to Want to read; DELETE removes it. The body is
 * ignored: the title stored is the one Gutendex gives for the id.
 */
async function handle(ctx: Ctx, act: (userId: string, id: number) => Promise<void>) {
  let userId: string
  try {
    userId = await requireUserId()
  } catch (err) {
    if (isUnauthorized(err)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    return NextResponse.json({ error: 'Authentication check failed' }, { status: 500 })
  }
  const id = parseBookId((await ctx.params).gutenbergId)
  if (id === null) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  try {
    await act(userId, id)
    return new NextResponse(null, { status: 204 })
  } catch (err) {
    if (err instanceof NotFoundError) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    if (err instanceof GutendexError) {
      return NextResponse.json({ error: 'The Store is unavailable right now' }, { status: 502 })
    }
    throw err
  }
}

export const PUT = withRoute('wantToRead.save', (_request: Request, ctx: Ctx) => handle(ctx, saveWantToRead), {
  limit: 'gutenberg',
})
export const DELETE = withRoute('wantToRead.remove', (_request: Request, ctx: Ctx) => handle(ctx, removeWantToRead))
