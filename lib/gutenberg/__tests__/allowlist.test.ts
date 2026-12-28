import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { isGutenbergUrl } from '@/lib/gutenberg/gutendex'
import { epubResponse, resetGutenbergCaches } from '@/lib/gutenberg/proxy'

// The proxy fetches on a signed-in user's behalf. If it can be steered to
// another host it is an open relay, and a way to reach this server's own
// network. These drive the real proxy against a scripted fetch.

const fetched: string[] = []

/** Gutendex says where the EPUB is; gutenberg.org answers as scripted. */
function script(epubUrl: string, answers: Record<string, () => Response>) {
  fetched.length = 0
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL) => {
      const url = String(input)
      fetched.push(url)
      if (url.includes('/books/1342/')) {
        return Response.json({
          id: 1342,
          title: 'Pride and Prejudice',
          copyright: false,
          formats: { 'application/epub+zip': epubUrl },
        })
      }
      const answer = answers[url]
      if (!answer) throw new Error(`unscripted fetch: ${url}`)
      return answer()
    }),
  )
}

const EPUB = 'https://www.gutenberg.org/ebooks/1342.epub3.images'
const ask = () => epubResponse(new Request('http://app/api/gutenberg/1342/epub'), 1342)

beforeEach(() => resetGutenbergCaches())
afterEach(() => vi.unstubAllGlobals())

describe('where the EPUB proxy will fetch from', () => {
  it('refuses a redirect off gutenberg.org, and never makes the request', async () => {
    // gutenberg.org really does answer a 302 before the file. A proxy that
    // checks only the first URL, or lets fetch follow redirects itself,
    // would walk wherever that Location pointed - here, at a private address.
    script(EPUB, {
      [EPUB]: () =>
        new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/latest/meta-data/' } }),
    })
    const res = await ask()
    expect(res.status).toBe(502)
    expect((await res.json()).code).toBe('host_not_allowed')
    expect(fetched).not.toContain('http://169.254.169.254/latest/meta-data/')
  })

  it('follows redirects that stay on gutenberg.org, and refuses a URL Gutendex gives on another host', async () => {
    script(EPUB, {
      [EPUB]: () =>
        new Response(null, { status: 302, headers: { location: '/cache/epub/1342/pg1342-images-3.epub' } }),
      'https://www.gutenberg.org/cache/epub/1342/pg1342-images-3.epub': () =>
        new Response('PK-bytes', { status: 200, headers: { 'content-length': '8' } }),
    })
    const ok = await ask()
    expect(ok.status).toBe(200)
    expect(await ok.text()).toBe('PK-bytes')

    resetGutenbergCaches()
    script('https://evil.example/pg1342.epub', {})
    const refused = await ask()
    expect(refused.status).toBe(502)
    expect(fetched.some((u) => u.startsWith('https://evil.example'))).toBe(false)
  })

  it('matches whole hostname labels, not suffixes', () => {
    for (const bad of [
      'https://evilgutenberg.org/x',
      'https://gutenberg.org.evil.example/x',
      'https://www.gutenberg.org@evil.example/x',
      'http://www.gutenberg.org/x',
      'https://www.gutenberg.org:8443/x',
    ]) {
      expect(isGutenbergUrl(bad), bad).toBe(false)
    }
    expect(isGutenbergUrl('https://gutenberg.org/x')).toBe(true)
    expect(isGutenbergUrl('https://aleph.gutenberg.org/x')).toBe(true)
  })
})

describe('when gutenberg.org cannot be reached', () => {
  it('logs why, not just a 502', async () => {
    // Regression: on the Pi every Add and cover answered 502 and /logs
    // showed only "http.request.completed" at error. Node's fetch throws a
    // bare "fetch failed" and keeps the real reason on `cause`; the proxy
    // threw both away, so there was nothing to go on.
    script(EPUB, {
      [EPUB]: () => {
        const cause = Object.assign(new Error('getaddrinfo ENOTFOUND www.gutenberg.org'), { code: 'ENOTFOUND' })
        throw new TypeError('fetch failed', { cause })
      },
    })
    const events: Record<string, unknown>[] = []
    const log = { log: (e: Record<string, unknown>) => events.push(e), child: () => log }

    const res = await epubResponse(new Request('http://app/api/gutenberg/1342/epub'), 1342, log as never)

    expect(res.status).toBe(502)
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ event: 'gutenberg.upstream.failed', step: 'epub', gutenbergId: 1342 })
    expect(JSON.stringify(events[0].err)).toContain('ENOTFOUND')
  })
})
