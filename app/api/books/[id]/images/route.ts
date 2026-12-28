import { NextResponse } from 'next/server'
import { requireUserId } from '@/lib/auth'
import { isUnauthorized, ValidationError } from '@/lib/api/validation'
import { addBookImage, NotFoundError } from '@/lib/pipeline/ingest'
import { MAX_IMAGE_BYTES } from '@/lib/epub/parse'
import { withRoute } from '@/lib/api/with-route'

/** Only what a browser will actually render, and nothing that can carry script. */
const ALLOWED_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'image/avif',
  // Equations and diagrams in many textbooks are standalone SVG files, and
  // refusing the type left those books with holes where the formulas were.
  // Accepted only with the checks below and the sandbox policy next.config.ts
  // puts on /api/images, and drawn through <img>, where a document's script
  // never runs.
  'image/svg+xml',
])

/**
 * What makes an SVG more than a picture: script, handlers, embedded pages,
 * under a namespace prefix or not. A first filter only: XML has more ways to
 * spell these than a pattern can list, so the sandbox is what holds.
 */
const SVG_ACTIVE = /<(?:[^\s<>/]+:)?(?:script|foreignObject)|javascript:|\son[a-z]+\s*=/i

/** Long enough for any real manifest path, short enough not to be a payload. */
const MAX_HREF = 512

export const POST = withRoute(
  'books.images.add',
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
    const url = new URL(request.url)
    const href = (url.searchParams.get('href') ?? '').trim()
    const isCover = url.searchParams.get('cover') === '1'
    const mediaType = (request.headers.get('content-type') ?? '').split(';')[0].trim()

    if (!href) {
      return NextResponse.json({ error: 'href is required' }, { status: 400 })
    }
    if (href.length > MAX_HREF) {
      return NextResponse.json({ error: 'href is too long' }, { status: 400 })
    }
    if (!ALLOWED_TYPES.has(mediaType)) {
      return NextResponse.json(
        { error: `Unsupported image type: ${mediaType || 'none'}` },
        { status: 400 },
      )
    }

    const declaredLength = Number(request.headers.get('content-length'))
    if (Number.isFinite(declaredLength) && declaredLength > MAX_IMAGE_BYTES) {
      return NextResponse.json({ error: 'Image is too large' }, { status: 413 })
    }
    if (!request.body) {
      return NextResponse.json({ error: 'Could not read the image body' }, { status: 400 })
    }

    // Read as a stream and stop the moment the running total crosses the cap,
    // rather than buffering it all and measuring afterwards. The same reasoning
    // as the rendition route: this project self-hosts on a Raspberry Pi, where
    // no platform body limit exists to catch it first.
    const reader = request.body.getReader()
    const parts: Uint8Array[] = []
    let total = 0
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        if (!value) continue
        total += value.length
        if (total > MAX_IMAGE_BYTES) {
          await reader.cancel()
          return NextResponse.json({ error: 'Image is too large' }, { status: 413 })
        }
        parts.push(value)
      }
    } catch {
      return NextResponse.json({ error: 'Could not read the image body' }, { status: 400 })
    }

    const bytes = new Uint8Array(total)
    let offset = 0
    for (const part of parts) {
      bytes.set(part, offset)
      offset += part.length
    }

    if (mediaType === 'image/svg+xml' && SVG_ACTIVE.test(new TextDecoder().decode(bytes))) {
      return NextResponse.json({ error: 'SVG with script is not accepted' }, { status: 400 })
    }

    try {
      const result = await addBookImage(userId, id, { href, mediaType, bytes, isCover })
      return NextResponse.json(result)
    } catch (err) {
      if (err instanceof NotFoundError) {
        return NextResponse.json({ error: 'Book not found' }, { status: 404 })
      }
      if (err instanceof ValidationError) {
        return NextResponse.json({ error: err.message }, { status: 400 })
      }
      log.log({
        level: 'error',
        event: 'http.request.failed',
        route: 'books.images.add',
        bookId: id,
        err:
          err instanceof Error
            ? { name: err.name, message: err.message, stack: err.stack }
            : undefined,
      })
      return NextResponse.json({ error: 'Failed to store the image' }, { status: 500 })
    }
  },
)
