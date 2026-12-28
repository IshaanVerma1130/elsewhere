import { NextResponse } from 'next/server'
import { requireUserId } from '@/lib/auth'
import { finalizeBook, countReadyBooks, IncompleteUploadError, NotFoundError } from '@/lib/pipeline/ingest'
import { isUnauthorized } from '@/lib/api/validation'
import { withRoute } from '@/lib/api/with-route'
import { funnel } from '@/lib/log/funnel'
import type { Logger } from '@/lib/log'

/**
 * The funnel's view of a finished upload. Never allowed to fail it: the book
 * is already ready, and a counting hiccup is not the reader's problem.
 *
 * The second book is the moment the count of ready books reaches exactly
 * two. A reader who later deletes one and uploads another reaches it again;
 * the sink keeps only the first per reader.
 */
async function recordFinalized(userId: string, bookId: string, log: Logger): Promise<void> {
  try {
    log.log(funnel('funnel.upload_succeeded', { userId, bookId }))
    if ((await countReadyBooks(userId)) === 2) {
      log.log(funnel('funnel.second_book_uploaded', { userId, bookId }))
    }
  } catch {
    // Only the count can throw (the logger never does). The upload has
    // succeeded; a missing funnel row is not worth failing it.
  }
}

export const POST = withRoute(
  'books.finalize',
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

    // `chapters` is how many the browser parsed, so a book that lost a batch
    // cannot be marked ready. Older clients send `{}` and skip the check.
    const body: unknown = await request.json().catch(() => ({}))
    const sent = typeof body === 'object' && body !== null ? (body as { chapters?: unknown }).chapters : undefined
    const expectedChapters = typeof sent === 'number' && Number.isInteger(sent) && sent >= 0 ? sent : undefined

    try {
      await finalizeBook(userId, id, expectedChapters)
      await recordFinalized(userId, id, log)
      return NextResponse.json({ ok: true })
    } catch (err) {
      if (err instanceof NotFoundError) {
        return NextResponse.json({ error: 'Book not found' }, { status: 404 })
      }
      if (err instanceof IncompleteUploadError) {
        return NextResponse.json({ error: 'incomplete', have: err.have }, { status: 409 })
      }
      log.log({
        level: 'error',
        event: 'http.request.failed',
        route: 'books.finalize',
        bookId: id,
        err: err instanceof Error ? { name: err.name, message: err.message, stack: err.stack } : undefined,
      })
      return NextResponse.json({ error: 'Failed to finalize book' }, { status: 500 })
    }
  },
  { limit: 'ingest' },
)
