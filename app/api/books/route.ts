import { LimitExceededError } from '@/lib/limits'
import { NextResponse } from 'next/server'
import { requireUserId } from '@/lib/auth'
import { createBook, DuplicateBookError, listBooks } from '@/lib/pipeline/ingest'
import { parseCreateBookBody, ValidationError, isUnauthorized } from '@/lib/api/validation'
import { withRoute } from '@/lib/api/with-route'
import { funnel } from '@/lib/log/funnel'

export const GET = withRoute('books.list', async (_request: Request, _context, log) => {
  let userId: string
  try {
    userId = await requireUserId()
  } catch (err) {
    if (isUnauthorized(err)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Authentication check failed' }, { status: 500 })
  }

  try {
    return NextResponse.json({ books: await listBooks(userId) })
  } catch (err) {
    log.log({
      level: 'error',
      event: 'http.request.failed',
      route: 'books.list',
      err: err instanceof Error ? { name: err.name, message: err.message, stack: err.stack } : undefined,
    })
    return NextResponse.json({ error: 'Failed to list books' }, { status: 500 })
  }
})

export const POST = withRoute('books.create', async (request: Request, _context, log) => {
  let userId: string
  try {
    userId = await requireUserId()
  } catch (err) {
    if (isUnauthorized(err)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Authentication check failed' }, { status: 500 })
  }

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  try {
    const input = parseCreateBookBody(body)
    return NextResponse.json(await createBook(userId, input), { status: 201 })
  } catch (err) {
    if (err instanceof LimitExceededError) {
      // 429, the same answer an exhausted provider quota gives, because
      // the browser runner already knows to park a run on it rather
      // than count it as a failed chunk.
      return NextResponse.json({ error: err.message, reason: err.reason }, { status: 429 })
    }
    if (err instanceof DuplicateBookError) {
      log.log(funnel('funnel.duplicate_blocked', { userId, bookId: err.book.id }))
      return NextResponse.json({ error: 'duplicate', book: err.book }, { status: 409 })
    }
    if (err instanceof ValidationError) {
      return NextResponse.json({ error: err.message }, { status: 400 })
    }
    log.log({
      level: 'error',
      event: 'http.request.failed',
      route: 'books.create',
      err: err instanceof Error ? { name: err.name, message: err.message, stack: err.stack } : undefined,
    })
    return NextResponse.json({ error: 'Failed to create book' }, { status: 500 })
  }
}, { limit: 'ingest' })
