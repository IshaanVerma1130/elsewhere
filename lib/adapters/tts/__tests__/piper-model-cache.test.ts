import { describe, expect, it } from 'vitest'
import { cachedModelBytes, type CacheLike } from '../piper-model-cache'

function memoryCache(): CacheLike & { stored: Map<string, Uint8Array> } {
  const stored = new Map<string, Uint8Array>()
  return {
    stored,
    async match(url) {
      const b = stored.get(url)
      return b ? new Response(new Blob([b as BlobPart])) : undefined
    },
    async put(url, res) {
      stored.set(url, new Uint8Array(await res.arrayBuffer()))
    },
  }
}

describe('cachedModelBytes', () => {
  it('caches nothing when the download dies partway, so the next Generate fetches it whole', async () => {
    // A Stop or a dropped connection mid-download used to be the way a
    // browser ends up with half a model: cached as if whole, the voice
    // would fail on every later run until site data was cleared.
    const cache = memoryCache()
    const dying = (async () =>
      new Response(
        new ReadableStream({
          start(c) {
            c.enqueue(new Uint8Array(10))
            c.error(new Error('network gone'))
          },
        }),
        { headers: { 'content-length': '100' } },
      )) as unknown as typeof fetch
    await expect(cachedModelBytes(cache, 'https://x/v.onnx', dying, () => {})).rejects.toThrow('network gone')
    expect(cache.stored.size).toBe(0)

    const whole = (async () => new Response(new Uint8Array(100), { headers: { 'content-length': '100' } })) as unknown as typeof fetch
    expect((await cachedModelBytes(cache, 'https://x/v.onnx', whole, () => {})).length).toBe(100)
    expect(cache.stored.get('https://x/v.onnx')?.length).toBe(100)
  })
})
