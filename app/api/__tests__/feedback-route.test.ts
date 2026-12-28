import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const mocks = vi.hoisted(() => ({ requireUserId: vi.fn(), auth: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireUserId: mocks.requireUserId, auth: mocks.auth }))
// The limiter is covered against the real database in lib/ratelimit; here it
// would only key every call on one shared bucket.
vi.mock('@/lib/ratelimit', () => ({
  consume: vi.fn().mockResolvedValue({ allowed: true, retryAfterSeconds: 0 }),
}))

import { POST } from '@/app/api/feedback/route'

const send = vi.fn()

beforeEach(() => {
  mocks.requireUserId.mockResolvedValue('u1')
  mocks.auth.mockResolvedValue({ user: { email: 'reader@example.com' } })
  send.mockReset().mockResolvedValue(new Response('{"id":"x"}', { status: 200 }))
  vi.stubGlobal('fetch', send)
  vi.stubEnv('RESEND_API_KEY', 're_test')
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

const post = (fields: Record<string, string>, files: File[] = []) => {
  const body = new FormData()
  for (const [k, v] of Object.entries(fields)) body.set(k, v)
  for (const f of files) body.append('files', f)
  return POST(new Request('http://localhost/api/feedback', { method: 'POST', body }), {})
}

describe('POST /api/feedback', () => {
  it('mails the operator with the reader as reply-to and the files attached', async () => {
    const png = new File([new Uint8Array([1, 2, 3])], 'bad\r\nBcc: x@y.z.png', { type: 'image/png' })
    const res = await post({ message: 'The player\r\nBcc: evil@example.com stops', page: '/library' }, [png])

    expect(res.status).toBe(200)
    const [url, init] = send.mock.calls[0]
    expect(url).toBe('https://api.resend.com/emails')
    const mail = JSON.parse(init.body)
    expect(mail.to).toEqual(['contact@listenelsewhere.com'])
    expect(mail.reply_to).toBe('reader@example.com')
    // A line break in the message must not become a header in the mail.
    expect(mail.subject).not.toMatch(/[\r\n]/)
    expect(mail.attachments).toEqual([{ filename: expect.not.stringMatching(/[\r\n]/), content: 'AQID' }])
  })

  it('escapes what the reader wrote in the HTML part, so the inbox never renders it', async () => {
    // Without the escape, a pasted <img> in a feedback message runs in the operator's mail client.
    await post({ message: 'see <img src=x onerror=alert(1)> please', page: '/library' })

    const mail = JSON.parse(send.mock.calls[0][1].body)
    expect(mail.html).not.toContain('<img')
    expect(mail.html).toContain('&lt;img')
  })

  it('refuses a file that is not a plain image or video, without sending', async () => {
    // An SVG is an image to a browser and a script to a mail client.
    const svg = new File(['<svg onload=alert(1)/>'], 'x.svg', { type: 'image/svg+xml' })
    const res = await post({ message: 'hi' }, [svg])

    expect(res.status).toBe(400)
    expect(send).not.toHaveBeenCalled()
  })
})
