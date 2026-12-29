'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { BrowserAudioStore } from '@/lib/audio/browser-store'

/**
 * Stable object URLs for the audio this device holds, in a window around the
 * playhead.
 *
 * Two constraints shape all of this.
 *
 * STABILITY. createObjectURL returns a DIFFERENT string every call, and
 * the player's GeneratedAudioEngine compares `src` strings as an identity
 * check in four places - most dangerously the stale-timeupdate guard. A resolver that
 * minted a fresh URL per call would make that comparison permanently
 * unequal: every timeupdate would be discarded and the scrubber would freeze
 * while audio kept playing, a symptom that looks nothing like its cause. So
 * each chunk gets exactly one URL for as long as it is in use.
 *
 * BOUNDEDNESS. Every live object URL pins its Blob. Keeping all 448 alive
 * holds the whole ~300MB book in memory across one listen, so URLs outside
 * the window are revoked. The eviction rule is simply "never revoke a URL an
 * element still names", which the window guarantees by construction: the
 * player only ever loads `around` and the next generated chunk, and both are
 * inside it.
 */
export function useBlobUrls({
  store,
  providerId,
  voiceId,
  chunkIdAt,
  offsets,
  around,
}: {
  store: BrowserAudioStore | null
  providerId: string
  voiceId: string
  chunkIdAt: (chunkIndex: number) => string | null
  /** Chunk offsets to keep warm relative to `around`, e.g. [-1, 0, 1, 2]. */
  offsets: number[]
  around: number
}): {
  resolveSrc: (chunkIndex: number) => string | null
  invalidate: (chunkId: string) => void
} {
  // State, not a ref: a URL arrives asynchronously, and the player's element
  // effect has to re-run to pick it up. A ref mutation would never re-render,
  // so the chunk would sit silent until something else happened to.
  const [urls, setUrls] = useState<ReadonlyMap<string, string>>(new Map())
  // Mirrors `urls` for the cleanup paths, which must revoke what is actually
  // live at that instant rather than what the last render closed over.
  const live = useRef<Map<string, string>>(new Map())

  const wantedKey = offsets.map((offset) => chunkIdAt(around + offset) ?? '').join('|')

  useEffect(() => {
    if (!store) return
    let cancelled = false

    const wanted = new Set(
      offsets.map((offset) => chunkIdAt(around + offset)).filter((id): id is string => id !== null),
    )

    void (async () => {
      const additions = new Map<string, string>()
      for (const chunkId of wanted) {
        if (live.current.has(chunkId)) continue
        const blob = await store.get(chunkId, providerId, voiceId)
        // A read for chunk 3 can land after the listener has scrubbed to 300.
        // Without this the URL would be created and immediately orphaned -
        // never handed out, never revoked.
        if (cancelled) return
        if (blob) additions.set(chunkId, URL.createObjectURL(blob))
      }

      if (cancelled) {
        for (const url of additions.values()) URL.revokeObjectURL(url)
        return
      }

      const next = new Map(live.current)
      for (const [chunkId, url] of additions) next.set(chunkId, url)
      for (const [chunkId, url] of next) {
        if (!wanted.has(chunkId)) {
          URL.revokeObjectURL(url)
          next.delete(chunkId)
        }
      }
      live.current = next
      // One state update for the whole pass: a set per chunk would re-render
      // the player four times for one move of the playhead.
      setUrls(next)
    })()

    return () => {
      cancelled = true
    }
    // wantedKey rather than `around`, so a move that does not change which
    // chunks are wanted does no work at all.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store, providerId, voiceId, wantedKey])

  // A different voice is a different recording. Holding the old voice's URLs
  // would narrate it under the new one's timeline.
  useEffect(() => {
    return () => {
      for (const url of live.current.values()) URL.revokeObjectURL(url)
      live.current = new Map()
      setUrls(new Map())
    }
  }, [store, providerId, voiceId])

  // Nothing should outlive the component holding it.
  useEffect(() => {
    return () => {
      for (const url of live.current.values()) URL.revokeObjectURL(url)
      live.current = new Map()
    }
  }, [])

  const resolveSrc = useCallback(
    (chunkIndex: number): string | null => {
      const chunkId = chunkIdAt(chunkIndex)
      if (!chunkId) return null
      return urls.get(chunkId) ?? null
    },
    [urls, chunkIdAt],
  )

  const invalidate = useCallback((chunkId: string) => {
    const url = live.current.get(chunkId)
    if (!url) return
    URL.revokeObjectURL(url)
    const next = new Map(live.current)
    next.delete(chunkId)
    live.current = next
    // Dropped, not replaced: the effect above re-reads it on its next pass,
    // which is what picks up the newly written bytes rather than the old.
    setUrls(next)
  }, [])

  return { resolveSrc, invalidate }
}
