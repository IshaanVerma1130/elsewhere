import { NextResponse } from 'next/server'
import { requireUserId } from '@/lib/auth'
import { isUnauthorized } from '@/lib/api/validation'
import { deleteBookmark } from '@/lib/reader/bookmarks'
import { NotFoundError } from '@/lib/pipeline/ingest'
import { withRoute } from '@/lib/api/with-route'

export const DELETE = withRoute(
  'bookmarks.delete',
  async (_request: Request, { params }: { params: Promise<{ id: string }> }, log) => {
    let userId: string
    try {
      userId = await requireUserId()
    } catch (err) {
      if (isUnauthorized(err)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
      return NextResponse.json({ error: 'Authentication check failed' }, { status: 500 })
    }
    const { id } = await params
    try {
      await deleteBookmark(userId, id)
      return NextResponse.json({ ok: true })
    } catch (err) {
      if (err instanceof NotFoundError) return NextResponse.json({ error: 'Bookmark not found' }, { status: 404 })
      log.log({
        level: 'error',
        event: 'http.request.failed',
        route: 'bookmarks.delete',
        err: err instanceof Error ? { name: err.name, message: err.message } : undefined,
      })
      return NextResponse.json({ error: 'Could not delete the bookmark' }, { status: 500 })
    }
  },
)
