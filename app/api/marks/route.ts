import { NextResponse } from 'next/server'
import { requireUserId } from '@/lib/auth'
import { isUnauthorized, ValidationError } from '@/lib/api/validation'
import { addMark, hasNote } from '@/lib/reader/highlights'
import { NotFoundError } from '@/lib/pipeline/ingest'
import { withRoute } from '@/lib/api/with-route'
import { funnel } from '@/lib/log/funnel'

export const POST = withRoute('marks.create', async (request: Request, _ctx, log) => {
  let userId: string
  try {
    userId = await requireUserId()
  } catch (err) {
    if (isUnauthorized(err)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    return NextResponse.json({ error: 'Authentication check failed' }, { status: 500 })
  }

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const b = (body ?? {}) as Record<string, unknown>
  try {
    const mark = await addMark(userId, {
      chunkId: String(b.chunkId ?? ''),
      start: Number(b.start),
      end: Number(b.end),
      colour: b.colour as never,
      style: b.style as never,
      note: typeof b.note === 'string' ? b.note : null,
    })
    if (hasNote(mark.note)) log.log(funnel('funnel.note_created', { userId, bookId: mark.bookId }))
    return NextResponse.json(mark, { status: 201 })
  } catch (err) {
    if (err instanceof ValidationError) {
      return NextResponse.json({ error: err.message }, { status: 400 })
    }
    // 404 rather than 403: another account's chunk must be
    // indistinguishable from one that does not exist.
    if (err instanceof NotFoundError) {
      return NextResponse.json({ error: 'Chunk not found' }, { status: 404 })
    }
    log.log({
      level: 'error',
      event: 'http.request.failed',
      route: 'marks.create',
      err: err instanceof Error ? { name: err.name, message: err.message, stack: err.stack } : undefined,
    })
    return NextResponse.json({ error: 'Could not save the mark' }, { status: 500 })
  }
})
