import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { LogEvent } from '@/lib/log/types'

const mocks = vi.hoisted(() => ({ requireUserId: vi.fn(), events: [] as LogEvent[] }))
vi.mock('@/lib/auth', () => ({ requireUserId: mocks.requireUserId }))
vi.mock('@/lib/log', () => {
  const make = (b: Partial<LogEvent> = {}) => ({
    log: (e: LogEvent) => { mocks.events.push({ ...b, ...e }) },
    child: (x: Partial<LogEvent>) => make({ ...b, ...x }),
  })
  return { getLogger: () => make() }
})
// This file is a route-logic unit test, not an integration test: it makes
// no request carry x-forwarded-for, so every call here would otherwise
// share one IP-hashed key against the REAL rate_limits table (withRoute's
// new `{ limit: 'logs' }`). The 70-call flood below would saturate that
// real, persistent bucket and 429 every later test in this file (and any
// other file that runs within the same 60s window) — a false failure with
// nothing to do with the route logic under test here. `consume` itself is
// covered by lib/ratelimit/__tests__/limiter.test.ts against the real DB;
// this file only needs it out of the way so the pre-existing per-user
// in-memory flood test below still exercises what it names.
vi.mock('@/lib/ratelimit', () => ({
  consume: vi.fn().mockResolvedValue({ allowed: true, retryAfterSeconds: 0 }),
}))

import { POST } from '@/app/api/logs/route'

const post = (body: unknown) =>
  new Request('http://localhost/api/logs', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })

const ev = (event = 'app.client.error') => ({ level: 'error', event })

beforeEach(() => {
  mocks.requireUserId.mockReset()
  mocks.events.length = 0
})

describe('POST /api/logs', () => {
  it('answers 401 when signed out', async () => {
    mocks.requireUserId.mockRejectedValue(new Error('UNAUTHORIZED'))
    expect((await POST(post({ events: [ev()] }), {})).status).toBe(401)
  })

  it('accepts a batch and forwards each event', async () => {
    mocks.requireUserId.mockResolvedValue('u1')
    const res = await POST(post({ events: [ev('a'), ev('b')] }), {})
    expect(res.status).toBe(202)
    expect(mocks.events.map((e) => e.event)).toEqual(expect.arrayContaining(['a', 'b']))
  })

  it('refuses funnel steps only the server can witness', async () => {
    // A client could otherwise forge "upload succeeded" or "note created"
    // for itself and skew the funnel; the steps only the browser sees
    // (first play, focus mode) still come through.
    mocks.requireUserId.mockResolvedValue('u1')
    await POST(post({ events: [ev('funnel.note_created'), ev('funnel.first_play')] }), {})
    expect(mocks.events.map((e) => e.event)).not.toContain('funnel.note_created')
    expect(mocks.events.map((e) => e.event)).toContain('funnel.first_play')
  })

  it('stamps the authenticated userId, ignoring any the client sent', async () => {
    // A client must not be able to attribute its events to another user.
    mocks.requireUserId.mockResolvedValue('u1')
    await POST(post({ events: [{ ...ev('a'), userId: 'someone-else' }] }), {})
    expect(mocks.events.find((e) => e.event === 'a')!.userId).toBe('u1')
  })

  it('marks events as client-origin so they are distinguishable', async () => {
    mocks.requireUserId.mockResolvedValue('u1')
    await POST(post({ events: [ev('a')] }), {})
    expect(mocks.events.find((e) => e.event === 'a')!.origin).toBe('client')
  })

  it('rejects a batch larger than 50 events', async () => {
    mocks.requireUserId.mockResolvedValue('u1')
    const res = await POST(post({ events: Array.from({ length: 51 }, () => ev()) }), {})
    expect(res.status).toBe(400)
  })

  it('rejects a body over 64KB without parsing it', async () => {
    mocks.requireUserId.mockResolvedValue('u1')
    const huge = JSON.stringify({ events: [{ ...ev(), pad: 'x'.repeat(70_000) }] })
    expect((await POST(post(huge), {})).status).toBe(413)
  })

  it('rejects on Content-Length before reading the body at all', async () => {
    mocks.requireUserId.mockResolvedValue('u1')
    const req = new Request('http://localhost/api/logs', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': String(70_000) },
      body: JSON.stringify({ events: [ev()] }),
    })
    const textSpy = vi.spyOn(req, 'text')
    const res = await POST(req, {})
    expect(res.status).toBe(413)
    expect(textSpy).not.toHaveBeenCalled()
  })

  it('rejects malformed JSON with 400, not 500', async () => {
    mocks.requireUserId.mockResolvedValue('u1')
    expect((await POST(post('{not json'), {})).status).toBe(400)
  })

  it('rate-limits a flood to 429', async () => {
    mocks.requireUserId.mockResolvedValue('flood-user')
    let last = 0
    for (let i = 0; i < 70; i += 1) last = (await POST(post({ events: [ev()] }), {})).status
    expect(last).toBe(429)
  })

  it("never logs a client-forged requestId; stamps the server's own", async () => {
    mocks.requireUserId.mockResolvedValue('u1')
    await POST(post({ events: [{ ...ev('a'), requestId: 'FORGED' }] }), {})
    const completion = mocks.events.find((e) => e.event === 'http.request.completed')!
    const forwarded = mocks.events.find((e) => e.event === 'a')!
    expect(forwarded.requestId).not.toBe('FORGED')
    expect(forwarded.requestId).toBe(completion.requestId)
  })

  it('drops malformed events and reports the count actually logged', async () => {
    mocks.requireUserId.mockResolvedValue('u1')
    const res = await POST(
      post({ events: [ev('a'), { event: 'missing-level' }, { level: 'error' }] }),
      {},
    )
    expect(res.status).toBe(202)
    const body = await res.json()
    expect(body.accepted).toBe(1)
    expect(mocks.events.map((e) => e.event)).toContain('a')
    expect(mocks.events.map((e) => e.event)).not.toContain('missing-level')
  })
})

describe('POST /api/logs with a body that is valid JSON but not an object', () => {
  // JSON.parse('null') succeeds, and reading .events off null throws a
  // TypeError that escaped to withRoute and came back as a 500 - reporting a
  // server fault for a plainly bad request.
  beforeEach(() => {
    mocks.requireUserId.mockResolvedValue('user-1')
  })

  it('answers 400 for a null body, not 500', async () => {
    const res = await POST(post('null'), {})
    expect(res.status).toBe(400)
  })

  it('answers 400 for a bare string body', async () => {
    const res = await POST(post('"nope"'), {})
    expect(res.status).toBe(400)
  })

  it('answers 400 for a top-level array', async () => {
    const res = await POST(post('[{"level":"error","event":"x"}]'), {})
    expect(res.status).toBe(400)
  })

  it('still accepts a well-formed batch', async () => {
    const res = await POST(post({ events: [ev()] }), {})
    expect(res.status).toBe(202)
  })
})
