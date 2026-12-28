import { NextResponse } from 'next/server'
import { requireUserId } from '@/lib/auth'
import { isUnauthorized, ValidationError } from '@/lib/api/validation'
import { getPosition, savePosition } from '@/lib/player/position'
import { NotFoundError } from '@/lib/pipeline/ingest'
import { withRoute } from '@/lib/api/with-route'
import type { Logger } from '@/lib/log'

async function userOr401(): Promise<string | NextResponse> {
  try {
    return await requireUserId()
  } catch (err) {
    if (isUnauthorized(err)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Authentication check failed' }, { status: 500 })
  }
}

export const GET = withRoute(
  'books.position.get',
  async (_request: Request, { params }: { params: Promise<{ id: string }> }, log) => {
    const userId = await userOr401()
    if (typeof userId !== 'string') return userId
    const { id } = await params
    try {
      return NextResponse.json(await getPosition(userId, id))
    } catch (err) {
      if (err instanceof NotFoundError) {
        return NextResponse.json({ error: 'Book not found' }, { status: 404 })
      }
      log.log({
        level: 'error',
        event: 'http.request.failed',
        route: 'books.position.get',
        bookId: id,
        err: err instanceof Error ? { name: err.name, message: err.message, stack: err.stack } : undefined,
      })
      return NextResponse.json({ error: 'Failed to read position' }, { status: 500 })
    }
  },
)

/**
 * Shared by PUT and POST.
 *
 * POST exists because navigator.sendBeacon can only issue POST, and the
 * beacon is what saves the last few seconds before a tab closes - the exact
 * moment a listener cares about. With PUT alone every one of those saves
 * came back 405 and was silently lost.
 */
function savePositionHandler(routeName: string) {
  return async (
    request: Request,
    { params }: { params: Promise<{ id: string }> },
    log: Logger,
  ) => {
    const userId = await userOr401()
    if (typeof userId !== 'string') return userId

    let body: unknown
    try {
      body = await request.json()
    } catch {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
    }

    const { id } = await params
    const { chunkIndex, offsetMs, chapterTitle, remainingMs, charOffset } = (body ?? {}) as {
      chunkIndex?: unknown
      offsetMs?: unknown
      chapterTitle?: unknown
      remainingMs?: unknown
      charOffset?: unknown
    }

    try {
      await savePosition(userId, id, Number(chunkIndex), Number(offsetMs), {
        // Capped rather than rejected: this only decorates a shelf card,
        // and a client sending nonsense should not cost the reader their
        // place in the book.
        chapterTitle: typeof chapterTitle === 'string' ? chapterTitle.slice(0, 200) : null,
        remainingMs: typeof remainingMs === 'number' ? remainingMs : null,
        charOffset: typeof charOffset === 'number' ? charOffset : null,
      })
      return NextResponse.json({ ok: true })
    } catch (err) {
      if (err instanceof ValidationError) {
        return NextResponse.json({ error: err.message }, { status: 400 })
      }
      if (err instanceof NotFoundError) {
        return NextResponse.json({ error: 'Book not found' }, { status: 404 })
      }
      log.log({
        level: 'error',
        event: 'http.request.failed',
        route: routeName,
        bookId: id,
        err: err instanceof Error ? { name: err.name, message: err.message, stack: err.stack } : undefined,
      })
      return NextResponse.json({ error: 'Failed to save position' }, { status: 500 })
    }
  }
}

export const PUT = withRoute('books.position.put', savePositionHandler('books.position.put'))

// Named separately from PUT on purpose: in the log, a beacon save and an
// ordinary one are different events - one happens as the tab goes away.
export const POST = withRoute('books.position.beacon', savePositionHandler('books.position.beacon'))
