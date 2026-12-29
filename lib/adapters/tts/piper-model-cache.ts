import { PIPER_HF_BASE, piperVoicePath } from './piper-voices'

/** The Cache API bucket Piper voices live in, one entry per model URL. */
export const PIPER_CACHE = 'piper-voices'

export type CacheLike = {
  match(url: string): Promise<Response | undefined>
  put(url: string, response: Response): Promise<void>
}

export function piperModelUrl(voiceId: string): string {
  return `${PIPER_HF_BASE}/${piperVoicePath(voiceId)}.onnx`
}

/**
 * A voice model's bytes: from the cache when it is there, else downloaded
 * with progress and THEN cached. Written only after the last byte arrives,
 * so a Stop or a dropped connection mid-download leaves nothing behind
 * that a later run would mistake for the whole model.
 */
export async function cachedModelBytes(
  cache: CacheLike,
  url: string,
  fetchImpl: typeof fetch,
  onProgress: (fraction: number) => void,
): Promise<Uint8Array> {
  const hit = await cache.match(url)
  if (hit) {
    onProgress(1)
    return new Uint8Array(await hit.arrayBuffer())
  }
  const res = await fetchImpl(url, { mode: 'cors' })
  if (!res.ok || !res.body) throw new Error(`${url}: ${res.status}`)
  const total = Number(res.headers.get('content-length') ?? 0)
  const reader = res.body.getReader()
  const parts: Uint8Array[] = []
  let got = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    parts.push(value)
    got += value.length
    if (total > 0) onProgress(got / total)
  }
  const bytes = new Uint8Array(got)
  let at = 0
  for (const p of parts) {
    bytes.set(p, at)
    at += p.length
  }
  await cache.put(url, new Response(bytes))
  return bytes
}

/** Whether this browser already holds a voice, so the download notice can say "Downloaded". */
export async function piperVoiceCached(voiceId: string): Promise<boolean> {
  try {
    if (typeof caches === 'undefined') return false
    return Boolean(await (await caches.open(PIPER_CACHE)).match(piperModelUrl(voiceId)))
  } catch {
    return false
  }
}
