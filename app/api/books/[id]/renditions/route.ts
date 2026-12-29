import { NextResponse } from 'next/server'
import { requireUserId } from '@/lib/auth'
import { isUnauthorized } from '@/lib/api/validation'
import { withRoute } from '@/lib/api/with-route'
import { NotFoundError } from '@/lib/pipeline/ingest'
import { renditionsSummary } from '@/lib/storage/home'

type Ctx = { params: Promise<{ id: string }> }

// Part 4 (R11c): the transfer panel's one call - where the book's audio
// lives, who is uploading it if anyone, and every rendition row, so the
// client can show "3 of 12 uploaded" without stitching several requests
// together.
export const GET = withRoute('books.renditions.get', async (_request: Request, { params }: Ctx) => {
  let userId: string
  try {
    userId = await requireUserId()
  } catch (err) {
    if (isUnauthorized(err)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    return NextResponse.json({ error: 'Authentication check failed' }, { status: 500 })
  }
  const { id } = await params

  try {
    return NextResponse.json(await renditionsSummary(userId, id))
  } catch (err) {
    // Scoped by userId inside renditionsSummary: another user's book answers
    // 404, never 403 - a 403 would confirm the row exists.
    if (err instanceof NotFoundError) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    throw err
  }
})
