import { AwsClient } from 'aws4fetch'
import type { AudioStorage } from './types'
import { assertSafeKey } from './local'

export type R2Config = {
  accountId: string
  accessKeyId: string
  secretAccessKey: string
  bucket: string
  /** Set when the bucket was created with a jurisdiction; its S3 host gains a label. */
  jurisdiction?: 'eu'
}

type Range = { start: number; end: number }

/**
 * Cloudflare R2 over its S3-compatible API, signed with aws4fetch (no AWS
 * SDK). Audio is still served through the app's own routes, so `url` is the
 * same app-relative URL the local adapter returns and nothing downstream
 * learns where the bytes live.
 *
 * Errors name the method, key and status and nothing else: the signed
 * request carries credentials, so a response or request is never put in a
 * message.
 */
export class R2AudioStorage implements AudioStorage {
  private readonly client: AwsClient
  private readonly base: string
  private readonly fetchImpl: typeof fetch
  private readonly retryDelayMs: number

  constructor(
    private readonly cfg: R2Config,
    fetchImpl: typeof fetch = fetch,
    opts: { retryDelayMs?: number } = {},
  ) {
    this.retryDelayMs = opts.retryDelayMs ?? 250
    this.client = new AwsClient({
      accessKeyId: cfg.accessKeyId,
      secretAccessKey: cfg.secretAccessKey,
      service: 's3',
      region: 'auto',
    })
    // A jurisdictional bucket (EU) is only reachable on its own host,
    // <account>.eu.r2.cloudflarestorage.com; the default host answers it
    // with an error, so this cannot be left to the caller to get right.
    const host = cfg.jurisdiction ? `${cfg.accountId}.${cfg.jurisdiction}.r2.cloudflarestorage.com` : `${cfg.accountId}.r2.cloudflarestorage.com`
    this.base = `https://${host}/${cfg.bucket}`
    this.fetchImpl = fetchImpl
  }

  private async send(
    method: string,
    url: string,
    init: { headers?: Record<string, string>; body?: Uint8Array } = {},
  ): Promise<Response> {
    // Two retries on a 5xx, a 429, or a connection that drops before any
    // answer (a reset or a connect timeout, which fetch throws rather than
    // returns), for every method: each call here is idempotent (a PUT
    // replaces the same bytes, a DELETE of a gone key is fine). A 4xx is the
    // caller's answer and is never retried. Each attempt is signed afresh,
    // since a signature is only good for a few minutes.
    for (let attempt = 0; ; attempt++) {
      // sign() rather than client.fetch(): the signed Request goes through the
      // injected fetch, which is how the tests run without a network.
      const signed = await this.client.sign(url, { method, headers: init.headers, body: init.body as BodyInit | undefined })
      let res: Response
      try {
        res = await this.fetchImpl(signed)
      } catch (err) {
        // Only the error code is kept: the message and cause can carry the
        // signed request.
        if (attempt >= 2) throw new Error(`R2 ${method} request failed: ${errorCode(err)}`)
        await new Promise((resolve) => setTimeout(resolve, this.retryDelayMs * 2 ** attempt))
        continue
      }
      if (attempt >= 2 || (res.status < 500 && res.status !== 429)) return res
      void res.body?.cancel().catch(() => {})
      await new Promise((resolve) => setTimeout(resolve, this.retryDelayMs * 2 ** attempt))
    }
  }

  private fail(method: string, key: string, res: Response): Error {
    // Drain so the connection is released; the body is never quoted.
    void res.body?.cancel().catch(() => {})
    return new Error(`R2 ${method} ${key} failed with status ${res.status}`)
  }

  private objectUrl(key: string): string {
    assertSafeKey(key)
    return `${this.base}/${key}`
  }

  async put(key: string, bytes: Uint8Array, contentType: string): Promise<void> {
    const res = await this.send('PUT', this.objectUrl(key), {
      headers: { 'content-type': contentType, 'content-length': String(bytes.byteLength) },
      body: bytes,
    })
    if (!res.ok) throw this.fail('put', key, res)
    void res.body?.cancel().catch(() => {})
  }

  async get(key: string): Promise<Uint8Array> {
    const res = await this.send('GET', this.objectUrl(key))
    if (!res.ok) throw this.fail('get', key, res)
    return new Uint8Array(await res.arrayBuffer())
  }

  async delete(key: string): Promise<void> {
    const res = await this.send('DELETE', this.objectUrl(key))
    // S3 answers 204 whether or not the key existed; 404 is the same outcome.
    if (!res.ok && res.status !== 404) throw this.fail('delete', key, res)
    void res.body?.cancel().catch(() => {})
  }

  async exists(key: string): Promise<boolean> {
    const res = await this.send('HEAD', this.objectUrl(key))
    if (res.status === 404) return false
    if (!res.ok) throw this.fail('exists', key, res)
    return true
  }

  async size(key: string): Promise<number | null> {
    const res = await this.send('HEAD', this.objectUrl(key))
    if (res.status === 404) return null
    if (!res.ok) throw this.fail('size', key, res)
    // Checked before Number(): a missing header would otherwise read as 0,
    // and a size of 0 is a real answer the sweep would act on.
    const header = res.headers.get('content-length')
    const length = header === null ? NaN : Number(header)
    if (!Number.isFinite(length)) throw new Error(`R2 size ${key} returned no usable content-length`)
    return length
  }

  read(key: string, range?: Range): ReadableStream<Uint8Array> {
    // Validated now, not on first pull, to throw as the local adapter does.
    const url = this.objectUrl(key)
    let opened: Promise<ReadableStreamDefaultReader<Uint8Array>> | undefined
    const open = async () => {
      const res = await this.send('GET', url, {
        headers: range ? { range: `bytes=${range.start}-${range.end}` } : undefined,
      })
      // A range answered with 200 would be the whole object under a 206's
      // headers; refuse rather than play the wrong bytes.
      if (!res.ok || (range && res.status !== 206) || !res.body) throw this.fail('read', key, res)
      return res.body.getReader()
    }
    return new ReadableStream<Uint8Array>({
      pull: async (controller) => {
        opened ??= open()
        const { done, value } = await (await opened).read()
        if (done) controller.close()
        else controller.enqueue(value)
      },
      cancel: async (reason) => {
        if (opened) await (await opened.catch(() => null))?.cancel(reason)
      },
    })
  }

  async url(key: string): Promise<string> {
    assertSafeKey(key)
    return `/api/audio/${encodeURIComponent(key)}`
  }

  async list(prefix: 'renditions/' | 'images/'): Promise<{ key: string; modifiedMs: number }[]> {
    const out: { key: string; modifiedMs: number }[] = []
    let token: string | undefined
    do {
      const params = new URLSearchParams({ 'list-type': '2', prefix })
      if (token) params.set('continuation-token', token)
      const res = await this.send('GET', `${this.base}?${params}`)
      if (!res.ok) throw this.fail('list', prefix, res)
      const xml = await res.text()
      for (const m of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
        const key = tag(m[1], 'Key')
        const modified = Date.parse(tag(m[1], 'LastModified') ?? '')
        if (key === undefined || !Number.isFinite(modified) || !isStorageKey(key)) continue
        out.push({ key, modifiedMs: modified })
      }
      token = tag(xml, 'IsTruncated') === 'true' ? tag(xml, 'NextContinuationToken') : undefined
    } while (token)
    return out
  }
}

function errorCode(err: unknown): string {
  const code = (err as { cause?: { code?: unknown } })?.cause?.code
  return typeof code === 'string' ? code : 'network error'
}

function tag(xml: string, name: string): string | undefined {
  const m = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(xml)
  return m ? unescapeXml(m[1]) : undefined
}

function unescapeXml(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

function isStorageKey(key: string): boolean {
  try {
    assertSafeKey(key)
    return true
  } catch {
    return false
  }
}
