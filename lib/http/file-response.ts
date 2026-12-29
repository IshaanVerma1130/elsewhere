import type { AudioStorage } from '@/lib/adapters/storage/types'

/**
 * A stored file as an HTTP response, honouring Range.
 *
 * Range support is not a nicety for a media endpoint - without it every seek
 * refetches the whole file from byte zero (measured against a real 92s chunk:
 * playback sat at 0.00s through 25 seeks). And only the requested bytes are
 * read: the route this came from loaded the whole file into memory for every
 * Range request and sliced it afterwards.
 *
 * Returns null when the file does not exist, so the caller decides how a
 * miss is reported - both callers answer 404 and log, because by then the
 * caller owns a row that claims the file exists.
 */
export async function fileResponse(
  storage: AudioStorage,
  key: string,
  request: Request,
  headers: { contentType: string; cacheControl: string; extra?: Record<string, string> },
): Promise<Response | null> {
  const size = await storage.size(key)
  if (size === null) return null

  const base: Record<string, string> = {
    'content-type': headers.contentType,
    'accept-ranges': 'bytes',
    'cache-control': headers.cacheControl,
    ...headers.extra,
  }

  const range = request.headers.get('range')
  const match = range ? /^bytes=(\d*)-(\d*)$/.exec(range.trim()) : null
  if (match) {
    const hasStart = match[1] !== ''
    // `bytes=-500` means the LAST 500 bytes, not "up to 500".
    const start = hasStart ? Number(match[1]) : Math.max(0, size - Number(match[2]))
    const end = hasStart ? (match[2] === '' ? size - 1 : Number(match[2])) : size - 1
    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) {
      return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } })
    }
    const last = Math.min(end, size - 1)
    return new Response(storage.read(key, { start, end: last }), {
      status: 206,
      headers: { ...base, 'content-length': String(last - start + 1), 'content-range': `bytes ${start}-${last}/${size}` },
    })
  }

  return new Response(storage.read(key), { status: 200, headers: { ...base, 'content-length': String(size) } })
}
