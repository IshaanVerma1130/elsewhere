import { sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { callerKey } from '@/lib/api/with-route'
import { consume } from '@/lib/ratelimit'
import { CLASSES } from '@/lib/ratelimit/classes'

export const dynamic = 'force-dynamic'

// A monitor that caches this is not monitoring anything: a CDN or proxy
// holding a 200 would keep reporting health straight through an outage,
// and the 503 is the one answer that must never be reused either.
const NO_STORE = { 'Cache-Control': 'no-store' }

/**
 * Liveness, for an uptime monitor that cannot sign in.
 *
 * Deliberately public and deliberately mute: a status and nothing
 * else. Version numbers, hostnames and error text here would make this
 * a free fingerprint of the stack.
 *
 * Deliberately NOT wrapped in `withRoute`: an uptime monitor polling
 * this every five minutes would write ~288 log lines a day into the
 * 500-event ring buffer, flushing out the real events that buffer
 * exists to hold. Keep this a plain exported `GET`.
 *
 * But the limiter lives inside `withRoute`, so staying out of the
 * wrapper used to mean staying out of the limiter — and this is the one
 * endpoint that needs no session. Every request touches the database,
 * and on a pooled connection (`max: 1`) a flood of them starves the
 * pool; `consume()` then fails, and it fails OPEN, so the unauthenticated
 * endpoint becomes a lever for turning off the rate limit on every other
 * route. Hence the direct `consume()` call: the limit, without the log
 * volume.
 */
export async function GET(request: Request): Promise<Response> {
  const { key } = callerKey(request, 'health')
  const { allowed, retryAfterSeconds } = await consume(
    key,
    CLASSES.health.limit,
    CLASSES.health.windowSeconds,
  )
  if (!allowed) {
    // No body at all: a refusal is not an invitation to learn anything.
    return new Response(null, {
      status: 429,
      headers: { ...NO_STORE, 'Retry-After': String(retryAfterSeconds) },
    })
  }

  try {
    await db.execute(sql`select 1`)
    return Response.json({ status: 'ok' }, { headers: NO_STORE })
  } catch {
    return Response.json({ status: 'degraded' }, { status: 503, headers: NO_STORE })
  }
}
