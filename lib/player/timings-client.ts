import type { WordTiming } from '@/lib/read-along/word-timing'

/**
 * Browser-side store of per-passage word timings.
 *
 * The manifest only says WHICH passages have timings (`hasTimings`); the
 * arrays are fetched one passage at a time and kept here for the life of
 * the page, keyed by chunk and voice. A passage's timings never change
 * while it is being read, so there is nothing to invalidate.
 */
const cache = new Map<string, WordTiming[]>()
const inflight = new Map<string, Promise<WordTiming[] | null>>()

const keyOf = (chunkId: string, voiceId: string) => `${chunkId}:${voiceId}`

/** The voice id the public sample plays under (components/sample/SampleReader.tsx). */
const SAMPLE_VOICE_ID = 'sample'

/**
 * The sample is heard signed out, and the timings route answers a visitor
 * 401, so its timings ship as static files beside its audio
 * (scripts/build-piper-sample.mts), in the shape the route returns.
 */
function timingsUrl(chunkId: string, voiceId: string): string {
  const id = encodeURIComponent(chunkId)
  if (voiceId === SAMPLE_VOICE_ID) return `/sample/timings/${id}.json`
  return `/api/chunks/${id}/timings?voice=${encodeURIComponent(voiceId)}`
}

/** undefined: none held - not fetched yet, or fetched and the passage has none. */
export function getCachedTimings(chunkId: string, voiceId: string): WordTiming[] | undefined {
  return cache.get(keyOf(chunkId, voiceId))
}

/**
 * Fetches (once) a passage's timings. Concurrent callers share one request.
 * Only timings are cached. "None" is not - while a voice is being changed the
 * store's voiceId moves before the manifest does, so a passage can be asked
 * about before it has been generated, and remembering that answer would hide
 * the timings once it is. A failed request is not cached either, so the next
 * caller tries again; both resolve null here - the read-along degrades to
 * the estimate rather than throwing. `signal` abandons THIS caller's wait
 * only; the shared request carries on for the others.
 */
export function loadTimings(
  chunkId: string,
  voiceId: string,
  signal?: AbortSignal,
): Promise<WordTiming[] | null> {
  const key = keyOf(chunkId, voiceId)
  const cached = cache.get(key)
  if (cached !== undefined) return Promise.resolve(cached)

  let request = inflight.get(key)
  if (!request) {
    request = fetch(timingsUrl(chunkId, voiceId))
      .then(async (res) => {
        if (!res.ok) return null
        const body = (await res.json()) as { timings?: WordTiming[] | null }
        const timings = body.timings ?? null
        if (timings && timings.length > 0) cache.set(key, timings)
        return timings
      })
      .catch(() => null)
      .finally(() => inflight.delete(key))
    inflight.set(key, request)
  }
  if (!signal) return request
  return new Promise((resolve) => {
    if (signal.aborted) return resolve(null)
    signal.addEventListener('abort', () => resolve(null), { once: true })
    request.then(resolve)
  })
}
