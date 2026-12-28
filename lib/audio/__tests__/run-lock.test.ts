import { describe, it, expect, vi, afterEach } from 'vitest'
import { reserveGenerateRun } from '../run-lock'

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })

/** The server as a reloaded page meets it: the dead page's reservation is still there. */
function serverWithLeftover() {
  let reserved = true
  const calls: string[] = []
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    calls.push(`${method} ${url}`)
    if (url.endsWith('/reservation') && method === 'POST') {
      if (reserved) return json(409, { error: 'busy' })
      reserved = true
      return json(201, { id: 'r2' })
    }
    if (url.endsWith('/renditions')) return json(200, { reservation: reserved ? { deviceId: 'this-device' } : null })
    if (url.endsWith('/reservation') && method === 'DELETE') {
      reserved = false
      return json(200, {})
    }
    return json(404, {})
  })
  vi.stubGlobal('fetch', fetchMock)
  return calls
}

function locksHolding(names: string[]) {
  vi.stubGlobal('navigator', { locks: { query: async () => ({ held: names.map((name) => ({ name })) }) } })
}

afterEach(() => vi.unstubAllGlobals())

describe('reserving a run after a reload', () => {
  // Regression: reloading mid-generation on a cloud book left the dead
  // page's reservation in place, and Resume was refused "already moving or
  // generating" for about two minutes, until it settled by itself.
  it('releases this device’s leftover reservation when no tab is running the book, and reserves again', async () => {
    const calls = serverWithLeftover()
    locksHolding([])
    const { res } = await reserveGenerateRun('b1', 'this-device', { voiceId: 'af_heart' })
    expect(res.status).toBe(201)
    expect(calls).toContain('DELETE /api/books/b1/reservation')
  })

  it('leaves the reservation alone while another tab of this browser is running the book', async () => {
    const calls = serverWithLeftover()
    locksHolding(['audiobook-run:b1'])
    const { res, detail } = await reserveGenerateRun('b1', 'this-device', { voiceId: 'af_heart' })
    expect(res.status).toBe(409)
    expect(detail.error).toBe('busy')
    expect(calls.some((c) => c.startsWith('DELETE'))).toBe(false)
  })
})
