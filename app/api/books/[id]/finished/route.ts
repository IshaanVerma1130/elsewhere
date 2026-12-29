import { NextResponse } from 'next/server'
import { and, eq, isNull } from 'drizzle-orm'
import { requireUserId } from '@/lib/auth'
import { isUnauthorized } from '@/lib/api/validation'
import { withRoute } from '@/lib/api/with-route'
import { db } from '@/lib/db'
import { books } from '@/lib/db/schema'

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

export const POST = withRoute(
  'books.finished.post',
  async (_request: Request, { params }: { params: Promise<{ id: string }> }, log) => {
    const userId = await userOr401()
    if (typeof userId !== 'string') return userId

    const { id } = await params

    try {
      const [owned] = await db
        .select({ id: books.id })
        .from(books)
        .where(and(eq(books.id, id), eq(books.userId, userId)))
        .limit(1)
      // 404, never 403: another reader's book must be indistinguishable from
      // one that does not exist.
      if (!owned) return NextResponse.json({ error: 'Not found' }, { status: 404 })

      await db
        .update(books)
        .set({ finishedAt: new Date() })
        .where(and(eq(books.id, id), eq(books.userId, userId), isNull(books.finishedAt)))

      return NextResponse.json({ ok: true })
    } catch (err) {
      log.log({
        level: 'error',
        event: 'http.request.failed',
        route: 'books.finished.post',
        bookId: id,
        err: err instanceof Error ? { name: err.name, message: err.message, stack: err.stack } : undefined,
      })
      return NextResponse.json({ error: 'Failed to mark book finished' }, { status: 500 })
    }
  },
)
