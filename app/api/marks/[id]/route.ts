import { NextResponse } from 'next/server'
import { requireUserId } from '@/lib/auth'
import { isUnauthorized, ValidationError } from '@/lib/api/validation'
import { deleteMark, hasNote, markHasNote, updateMark } from '@/lib/reader/highlights'
import { NotFoundError } from '@/lib/pipeline/ingest'
import { withRoute } from '@/lib/api/with-route'
import { funnel } from '@/lib/log/funnel'

async function userOr401(): Promise<string | NextResponse> {
  try {
    return await requireUserId()
  } catch (err) {
    if (isUnauthorized(err)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    return NextResponse.json({ error: 'Authentication check failed' }, { status: 500 })
  }
}

export const PATCH = withRoute(
  'marks.update',
  async (request: Request, { params }: { params: Promise<{ id: string }> }, log) => {
    const userId = await userOr401()
    if (typeof userId !== 'string') return userId
    const { id } = await params

    let body: unknown
    try {
      body = await request.json()
    } catch {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
    }
    const b = (body ?? {}) as Record<string, unknown>

    try {
      // Asked before the write, only when this patch might add a note: the
      // update overwrites the old one, and the funnel counts a note's first
      // appearance, not every edit of it.
      const hadNote =
        typeof b.note === 'string' && hasNote(b.note) ? await markHasNote(userId, id) : true
      const mark = await updateMark(userId, id, {
        ...(b.colour !== undefined ? { colour: b.colour as never } : {}),
        ...(b.style !== undefined ? { style: b.style as never } : {}),
        // Present-but-null is the reader clearing the note; absent
        // leaves it untouched.
        ...('note' in b ? { note: typeof b.note === 'string' ? b.note : null } : {}),
      })
      if (!hadNote && hasNote(mark.note)) {
        log.log(funnel('funnel.note_created', { userId, bookId: mark.bookId }))
      }
      return NextResponse.json(mark)
    } catch (err) {
      if (err instanceof ValidationError) {
        return NextResponse.json({ error: err.message }, { status: 400 })
      }
      if (err instanceof NotFoundError) {
        return NextResponse.json({ error: 'Mark not found' }, { status: 404 })
      }
      log.log({
        level: 'error',
        event: 'http.request.failed',
        route: 'marks.update',
        err: err instanceof Error ? { name: err.name, message: err.message } : undefined,
      })
      return NextResponse.json({ error: 'Could not update the mark' }, { status: 500 })
    }
  },
)

export const DELETE = withRoute(
  'marks.delete',
  async (_request: Request, { params }: { params: Promise<{ id: string }> }, log) => {
    const userId = await userOr401()
    if (typeof userId !== 'string') return userId
    const { id } = await params
    try {
      await deleteMark(userId, id)
      return NextResponse.json({ ok: true })
    } catch (err) {
      if (err instanceof NotFoundError) {
        return NextResponse.json({ error: 'Mark not found' }, { status: 404 })
      }
      log.log({
        level: 'error',
        event: 'http.request.failed',
        route: 'marks.delete',
        err: err instanceof Error ? { name: err.name, message: err.message } : undefined,
      })
      return NextResponse.json({ error: 'Could not delete the mark' }, { status: 500 })
    }
  },
)
