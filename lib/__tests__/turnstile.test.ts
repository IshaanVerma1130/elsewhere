import { describe, it, expect, vi, afterEach } from 'vitest'
import { passesTurnstile } from '../turnstile'

afterEach(() => vi.unstubAllGlobals())

describe('passesTurnstile', () => {
  it('lets everyone through when no secret is configured, and never calls Cloudflare', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    expect(await passesTurnstile(null, undefined)).toBe(true)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('fails closed once a secret is set: no token, a refusal, or Cloudflare down all deny', async () => {
    // A check that waves people through when it cannot be answered is no
    // check, so every way the answer can fail to arrive must read as "no".
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    expect(await passesTurnstile(null, 's')).toBe(false)
    expect(await passesTurnstile('', 's')).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()

    fetchMock.mockResolvedValueOnce(Response.json({ success: false }))
    expect(await passesTurnstile('tok', 's')).toBe(false)

    fetchMock.mockRejectedValueOnce(new Error('network'))
    expect(await passesTurnstile('tok', 's')).toBe(false)

    fetchMock.mockResolvedValueOnce(Response.json({ success: true }))
    expect(await passesTurnstile('tok', 's')).toBe(true)
    const body = (fetchMock.mock.calls.at(-1)![1] as RequestInit).body as URLSearchParams
    expect(body.get('secret')).toBe('s')
    expect(body.get('response')).toBe('tok')
  })
})
