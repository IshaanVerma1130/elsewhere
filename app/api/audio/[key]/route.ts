import { NextResponse } from 'next/server'
import { requireUserId } from '@/lib/auth'
import { isUnauthorized } from '@/lib/api/validation'
import { getAdapters } from '@/lib/adapters'
import { canUserAccessKey } from '@/lib/audio/access'
import { withRoute } from '@/lib/api/with-route'
import { getLogger } from '@/lib/log'
import { fileResponse } from '@/lib/http/file-response'

export const GET = withRoute(
  'audio.get',
  async (request: Request, { params }: { params: Promise<{ key: string }> }) => {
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
      // Next's App Router already URL-decodes dynamic segment params before this
      // handler runs, so `key` here is already decoded — decoding it again would
      // throw a URIError on a lone '%' and crash the request. Real storage keys
      // never contain '%', so using `key` as-is changes nothing for valid
      // requests. Everything from here down — including assertSafeKey, reached
      // inside fileResponse() — stays inside this try so malformed input always
      // yields the same controlled 404 as an unknown key, never an uncaught
      // exception.
      const { key: storageKey } = await params

      // A storage key alone must never be enough to fetch audio.
      if (!(await canUserAccessKey(userId, storageKey))) {
        return NextResponse.json({ error: 'Not found' }, { status: 404 })
      }
      const { storage } = getAdapters()
      const res = await fileResponse(storage, storageKey, request, {
        contentType: 'audio/mpeg',
        cacheControl: 'private, max-age=31536000, immutable',
      })
      // The caller owns a row that says this file exists, so a missing file
      // is a real fault: thrown into the catch below, which logs it at error
      // and answers the same byte-identical 404.
      if (!res) throw new Error(`Stored audio is missing: ${storageKey}`)
      return res
    } catch (err) {
      // The 404 body stays byte-identical on purpose: another user's key must
      // remain indistinguishable from one that does not exist. But answering
      // 404 and saying nothing else meant an unmounted disk, a missing
      // LOCAL_STORAGE_DIR, an EACCES or a dead database all looked exactly
      // like an ordinary miss - the whole book plays back as "audio missing"
      // and /logs shows only http.request.completed at info, status 404.
      //
      // Everything reaching here is worth `error`: ownership was already
      // checked above and returned its own 404, so by this point the caller
      // does own a row that claims this file exists. Bounded by real
      // failures rather than by request volume.
      getLogger().log({
        level: 'error',
        event: 'audio.fetch.failed',
        userId,
        err:
          err instanceof Error
            ? { name: err.name, message: err.message, stack: err.stack }
            : { name: 'Error', message: String(err) },
      })
      return NextResponse.json({ error: 'Not found' }, { status: 404 })
    }
  },
)
