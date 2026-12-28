import { LimitExceededError } from '@/lib/limits'
import { NextResponse } from 'next/server'
import { requireUserId } from '@/lib/auth'
import { addChapters, NotFoundError } from '@/lib/pipeline/ingest'
import { parseChaptersBody, ValidationError, isUnauthorized } from '@/lib/api/validation'
import { withRoute } from '@/lib/api/with-route'

export const POST = withRoute(
  'books.chapters',
  async (request: Request, { params }: { params: Promise<{ id: string }> }, log) => {
    let userId: string
    try {
      userId = await requireUserId()
    } catch (err) {
      if (isUnauthorized(err)) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
      }
      return NextResponse.json({ error: 'Authentication check failed' }, { status: 500 })
    }

    const { id } = await params

    let body: unknown
    try {
      body = await request.json()
    } catch {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
    }

    try {
      const input = parseChaptersBody(body)
      return NextResponse.json(await addChapters(userId, id, input))
    } catch (err) {
      if (err instanceof LimitExceededError) {
        // 429, the same answer an exhausted provider quota gives, because
        // the browser runner already knows to park a run on it rather
        // than count it as a failed chunk.
        return NextResponse.json({ error: err.message, reason: err.reason }, { status: 429 })
      }
      if (err instanceof ValidationError) {
        return NextResponse.json({ error: err.message }, { status: 400 })
      }
      if (err instanceof NotFoundError) {
        return NextResponse.json({ error: 'Book not found' }, { status: 404 })
      }
      log.log({
        level: 'error',
        event: 'http.request.failed',
        route: 'books.chapters',
        bookId: id,
        err: err instanceof Error ? { name: err.name, message: err.message, stack: err.stack } : undefined,
      })
      return NextResponse.json({ error: 'Failed to add chapters' }, { status: 500 })
    }
  },
  { limit: 'ingest' },
)
