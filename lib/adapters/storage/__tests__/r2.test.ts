import { describe, it, expect } from 'vitest'
import { R2AudioStorage } from '../r2'

const cfg = { accountId: 'acct', accessKeyId: 'AKID', secretAccessKey: 'secret', bucket: 'books' }

/** A fetchImpl that records every request it is handed and answers from a queue. */
function recorder(...responses: Response[]) {
  return recorderFor(cfg, ...responses)
}

function recorderFor(config: typeof cfg & { jurisdiction?: 'eu' }, ...responses: Response[]) {
  const requests: Request[] = []
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    requests.push(input instanceof Request ? input : new Request(input, init))
    const next = responses.shift()
    if (!next) throw new Error('unexpected extra request')
    return next
  }) as typeof fetch
  return { requests, storage: new R2AudioStorage(config, fetchImpl, { retryDelayMs: 0 }) }
}

const listPage = (keys: string[], next?: string) =>
  new Response(
    `<?xml version="1.0"?><ListBucketResult><IsTruncated>${next ? 'true' : 'false'}</IsTruncated>` +
      (next ? `<NextContinuationToken>${next}</NextContinuationToken>` : '') +
      keys
        .map((k) => `<Contents><Key>${k}</Key><LastModified>2026-10-01T00:00:00.000Z</LastModified><Size>3</Size></Contents>`)
        .join('') +
      '</ListBucketResult>',
  )

describe('R2AudioStorage', () => {
  it('puts a signed object under the bucket path', async () => {
    const { requests, storage } = recorder(new Response(null, { status: 200 }))
    await storage.put('renditions/x.mp3', new Uint8Array([1, 2, 3]), 'audio/mpeg')
    const [req] = requests
    expect(req.method).toBe('PUT')
    expect(req.url).toBe('https://acct.r2.cloudflarestorage.com/books/renditions/x.mp3')
    expect(req.headers.get('authorization')).toMatch(/^AWS4-HMAC-SHA256 Credential=AKID\//)
    expect(req.headers.get('content-type')).toBe('audio/mpeg')
    expect(req.headers.get('content-length')).toBe('3')
  })

  // A bucket created in the EU jurisdiction does not answer on the default
  // host, so an adapter that ignored the setting would fail every request.
  it('addresses an EU-jurisdiction bucket on the .eu. host', async () => {
    const { requests, storage } = recorderFor({ ...cfg, jurisdiction: 'eu' }, new Response(null, { status: 200 }))
    await storage.put('renditions/x.mp3', new Uint8Array([1]), 'audio/mpeg')
    expect(requests[0].url).toBe('https://acct.eu.r2.cloudflarestorage.com/books/renditions/x.mp3')
  })

  // The audio route answers Range requests from the player; a read that
  // dropped the header would send the whole object for every seek.
  it('reads a byte range by asking R2 for exactly that range', async () => {
    const { requests, storage } = recorder(new Response('abc', { status: 206 }))
    const text = await new Response(storage.read('renditions/x.mp3', { start: 0, end: 99 })).text()
    expect(requests[0].headers.get('range')).toBe('bytes=0-99')
    expect(text).toBe('abc')
  })

  it('answers size with null for a missing object', async () => {
    const { requests, storage } = recorder(new Response(null, { status: 404 }))
    expect(await storage.size('renditions/gone.mp3')).toBeNull()
    expect(requests[0].method).toBe('HEAD')
  })

  it('lists across continuation pages', async () => {
    const { requests, storage } = recorder(
      listPage(['renditions/a.mp3'], 'tok+/='),
      listPage(['renditions/b.mp3']),
    )
    const found = await storage.list('renditions/')
    expect(found.map((f) => f.key)).toEqual(['renditions/a.mp3', 'renditions/b.mp3'])
    expect(found[0].modifiedMs).toBe(Date.parse('2026-10-01T00:00:00.000Z'))
    expect(new URL(requests[0].url).searchParams.get('prefix')).toBe('renditions/')
    expect(new URL(requests[1].url).searchParams.get('continuation-token')).toBe('tok+/=')
  })

  it('rejects an unsafe key before any request is made', async () => {
    const { requests, storage } = recorder()
    await expect(storage.get('../x.mp3')).rejects.toThrow(/Invalid storage key/)
    expect(() => storage.read('../x.mp3')).toThrow(/Invalid storage key/)
    expect(requests).toHaveLength(0)
  })

  // S3 answers 204 whether or not the key existed; the sweep races other
  // deleters and relies on delete being idempotent.
  it('treats deleting a missing object as success, and a server fault as an error that leaks no secrets', async () => {
    const { requests, storage } = recorder(
      new Response(null, { status: 404 }),
      new Response('boom', { status: 503 }),
      new Response('boom', { status: 503 }),
      new Response('boom', { status: 503 }),
    )
    await expect(storage.delete('renditions/gone.mp3')).resolves.toBeUndefined()
    const err = await storage.delete('renditions/x.mp3').catch((e: Error) => e)
    // The 404 was not retried; the 503 was, twice, before giving up.
    expect(requests).toHaveLength(4)
    expect((err as Error).message).toMatch(/delete renditions\/x\.mp3.*503/)
    expect((err as Error).message).not.toMatch(/AKID|secret|amazonaws|r2\.cloudflarestorage/)
  })

  it('retries a 503 and returns the answer that follows', async () => {
    const { requests, storage } = recorder(new Response('x', { status: 503 }), new Response(null, { status: 200, headers: { 'content-length': '7' } }))
    expect(await storage.size('renditions/x.mp3')).toBe(7)
    expect(requests).toHaveLength(2)
  })

  // Number(null) is 0: a HEAD without content-length used to read as an
  // empty object, which the sweep would then treat as a size mismatch.
  // Regression: a connection reset (ECONNRESET, seen against R2 on the VPS
  // for ~0.5% of requests) is thrown by fetch, not returned as a status, and
  // used to escape send() and kill the caller on the first one.
  it('retries a connection reset, and gives up with only the code in the message', async () => {
    const reset = Object.assign(new TypeError('fetch failed https://secret'), { cause: { code: 'ECONNRESET' } })
    let calls = 0
    const flaky = new R2AudioStorage(cfg, (async () => {
      if (++calls === 1) throw reset
      return new Response(null, { status: 200, headers: { 'content-length': '7' } })
    }) as typeof fetch, { retryDelayMs: 0 })
    expect(await flaky.size('images/a.png')).toBe(7)
    expect(calls).toBe(2)

    const dead = new R2AudioStorage(cfg, (async () => {
      throw reset
    }) as typeof fetch, { retryDelayMs: 0 })
    await expect(dead.size('images/a.png')).rejects.toThrow(/^R2 HEAD request failed: ECONNRESET$/)
  })

  it('refuses a HEAD with no content-length instead of reading it as size 0', async () => {
    const { storage } = recorder(new Response(null, { status: 200 }))
    await expect(storage.size('renditions/x.mp3')).rejects.toThrow(/content-length/)
  })
})
