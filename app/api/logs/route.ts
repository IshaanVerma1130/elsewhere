import { NextResponse } from 'next/server'
import { auth, requireUserId } from '@/lib/auth'
import { isAdminEmail } from '@/lib/admin'
import { isUnauthorized, asRecord } from '@/lib/api/validation'
import { withRoute } from '@/lib/api/with-route'
import { logDir, type LogEvent } from '@/lib/log'
import { parseLogQuery } from '@/lib/log/query'
import { readLogs } from '@/lib/log/reader'
import { browserMaySend } from '@/lib/log/funnel'

const MAX_BODY_BYTES = 64 * 1024
const MAX_BATCH = 50
const RATE_LIMIT = 60
const WINDOW_MS = 60_000

// Per-process and in memory on purpose: a shared store would put a database
// write in the logging path, and the spec rules out a log sink that shares a
// failure mode with the database.
const hits = new Map<string, number[]>()

function overLimit(userId: string): boolean {
  const now = Date.now()
  const recent = (hits.get(userId) ?? []).filter((t) => now - t < WINDOW_MS)
  recent.push(now)
  hits.set(userId, recent)
  return recent.length > RATE_LIMIT
}

// The response's `accepted` count must reflect what was actually logged, not
// the raw batch size: an event missing `level` or `event` is meaningless to
// the log (it has nothing to filter or grep on), so it is dropped here and
// left out of the count rather than silently inflating it.
function isWellFormed(e: unknown): e is LogEvent {
  return (
    !!e &&
    typeof e === 'object' &&
    typeof (e as { level?: unknown }).level === 'string' &&
    typeof (e as { event?: unknown }).event === 'string' &&
    (e as { event: string }).event.length > 0
  )
}

export const POST = withRoute(
  'logs.ingest',
  async (request: Request, _context: unknown, log, requestId) => {
    let userId: string
    try {
      userId = await requireUserId()
    } catch (err) {
      if (isUnauthorized(err)) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
      }
      return NextResponse.json({ error: 'Authentication check failed' }, { status: 500 })
    }

    if (overLimit(userId)) {
      return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
    }

    // Cheap guard: reject on the declared Content-Length before reading any
    // of the body into memory at all. This is the check that actually
    // protects a memory-constrained host from a multi-megabyte upload.
    const contentLength = Number(request.headers.get('content-length'))
    if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
      return NextResponse.json({ error: 'Payload too large' }, { status: 413 })
    }

    const raw = await request.text()
    // Backstop: Content-Length can be absent or wrong, so the body is
    // re-measured after the read. Measured in bytes (Buffer.byteLength), not
    // raw.length (UTF-16 code units), so this uses the same unit as the
    // header check above and a multi-byte payload can't sneak under the cap.
    if (Buffer.byteLength(raw, 'utf8') > MAX_BODY_BYTES) {
      return NextResponse.json({ error: 'Payload too large' }, { status: 413 })
    }

    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
    }

    // asRecord rather than a bare cast: JSON.parse('null') succeeds, and
    // reading .events off null throws a TypeError that escapes to withRoute
    // and becomes a 500 for what is plainly a bad request.
    let body: Record<string, unknown>
    try {
      body = asRecord(parsed)
    } catch {
      return NextResponse.json({ error: 'Request body must be a JSON object' }, { status: 400 })
    }
    const events = body.events
    if (!Array.isArray(events)) {
      return NextResponse.json({ error: 'events must be an array' }, { status: 400 })
    }
    if (events.length > MAX_BATCH) {
      return NextResponse.json({ error: `At most ${MAX_BATCH} events per request` }, { status: 400 })
    }

    let accepted = 0
    for (const e of events) {
      if (!isWellFormed(e)) continue
      // Funnel steps the server witnesses are its to log, not the client's.
      if (!browserMaySend(e.event)) continue
      // requestId, userId and origin are stamped by the server, spread AFTER
      // the client's fields: a client must not be able to forge a trace id
      // (which an incident responder greps verbatim), attribute its events
      // to another user, or forge a server origin. The client's own
      // `requestId`, if any, is discarded here, not merged.
      const { requestId: _clientRequestId, ...rest } = e as LogEvent & { requestId?: unknown }
      log.log({ ...rest, requestId, userId, origin: 'client' })
      accepted += 1
    }

    return NextResponse.json({ accepted }, { status: 202 })
  },
  { limit: 'logs' },
)

/**
 * Reads the file log back, with filters (see lib/log/query.ts):
 * `level` (`error`, `warn,error`, `warn+`), `since`/`until` (ISO or `15m`,
 * `2h`, `1d`), `event` (exact or `prefix*`), `route`, `requestId`, `userId`,
 * `bookId`, `status`, `minDurationMs`, `q`, `limit`, `order`, and
 * `format=ndjson`. Page backwards by passing the response's `nextUntil` as
 * `until`.
 *
 * Operator-only, and a 404 to everyone else: the log holds every user's
 * request ids, book ids and error messages, and a 403 would confirm the
 * endpoint exists. Same rule as the /logs page.
 */
export const GET = withRoute(
  'logs.read',
  async (request: Request) => {
    try {
      await requireUserId()
    } catch (err) {
      if (isUnauthorized(err)) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
      }
      return NextResponse.json({ error: 'Authentication check failed' }, { status: 500 })
    }
    const session = await auth()
    if (!isAdminEmail(session?.user?.email, { ADMIN_EMAILS: process.env.ADMIN_EMAILS })) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 })
    }

    const url = new URL(request.url)
    const parsed = parseLogQuery(url.searchParams)
    if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 })

    const dir = logDir(process.env)
    if (!dir) {
      return NextResponse.json({ error: 'File logging is off. Set LOG_DIR.' }, { status: 503 })
    }

    const page = await readLogs(dir, parsed.query)
    if (url.searchParams.get('format') === 'ndjson') {
      return new Response(page.events.map((e) => JSON.stringify(e)).join('\n') + (page.events.length ? '\n' : ''), {
        headers: {
          'content-type': 'application/x-ndjson',
          'x-has-more': String(page.hasMore),
          ...(page.nextUntil ? { 'x-next-until': page.nextUntil } : {}),
        },
      })
    }
    return NextResponse.json({ count: page.events.length, ...page })
  },
  { limit: 'logs' },
)
