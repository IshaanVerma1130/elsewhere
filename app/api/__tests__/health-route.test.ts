import { describe, it, expect, vi, beforeEach } from 'vitest'

// The limiter's own counting is covered against the real database in
// lib/ratelimit/__tests__/limiter.test.ts. What matters here is that this
// route — the one endpoint outside withRoute, and so outside the limiter —
// asks at all, and honours the answer.
const mockConsume = vi.hoisted(() => vi.fn())
vi.mock('@/lib/ratelimit', () => ({ consume: mockConsume }))

import { GET } from '@/app/api/health/route'

beforeEach(() => {
  mockConsume.mockReset()
})

describe('the health endpoint', () => {
  it('answers without a session, says nothing diagnostic, and is never cached', async () => {
    // An uptime monitor cannot sign in. It also must not become a way
    // to fingerprint the stack, so the body carries a status and
    // nothing else — and a cached 200 would report health straight
    // through an outage.
    mockConsume.mockResolvedValue({ allowed: true, retryAfterSeconds: 0 })
    const res = await GET(new Request('http://localhost/api/health'))
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    const body = await res.json()
    expect(body.status).toBe('ok')
    expect(Object.keys(body).sort()).toEqual(['status'])
  })

  it('refuses a flood, because an unlimited public endpoint disables the limiter', async () => {
    // It is public, unauthenticated, and hits the database on every
    // request. Saturating the pool makes consume() throw, and consume()
    // fails open — so flooding this one route lifts the limit on every
    // other one.
    mockConsume.mockResolvedValue({ allowed: false, retryAfterSeconds: 30 })
    const res = await GET(new Request('http://localhost/api/health'))
    expect(res.status).toBe(429)
    expect(res.headers.get('Retry-After')).toBe('30')
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect(await res.text()).toBe('')
  })
})
