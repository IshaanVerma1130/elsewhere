import type { ManifestEntry } from '@/lib/player/manifest'

/** New audio is only visible to the player once the manifest says so. */
export async function fetchManifest(bookId: string, voiceId: string): Promise<ManifestEntry[]> {
  const res = await fetch(`/api/books/${bookId}/manifest?voice=${encodeURIComponent(voiceId)}`)
  if (!res.ok) throw new Error(`manifest fetch failed: ${res.status}`)
  const data = (await res.json()) as { entries?: ManifestEntry[] }
  if (!data.entries) throw new Error('manifest response missing entries')
  return data.entries
}

// At most one refresh per this window while a run is in flight. A 448-chunk
// book emits a progress event per chunk, so refetching a 448-entry manifest
// on each would be hundreds of needless round trips on a Raspberry Pi serving
// its own audio at the same time. Ten seconds is well inside the several
// minutes of audio the player has buffered ahead of the listener.
export const REFRESH_THROTTLE_MS = 10_000

/**
 * Runs `run` for progress events: at once when nothing ran inside the last
 * window, otherwise once at the window's end, coalescing everything between.
 *
 * Leading edge, not trailing: the first event used to wait the whole window.
 * A listener who pressed play as the first passage finished heard it with the
 * manifest still saying it had no word timings, so no word was underlined
 * until the refresh landed ten seconds later. Only the first event of a burst
 * is urgent; the rest were always allowed to wait.
 */
export function createRefreshThrottle(run: () => void, now: () => number = Date.now) {
  let timer: ReturnType<typeof setTimeout> | null = null
  let lastRun = -Infinity
  const fire = () => {
    timer = null
    lastRun = now()
    run()
  }
  return {
    request() {
      if (timer) return
      const wait = lastRun + REFRESH_THROTTLE_MS - now()
      if (wait <= 0) fire()
      else timer = setTimeout(fire, wait)
    },
    /** A delete: shown at once, whatever the window says. */
    now() {
      if (timer) clearTimeout(timer)
      fire()
    },
    cancel() {
      if (timer) clearTimeout(timer)
      timer = null
    },
  }
}
