import { NextResponse } from 'next/server'
import { requireUserId } from '@/lib/auth'
import { isUnauthorized } from '@/lib/api/validation'
import { getBookImage } from '@/lib/pipeline/ingest'
import { withRoute } from '@/lib/api/with-route'
import { getFileStorage } from '@/lib/adapters'
import { fileResponse } from '@/lib/http/file-response'

export const GET = withRoute(
  'images.get',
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
    try {
      const image = await getBookImage(userId, id)
      // Byte-identical to a genuinely unknown id: another user's picture must
      // not be distinguishable from one that does not exist, which is the
      // rule every other owned read in this app follows.
      if (!image) {
        return NextResponse.json({ error: 'Not found' }, { status: 404 })
      }

      const headers = {
        contentType: image.mediaType,
        // Immutable is honest here in a way it was not for audio: an image
        // id addresses one row's bytes, and re-uploading a book creates new
        // rows with new ids rather than overwriting these. Private, because
        // the response is scoped to one reader and must never be held by a
        // shared cache.
        cacheControl: 'private, max-age=31536000, immutable',
        extra: {
          // The bytes came from a file inside someone's EPUB. Refusing to let
          // the browser second-guess the declared type is what stops a
          // mislabelled file being sniffed into something executable.
          'x-content-type-options': 'nosniff',
          // The sandbox that keeps an SVG's script from running is set in
          // next.config.ts (CSP_BOOK_IMAGE). One set here is never sent.
        },
      }
      // No storage key is the same as a missing file below: both are a row
      // that cannot serve bytes, and both fall into the catch block so they
      // answer the identical logged 404 rather than two different paths.
      if (!image.storageKey) {
        throw new Error(`Image has no storage key: ${id}`)
      }
      const res = await fileResponse(getFileStorage(), image.storageKey, request, headers)
      if (!res) throw new Error(`Stored image is missing: ${image.storageKey}`)
      return res
    } catch (err) {
      log.log({
        level: 'error',
        event: 'http.request.failed',
        route: 'images.get',
        imageId: id,
        err:
          err instanceof Error
            ? { name: err.name, message: err.message, stack: err.stack }
            : undefined,
      })
      return NextResponse.json({ error: 'Not found' }, { status: 404 })
    }
  },
)
