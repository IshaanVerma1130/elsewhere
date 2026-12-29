import { NextResponse } from 'next/server'
import { requireUserId } from '@/lib/auth'
import { NotFoundError } from '@/lib/pipeline/ingest'
import { upgradeFormatting } from '@/lib/book/upgrade'
import { parseUpgradeBody, ValidationError, isUnauthorized } from '@/lib/api/validation'
import { withRoute } from '@/lib/api/with-route'

/**
 * Upgrade formatting (lib/book/upgrade.ts). The whole book comes in one
 * request, so the match is checked over all of it before anything is
 * written; gzipped by the browser, because a book's text and markup
 * together run to megabytes and compress about sixfold.
 */
const MAX_INFLATED = 64 * 1024 * 1024

async function inflate(request: Request): Promise<unknown> {
  if (!request.body) throw new ValidationError('Empty body')
  const reader = request.body.pipeThrough(new DecompressionStream('gzip')).getReader()
  const parts: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > MAX_INFLATED) {
      await reader.cancel()
      throw new ValidationError('Book is too large')
    }
    parts.push(value)
  }
  return JSON.parse(await new Blob(parts as BlobPart[]).text())
}

export const POST = withRoute(
  'books.formatting',
  async (request: Request, { params }: { params: Promise<{ id: string }> }) => {
    let userId: string
    try {
      userId = await requireUserId()
    } catch (err) {
      if (isUnauthorized(err)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
      return NextResponse.json({ error: 'Authentication check failed' }, { status: 500 })
    }
    const { id } = await params

    let input: ReturnType<typeof parseUpgradeBody>
    try {
      input = parseUpgradeBody(await inflate(request))
    } catch (err) {
      const message = err instanceof ValidationError ? err.message : 'Invalid body'
      return NextResponse.json({ error: message }, { status: 400 })
    }

    try {
      return NextResponse.json(await upgradeFormatting(userId, id, input))
    } catch (err) {
      if (err instanceof NotFoundError) return NextResponse.json({ error: 'Book not found' }, { status: 404 })
      throw err
    }
  },
  { limit: 'ingest' },
)
