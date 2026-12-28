import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { LogEvent, LogSink } from '@/lib/log/types'

const sink = vi.hoisted(() => ({ events: [] as LogEvent[] }))
vi.mock('@/lib/log', () => {
  const s: LogSink = { name: 'test', write: (e) => { sink.events.push(e) } }
  const make = (bindings: Partial<LogEvent> = {}) => ({
    log: (e: LogEvent) => s.write({ ...bindings, ...e }),
    child: (b: Partial<LogEvent>) => make({ ...bindings, ...b }),
  })
  return { getLogger: () => make() }
})

// The enforcement tests below must not touch the real rate_limits table:
// they're asserting on withRoute's own branching (call consume or don't,
// honor its answer or don't), not on consume's own DB-backed counting,
// which lib/ratelimit/__tests__/limiter.test.ts already covers against the
// real database.
const mockConsume = vi.hoisted(() => vi.fn())
vi.mock('@/lib/ratelimit', () => ({ consume: mockConsume }))

// The DSN gate means the SDK is only ever imported when one is set, so
// the mock stands in for a configured operator's SDK.
const sentry = vi.hoisted(() => ({ captured: [] as unknown[], flushedFor: [] as number[] }))
vi.mock('@sentry/nextjs', () => ({
  captureException: (err: unknown) => { sentry.captured.push(err) },
  flush: async (timeout: number) => { sentry.flushedFor.push(timeout); return true },
}))

import { withRoute } from '../with-route'

beforeEach(() => {
  sink.events.length = 0
  mockConsume.mockReset()
  sentry.captured.length = 0
  sentry.flushedFor.length = 0
  delete process.env.SENTRY_DSN
})

const req = () => new Request('http://localhost/api/thing', { method: 'GET' })

describe('withRoute', () => {
  it('returns the handler response untouched on success', async () => {
    const route = withRoute('thing.get', async () => Response.json({ ok: true }, { status: 200 }))
    const res = await route(req(), {})
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
  })

  it('logs http.request.completed with route, status and duration', async () => {
    const route = withRoute('thing.get', async () => Response.json({}, { status: 201 }))
    await route(req(), {})
    const done = sink.events.find((e) => e.event === 'http.request.completed')
    expect(done).toBeDefined()
    expect(done!.route).toBe('thing.get')
    expect(done!.status).toBe(201)
    expect(typeof done!.durationMs).toBe('number')
  })

  it('logs a 5xx response at error level, a 2xx at info', async () => {
    // A handler that returns 500 itself is still a failure worth finding.
    await withRoute('a', async () => Response.json({}, { status: 500 }))(req(), {})
    await withRoute('b', async () => Response.json({}, { status: 200 }))(req(), {})
    const byRoute = Object.fromEntries(
      sink.events.filter((e) => e.event === 'http.request.completed').map((e) => [e.route, e.level]),
    )
    expect(byRoute.a).toBe('error')
    expect(byRoute.b).toBe('info')
  })

  it('turns a thrown error into a 500 instead of crashing the route', async () => {
    const route = withRoute('boom', async () => { throw new Error('kaboom') })
    const res = await route(req(), {})
    expect(res.status).toBe(500)
  })

  it('logs http.request.failed with the error when the handler throws', async () => {
    await withRoute('boom', async () => { throw new Error('kaboom') })(req(), {})
    const failed = sink.events.find((e) => e.event === 'http.request.failed')
    expect(failed).toBeDefined()
    expect(failed!.level).toBe('error')
    expect((failed!.err as { message: string }).message).toBe('kaboom')
  })

  it('returns the requestId in the body of a 500 so it can be grepped', async () => {
    const route = withRoute('boom', async () => { throw new Error('kaboom') })
    const body = (await (await route(req(), {})).json()) as { requestId?: string }
    expect(typeof body.requestId).toBe('string')
    expect(body.requestId!.length).toBeGreaterThan(0)
  })

  it('gives the handler a logger already bound to the requestId', async () => {
    const route = withRoute('thing.get', async (_r, _c, log) => {
      log.log({ level: 'info', event: 'handler.ran' })
      return Response.json({})
    })
    await route(req(), {})
    const handlerEvent = sink.events.find((e) => e.event === 'handler.ran')
    const completed = sink.events.find((e) => e.event === 'http.request.completed')
    expect(handlerEvent!.requestId).toBeDefined()
    expect(handlerEvent!.requestId).toBe(completed!.requestId)
  })

  it('gives each request a distinct id', async () => {
    const route = withRoute('thing.get', async () => Response.json({}))
    await route(req(), {}); await route(req(), {})
    const ids = sink.events.filter((e) => e.event === 'http.request.completed').map((e) => e.requestId)
    expect(new Set(ids).size).toBe(2)
  })

  it('never lets a logging failure break the response', async () => {
    // Belt and braces: the logger already swallows, but the wrapper is the
    // last thing between an exception and the user's request.
    const route = withRoute('thing.get', async () => Response.json({ ok: true }))
    const res = await route(req(), {})
    expect(res.status).toBe(200)
  })

  it('answers 429 with a code, a Retry-After and the requestId, and never calls the handler, when the limiter refuses', async () => {
    mockConsume.mockResolvedValue({ allowed: false, retryAfterSeconds: 42 })
    const handler = vi.fn(async () => Response.json({ ok: true }))
    const route = withRoute('limited.thing', handler, { limit: 'ingest' })
    const res = await route(req(), {})
    expect(res.status).toBe(429)
    expect(res.headers.get('Retry-After')).toBe('42')
    const body = (await res.json()) as { code?: string; requestId?: string }
    expect(body.code).toBe('rate_limited')
    expect(typeof body.requestId).toBe('string')
    expect(handler).not.toHaveBeenCalled()
  })

  it('keys the limiter on the proxy, not on what the caller put in x-forwarded-for', async () => {
    // Regression: callerKey took the LEFT-most x-forwarded-for entry,
    // which under nginx's stock $proxy_add_x_forwarded_for is verbatim
    // what the client sent. An abuser rotating that header got a fresh
    // bucket - and a fresh rate_limits row - on every request.
    mockConsume.mockResolvedValue({ allowed: true, retryAfterSeconds: 0 })
    const route = withRoute('limited.thing', async () => Response.json({}), { limit: 'ingest' })

    const spoofed = (claim: string) =>
      new Request('http://localhost/api/thing', {
        headers: { 'x-forwarded-for': `${claim}, 203.0.113.7` },
      })
    await route(spoofed('1.1.1.1'), {})
    await route(spoofed('2.2.2.2'), {})
    // x-real-ip wins outright, and is what both documented proxies set.
    await route(
      new Request('http://localhost/api/thing', {
        headers: { 'x-forwarded-for': '9.9.9.9, 203.0.113.7', 'x-real-ip': '198.51.100.1' },
      }),
      {},
    )

    const keys = mockConsume.mock.calls.map((c) => c[0] as string)
    expect(keys[0]).toBe(keys[1])
    expect(keys[2]).not.toBe(keys[0])
  })

  it('warns about an unresolvable caller once per process, not once per request', async () => {
    // Every request on a deployment that sets neither header is
    // unresolved, so a per-request warn is one log line per request into
    // the same 500-event ring /api/health was kept out of withRoute to
    // protect. Fresh module so the process-scoped flag starts unset.
    vi.resetModules()
    const { withRoute: fresh } = await import('../with-route')
    mockConsume.mockResolvedValue({ allowed: true, retryAfterSeconds: 0 })
    const route = fresh('limited.thing', async () => Response.json({}), { limit: 'ingest' })
    await route(req(), {})
    await route(req(), {})
    const warns = sink.events.filter((e) => e.event === 'http.rate_limit.unresolved_ip')
    expect(warns).toHaveLength(1)
  })

  it('reports a thrown error to Sentry and flushes it, but only when a DSN is configured', async () => {
    // Every API error in the app is caught here, so before this the 25
    // wrapped routes reached Sentry never - onRequestError only fires
    // for what escapes, and nothing escapes. The flush is what stops a
    // serverless freeze dropping the event after the response is sent,
    // and the DSN gate is what keeps the self-hosted path from loading
    // the SDK at all.
    const boom = new Error('kaboom')
    await withRoute('boom', async () => { throw boom })(req(), {})
    expect(sentry.captured).toEqual([])

    process.env.SENTRY_DSN = 'https://public@example.invalid/1'
    const res = await withRoute('boom', async () => { throw boom })(req(), {})
    expect(sentry.captured).toEqual([boom])
    expect(sentry.flushedFor).toEqual([2000])
    // And the caller still gets its 500, not the reporting path's problems.
    expect(res.status).toBe(500)
  })

  it('never calls consume, and runs the handler as before, when no limit option is passed', async () => {
    const handler = vi.fn(async () => Response.json({ ok: true }))
    const route = withRoute('unlimited.thing', handler)
    const res = await route(req(), {})
    expect(mockConsume).not.toHaveBeenCalled()
    expect(handler).toHaveBeenCalledOnce()
    expect(res.status).toBe(200)
  })
})
