import type { Logger } from '@/lib/log'
import {
  fetchFromGutenberg,
  GutendexError,
  HostNotAllowedError,
  lookupGutenbergBook,
} from '@/lib/gutenberg/gutendex'

/**
 * A pass-through for one Project Gutenberg file: the bytes go from
 * gutenberg.org to the reader's browser and nothing is written to disk.
 *
 * Why a proxy at all: gutenberg.org sends no CORS headers, so the browser
 * cannot fetch an EPUB from it; and this app's pages are cross-origin
 * isolated (next.config.ts), which also refuses a plain <img> from another
 * origin. Both go through here.
 *
 * What it will not do, whoever asks: fetch a URL the client chose (the only
 * input is a numeric book id, and the URL comes from Gutendex's answer for
 * that id), follow a redirect off gutenberg.org (see fetchFromGutenberg),
 * or send more than MAX_EPUB_BYTES.
 */

/** Typical EPUBs are 0.1-5 MB; the largest illustrated ones run to tens. */
export const MAX_EPUB_BYTES = 64 * 1024 * 1024
/** Covers are ~30 KB. */
const MAX_COVER_BYTES = 2 * 1024 * 1024
/** How long gutenberg.org gets to start answering. Not a limit on the transfer itself. */
const UPSTREAM_HEADERS_TIMEOUT_MS = 30_000

/** A book's URLs change only when the catalogue is re-imported; Range retries must not each cost a Gutendex call. */
const LOOKUP_TTL_MS = 10 * 60_000
const LOOKUP_MAX_ENTRIES = 500
type Lookup = NonNullable<Awaited<ReturnType<typeof lookupGutenbergBook>>>
const lookups = new Map<number, { at: number; book: Lookup | null }>()

export function resetGutenbergCaches(): void {
  lookups.clear()
}

/** A positive integer of at most nine digits, or null. Everything else is a 404 before any network call. */
export function parseGutenbergId(raw: string): number | null {
  return /^[1-9]\d{0,8}$/.test(raw) ? Number(raw) : null
}

async function cachedLookup(id: number): Promise<Lookup | null> {
  const hit = lookups.get(id)
  if (hit && Date.now() - hit.at < LOOKUP_TTL_MS) return hit.book
  const book = await lookupGutenbergBook(id)
  if (lookups.size >= LOOKUP_MAX_ENTRIES) lookups.delete(lookups.keys().next().value as number)
  lookups.set(id, { at: Date.now(), book })
  return book
}

function problem(status: number, error: string, code: string): Response {
  return Response.json({ error, code }, { status, headers: { 'cache-control': 'no-store' } })
}

/**
 * The body, ended with an error if it runs past `max` bytes. A Content-Length
 * can be absent or wrong; this is the cap that holds regardless.
 */
function capped(body: ReadableStream<Uint8Array>, max: number): ReadableStream<Uint8Array> {
  let seen = 0
  return body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        seen += chunk.byteLength
        if (seen > max) {
          controller.error(new Error('Project Gutenberg file is larger than the size limit'))
          return
        }
        controller.enqueue(chunk)
      },
    }),
  )
}

/** Starts the upstream request; gives up if no answer starts within the headers timeout, or the caller leaves. */
async function fetchUpstream(url: string, headers: Record<string, string>, caller: AbortSignal) {
  const abort = new AbortController()
  const onCallerAbort = () => abort.abort()
  if (caller.aborted) abort.abort()
  caller.addEventListener('abort', onCallerAbort, { once: true })
  const timer = setTimeout(() => abort.abort(), UPSTREAM_HEADERS_TIMEOUT_MS)
  try {
    return await fetchFromGutenberg(url, {
      headers: {
        // The bytes are passed on as they are: a gzip layer would make
        // Content-Length and Content-Range describe something we do not send.
        'accept-encoding': 'identity',
        'user-agent': 'EPUB-to-AudioBook-Converter (a reader fetching one book on request)',
        ...headers,
      },
      signal: abort.signal,
    })
  } finally {
    clearTimeout(timer)
    // Once the headers are in, the body is bound to the caller's signal only.
    caller.removeEventListener('abort', onCallerAbort)
  }
}

/** `bytes=N-` or `bytes=N-M`, the forms a resuming client sends. Anything else is served whole. */
function forwardedRange(request: Request): Record<string, string> {
  const range = request.headers.get('range')?.trim() ?? ''
  if (!/^bytes=\d{1,12}-\d{0,12}$/.test(range)) return {}
  const out: Record<string, string> = { range }
  // A resume that carries the validator of the bytes it already holds: if the
  // file has changed since, gutenberg.org answers 200 with the whole new file
  // instead of splicing two versions together.
  const ifRange = request.headers.get('if-range')?.trim()
  if (ifRange && ifRange.length < 200) out['if-range'] = ifRange
  return out
}

/** `bytes 100-199/5000` -> 5000. */
function totalFromContentRange(value: string | null): number | null {
  const match = value ? /^bytes\s+\d+-\d+\/(\d+)$/.exec(value.trim()) : null
  return match ? Number(match[1]) : null
}

/**
 * What went wrong, for the log: the error and, for a failed fetch, its
 * cause. Node's fetch throws a bare "fetch failed" and puts the real reason
 * (ENOTFOUND, ECONNREFUSED, a TLS or timeout error) on `cause`, which is the
 * part an operator needs and the part a plain `err.message` loses.
 */
function describe(err: unknown): { name: string; message: string; cause?: string } {
  if (!(err instanceof Error)) return { name: 'NonError', message: String(err) }
  const cause = (err as Error & { cause?: unknown }).cause
  const c =
    cause instanceof Error
      ? `${(cause as Error & { code?: string }).code ?? cause.name}: ${cause.message}`
      : cause !== undefined
        ? String(cause)
        : undefined
  return { name: err.name, message: err.message, ...(c ? { cause: c } : {}) }
}

/** One warn line per upstream failure, so a 502 on /logs says why. */
function logFailure(log: Logger | undefined, fields: Record<string, unknown>): void {
  log?.log({ level: 'warn', event: 'gutenberg.upstream.failed', ...fields })
}

function upstreamFailure(err: unknown): Response {
  if (err instanceof HostNotAllowedError) {
    return problem(502, 'That file is not hosted by Project Gutenberg', 'host_not_allowed')
  }
  if (err instanceof GutendexError) {
    return problem(502, 'The Project Gutenberg catalogue is unavailable right now', 'catalogue_unavailable')
  }
  return problem(502, 'Project Gutenberg did not answer', 'upstream_unavailable')
}

export async function epubResponse(request: Request, id: number, log?: Logger): Promise<Response> {
  let book: Lookup | null
  try {
    book = await cachedLookup(id)
  } catch (err) {
    logFailure(log, { gutenbergId: id, step: 'catalogue', err: describe(err) })
    return upstreamFailure(err)
  }
  if (!book) return problem(404, 'No such book', 'not_found')

  let upstream: Response
  try {
    upstream = await fetchUpstream(book.epubUrl, forwardedRange(request), request.signal)
  } catch (err) {
    logFailure(log, { gutenbergId: id, step: 'epub', url: book.epubUrl, err: describe(err) })
    return upstreamFailure(err)
  }

  if (upstream.status === 416) {
    await upstream.body?.cancel().catch(() => {})
    const total = upstream.headers.get('content-range')
    return new Response(null, {
      status: 416,
      headers: { ...(total ? { 'content-range': total } : {}), 'cache-control': 'no-store' },
    })
  }
  if (upstream.status !== 200 && upstream.status !== 206) {
    await upstream.body?.cancel().catch(() => {})
    logFailure(log, { gutenbergId: id, step: 'epub', url: book.epubUrl, upstreamStatus: upstream.status })
    return upstream.status === 404
      ? problem(404, 'Project Gutenberg has no file for that book', 'not_found')
      : problem(502, 'Project Gutenberg did not answer', 'upstream_unavailable')
  }

  const length = Number(upstream.headers.get('content-length'))
  const total =
    upstream.status === 206 ? totalFromContentRange(upstream.headers.get('content-range')) : length
  if ((total !== null && Number.isFinite(total) && total > MAX_EPUB_BYTES) || length > MAX_EPUB_BYTES) {
    await upstream.body?.cancel().catch(() => {})
    return problem(413, 'That book is larger than the size limit', 'too_large')
  }
  if (!upstream.body) return problem(502, 'Project Gutenberg sent no data', 'upstream_unavailable')

  const headers: Record<string, string> = {
    'content-type': 'application/epub+zip',
    'accept-ranges': 'bytes',
    'cache-control': 'no-store',
  }
  for (const name of ['content-length', 'content-range', 'etag', 'last-modified']) {
    const value = upstream.headers.get(name)
    if (value) headers[name] = value
  }
  return new Response(capped(upstream.body, MAX_EPUB_BYTES), { status: upstream.status, headers })
}

export async function coverResponse(request: Request, id: number, log?: Logger): Promise<Response> {
  let book: Lookup | null
  try {
    book = await cachedLookup(id)
  } catch (err) {
    logFailure(log, { gutenbergId: id, step: 'catalogue', err: describe(err) })
    return upstreamFailure(err)
  }
  if (!book || !book.coverUrl) return problem(404, 'No cover', 'not_found')

  let upstream: Response
  try {
    upstream = await fetchUpstream(book.coverUrl, {}, request.signal)
  } catch (err) {
    logFailure(log, { gutenbergId: id, step: 'cover', url: book.coverUrl, err: describe(err) })
    return upstreamFailure(err)
  }
  const type = upstream.headers.get('content-type') ?? ''
  if (upstream.status !== 200 || !upstream.body || !/^image\/(jpeg|png|gif|webp)\b/.test(type)) {
    await upstream.body?.cancel().catch(() => {})
    logFailure(log, { gutenbergId: id, step: 'cover', url: book.coverUrl, upstreamStatus: upstream.status, contentType: type })
    return problem(404, 'No cover', 'not_found')
  }
  if (Number(upstream.headers.get('content-length')) > MAX_COVER_BYTES) {
    await upstream.body.cancel().catch(() => {})
    return problem(404, 'No cover', 'not_found')
  }
  return new Response(capped(upstream.body, MAX_COVER_BYTES), {
    status: 200,
    headers: {
      'content-type': type,
      'x-content-type-options': 'nosniff',
      // A cover does not change; the cache is the reader's own browser's.
      'cache-control': 'private, max-age=86400',
    },
  })
}
