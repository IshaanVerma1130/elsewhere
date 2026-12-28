import { getLogger, type Logger } from '@/lib/log'
import { consume } from '@/lib/ratelimit'
import { CLASSES, type LimitClass } from '@/lib/ratelimit/classes'
import { createHash } from 'node:crypto'

export type RouteHandler<C> = (
  request: Request,
  context: C,
  log: Logger,
  requestId: string,
) => Promise<Response>

/**
 * The caller's address, hashed. Never store or log a raw IP.
 *
 * Header precedence matters more than it looks, because this key is what
 * the limiter counts against and what creates a `rate_limits` row.
 *
 *   1. `x-real-ip`, because the proxies this app is actually deployed
 *      behind all SET it rather than append to it: nginx and Caddy
 *      overwrite it with the connection's peer address, and Vercel sets
 *      it too. A value the client sent cannot survive into it.
 *   2. Failing that, the RIGHT-MOST `x-forwarded-for` entry. Under
 *      nginx's stock `proxy_set_header X-Forwarded-For
 *      $proxy_add_x_forwarded_for` the header is "<what the client
 *      sent>, <peer address>", so the last entry is the one the nearest
 *      proxy appended and everything to its left is caller-supplied.
 *      Reading the LEFT-most entry — which this used to do — handed the
 *      key straight to the caller: rotating the header gave an abuser a
 *      fresh bucket on every request, defeating the limit, and a fresh
 *      table row on every request too, since `consume` runs before
 *      `requireUserId`. That is unbounded growth in a 500 MB database.
 *   3. Only with neither header, the literal string 'unknown'. Unlike a
 *      real address that does not fail safe — every caller who reaches
 *      it shares one bucket per class for the whole installation — so
 *      `wrapped` warns about it, once per process.
 *
 * This is still not a trusted-proxy allowlist. A deployment with NO
 * proxy in front of it, where the app reads these headers straight off
 * the wire, can still be spoofed; there the right answer is to put a
 * proxy in front of it, which both documented deployment targets do.
 *
 * Exported for `app/api/health/route.ts`, which is deliberately not
 * wrapped by `withRoute` but still has to be limited, and must key
 * itself exactly the way every wrapped route does.
 */
export function callerKey(request: Request, cls: LimitClass): { key: string; unresolved: boolean } {
  const realIp = request.headers.get('x-real-ip')?.trim()
  const chain = (request.headers.get('x-forwarded-for') ?? '')
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '')
  const nearestProxy = chain[chain.length - 1]
  const ip = realIp || nearestProxy || 'unknown'
  return {
    key: `${cls}:${createHash('sha256').update(ip).digest('hex').slice(0, 32)}`,
    unresolved: ip === 'unknown',
  }
}

// Once per process, not once per request. On a deployment that sets
// neither header EVERY request is unresolved, so a per-request warn is a
// log line per request — and the 500-event ring it writes into is the
// very thing /api/health was kept out of withRoute to protect.
let warnedUnresolved = false

/**
 * Adds a request id, timing, and error logging around a route handler.
 *
 * It deliberately does NOT do authentication. `app/__tests__/auth-coverage.test.ts`
 * greps every route.ts for a literal `requireUserId(` call, so moving auth in
 * here would make every route stop matching and silently kill the only
 * machine-enforced guard this app has. Handlers keep calling it themselves.
 *
 * It also does not change any handler's status mapping: a handler that
 * already catches NotFoundError and answers 404 keeps doing exactly that.
 * The wrapper only catches what escapes, which previously became an
 * unhandled rejection with no record at all.
 *
 * `options.limit` is optional and additive: a caller that passes none gets
 * exactly the old behaviour. When set, the class's IP-keyed budget is
 * checked before the handler runs at all — see `callerKey` for why the
 * class name and the hashed IP can't be confused with each other.
 */
export function withRoute<C>(
  name: string,
  handler: RouteHandler<C>,
  options: { limit?: LimitClass } = {},
) {
  return async function wrapped(request: Request, context: C): Promise<Response> {
    const requestId = crypto.randomUUID()
    const log = getLogger().child({ requestId, route: name })
    // Also the clock the limiter check below runs against: on a limited
    // route, durationMs on both the 429 and the eventual success path
    // includes the limiter's own round trip, not just the handler's.
    const started = Date.now()

    try {
      if (options.limit) {
        const cls = CLASSES[options.limit]
        const { key, unresolved } = callerKey(request, options.limit)
        if (unresolved && !warnedUnresolved) {
          // Not a failure, but a condition worth being able to grep for:
          // this request is sharing the installation-wide fallback bucket
          // rather than its own, because neither x-real-ip nor
          // x-forwarded-for was present. It is a property of the
          // deployment, not of the request, so saying it once is saying
          // it enough.
          warnedUnresolved = true
          log.log({ level: 'warn', event: 'http.rate_limit.unresolved_ip', route: name })
        }
        const { allowed, retryAfterSeconds } = await consume(key, cls.limit, cls.windowSeconds)
        if (!allowed) {
          log.log({
            level: 'warn',
            event: 'http.rate_limited',
            route: name,
            method: request.method,
            status: 429,
            durationMs: Date.now() - started,
          })
          return Response.json(
            { error: 'Too many requests', code: 'rate_limited', requestId },
            { status: 429, headers: { 'Retry-After': String(retryAfterSeconds) } },
          )
        }
      }

      const res = await handler(request, context, log, requestId)
      log.log({
        // A handler that returns 500 itself is still a failure worth finding.
        level: res.status >= 500 ? 'error' : 'info',
        event: 'http.request.completed',
        route: name,
        method: request.method,
        status: res.status,
        durationMs: Date.now() - started,
      })
      return res
    } catch (err) {
      log.log({
        level: 'error',
        event: 'http.request.failed',
        route: name,
        method: request.method,
        durationMs: Date.now() - started,
        err:
          err instanceof Error
            ? { name: err.name, message: err.message, stack: err.stack }
            : { name: 'NonError', message: String(err) },
      })
      // And to Sentry, when the operator has configured one. Without
      // this the 25 wrapped routes reach it never: instrumentation.ts's
      // onRequestError only sees what escapes a handler, and this catch
      // is what stops anything escaping. The in-memory ring above is the
      // only other record, and on Vercel it is per-instance and
      // effectively useless.
      //
      // Dynamic import INSIDE the DSN check, not a top-level one: the
      // self-hosted path must never load the SDK at all, which is the
      // same bargain instrumentation.ts's register() strikes.
      if (process.env.SENTRY_DSN) {
        try {
          const Sentry = await import('@sentry/nextjs')
          Sentry.captureException(err, {
            tags: { route: name },
            extra: { requestId, method: request.method },
          })
          // captureException only enqueues. Vercel can freeze the
          // function the moment the response is sent, before the
          // transport's POST goes out, so the event has to be flushed
          // before this returns. Bounded, because a hung transport must
          // not hold a user's 500 open indefinitely.
          await Sentry.flush(2000)
        } catch {
          // Reporting an error must never become a second error. A
          // failed flush, a failed import, a misconfigured DSN: the
          // caller still gets the 500 below, and lib/log above already
          // holds the record.
        }
      }

      // The id goes back to the caller so a user-visible failure can be
      // traced to its server-side story with one grep.
      return Response.json(
        { error: 'Internal error', requestId },
        { status: 500 },
      )
    }
  }
}
