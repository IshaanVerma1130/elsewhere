import { NextResponse } from 'next/server'
import { requireUserId } from '@/lib/auth'
import { isUnauthorized } from '@/lib/api/validation'
import { NotFoundError } from '@/lib/pipeline/ingest'
import { chapterContent, requestedChapterIds } from '@/lib/reader/chapter-content'
import { withRoute } from '@/lib/api/with-route'

/** The chapters the book page held back: GET ?ids=a,b,c. */
export const GET = withRoute(
  'books.chapter-content.get',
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
    const ids = requestedChapterIds(new URL(request.url).searchParams.get('ids'))

    try {
      return NextResponse.json({ chapters: await chapterContent(userId, id, ids) })
    } catch (err) {
      if (err instanceof NotFoundError) {
        return NextResponse.json({ error: 'Book not found' }, { status: 404 })
      }
      log.log({
        level: 'error',
        event: 'http.request.failed',
        route: 'books.chapter-content.get',
        bookId: id,
        err: err instanceof Error ? { name: err.name, message: err.message, stack: err.stack } : undefined,
      })
      return NextResponse.json({ error: 'Failed to load chapters' }, { status: 500 })
    }
  },
)
