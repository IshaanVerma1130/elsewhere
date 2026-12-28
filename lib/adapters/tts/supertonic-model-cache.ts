import { SUPERTONIC_HF_BASE, SUPERTONIC_MODEL_FILES } from './supertonic-voices'

/** The Cache API bucket Supertonic's networks live in, one entry per file URL. */
export const SUPERTONIC_CACHE = 'supertonic-3'

/** Whether this browser already holds all four networks, so the download notice can say "Downloaded". */
export async function supertonicModelCached(): Promise<boolean> {
  try {
    if (typeof caches === 'undefined') return false
    const cache = await caches.open(SUPERTONIC_CACHE)
    const hits = await Promise.all(SUPERTONIC_MODEL_FILES.map((f) => cache.match(`${SUPERTONIC_HF_BASE}/${f.path}`)))
    return hits.every(Boolean)
  } catch {
    return false
  }
}
