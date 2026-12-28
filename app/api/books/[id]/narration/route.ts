import { NextResponse } from 'next/server'
import { requireUserId } from '@/lib/auth'
import { isUnauthorized } from '@/lib/api/validation'
import { withRoute } from '@/lib/api/with-route'
import { NotFoundError } from '@/lib/pipeline/ingest'
import { NarrationRangeError, setNarrationRange } from '@/lib/book/narration-range'

/**
 * Which chapters are narrated, as a first and a last (lib/book/narration-range.ts).
 * Moves chapters between the Opening pages, the book and the back matter;
 * touches no audio.
 */
export const PUT = withRoute(
  'books.narration.put',
  async (request: Request, { params }: { params: Promise<{ id: string }> }) => {
    let userId: string
    try {
      userId = await requireUserId()
    } catch (err) {
      if (isUnauthorized(err)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
      return NextResponse.json({ error: 'Authentication check failed' }, { status: 500 })
    }
    const { id } = await params

    let body: { from?: unknown; to?: unknown }
    try {
      body = await request.json()
    } catch {
      return NextResponse.json({ error: 'Invalid body' }, { status: 400 })
    }
    if (typeof body?.from !== 'string' || typeof body?.to !== 'string') {
      return NextResponse.json({ error: 'from and to must be chapter ids' }, { status: 400 })
    }

    try {
      await setNarrationRange(userId, id, body.from, body.to)
      return NextResponse.json({ ok: true })
    } catch (err) {
      if (err instanceof NotFoundError) return NextResponse.json({ error: 'Not found' }, { status: 404 })
      if (err instanceof NarrationRangeError) return NextResponse.json({ error: err.message }, { status: 400 })
      throw err
    }
  },
)
