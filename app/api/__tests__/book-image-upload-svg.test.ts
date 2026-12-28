import { describe, it, expect, vi } from 'vitest'

vi.mock('@/lib/auth', () => ({ requireUserId: async () => 'reader' }))

const { POST } = await import('../books/[id]/images/route')

const upload = (svg: string) =>
  POST(
    new Request('http://localhost/api/books/b/images?href=a.svg', {
      method: 'POST',
      headers: { 'content-type': 'image/svg+xml' },
      body: svg,
    }),
    { params: Promise.resolve({ id: 'b' }) },
  )

describe('SVG upload', () => {
  // The check looked for the literal `<script`, so the same element under a
  // namespace prefix was stored.
  it('refuses a script written with a namespace prefix', async () => {
    const res = await upload(
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:s="http://www.w3.org/2000/svg"><s:script>alert(1)</s:script></svg>',
    )
    expect(res.status).toBe(400)
  })
})
