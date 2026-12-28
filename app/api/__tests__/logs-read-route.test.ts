import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const mocks = vi.hoisted(() => ({ requireUserId: vi.fn(), auth: vi.fn(), dir: '' }))
vi.mock('@/lib/auth', () => ({ requireUserId: mocks.requireUserId, auth: mocks.auth }))
vi.mock('@/lib/log', () => {
  const make = () => ({ log: () => {}, child: () => make() })
  return { getLogger: () => make(), logDir: () => mocks.dir || null }
})
vi.mock('@/lib/ratelimit', () => ({
  consume: vi.fn().mockResolvedValue({ allowed: true, retryAfterSeconds: 0 }),
}))

import { GET } from '@/app/api/logs/route'

const get = (qs = '') => GET(new Request(`http://localhost/api/logs${qs}`), {})

beforeEach(() => {
  mocks.requireUserId.mockReset().mockResolvedValue('u1')
  mocks.auth.mockReset().mockResolvedValue({ user: { email: 'op@example.com' } })
  mocks.dir = mkdtempSync(join(tmpdir(), 'logroute-'))
  writeFileSync(
    join(mocks.dir, 'app.log'),
    JSON.stringify({ level: 'error', event: 'boom', ts: '2026-10-07T12:00:00Z' }) + '\n' +
      JSON.stringify({ level: 'info', event: 'fine', ts: '2026-10-07T12:00:01Z' }) + '\n',
  )
  process.env.ADMIN_EMAILS = 'op@example.com'
})
afterEach(() => {
  rmSync(mocks.dir, { recursive: true, force: true })
  delete process.env.ADMIN_EMAILS
})

describe('GET /api/logs', () => {
  it('answers 404 to a signed-in user who is not an operator, never 403', async () => {
    // The log holds every user's request and book ids; a 403 would confirm
    // the endpoint exists.
    mocks.auth.mockResolvedValue({ user: { email: 'someone@example.com' } })
    expect((await get()).status).toBe(404)
  })

  it('gives the operator the filtered events, and a 400 for a filter it cannot read', async () => {
    const res = await get('?level=error')
    expect(res.status).toBe(200)
    const body = (await res.json()) as { events: { event: string }[] }
    expect(body.events.map((e) => e.event)).toEqual(['boom'])
    expect((await get('?level=eror')).status).toBe(400)
  })
})
