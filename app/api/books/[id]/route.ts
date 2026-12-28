import { NextResponse } from 'next/server'
import { requireUserId } from '@/lib/auth'
import { deleteBook, NotFoundError } from '@/lib/pipeline/ingest'
import { isUnauthorized } from '@/lib/api/validation'
import { withRoute } from '@/lib/api/with-route'

export const DELETE = withRoute(
  'books.delete',
  async (_request: Request, { params }: { params: Promise<{ id: string }> }, log) => {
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
    try {
      await deleteBook(userId, id)
      return NextResponse.json({ ok: true })
    } catch (err) {
      if (err instanceof NotFoundError) {
        return NextResponse.json({ error: 'Book not found' }, { status: 404 })
      }
      log.log({
        level: 'error',
        event: 'http.request.failed',
        route: 'books.delete',
        bookId: id,
        err: err instanceof Error ? { name: err.name, message: err.message, stack: err.stack } : undefined,
      })
      return NextResponse.json({ error: 'Failed to delete book' }, { status: 500 })
    }
  },
)
