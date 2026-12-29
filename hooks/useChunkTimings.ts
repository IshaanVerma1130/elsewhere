'use client'

import { useEffect, useState } from 'react'
import type { Timeline } from '@/lib/player/timeline'
import type { WordTiming } from '@/lib/read-along/word-timing'
import { getCachedTimings, loadTimings } from '@/lib/player/timings-client'

/**
 * The current passage's word timings, or null until they arrive (or when it
 * has none). Loads the passage being read and prefetches the next one that
 * has timings, so a passage boundary does not drop to the estimate while a
 * request is in flight.
 *
 * The returned array is the cache's own, so its identity is stable across
 * renders - safe to feed a store selector without re-subscribing it.
 */
export function useChunkTimings(
  timeline: Timeline,
  chunkIndex: number,
  voiceId: string,
): WordTiming[] | null {
  const [, bump] = useState(0)
  const slots = timeline.slots
  const slot = slots.find((s) => s.chunkIndex === chunkIndex)
  const chunkId = slot?.hasTimings ? slot.chunkId : null
  const nextId = slots.find((s) => s.chunkIndex > chunkIndex && s.hasTimings)?.chunkId ?? null

  useEffect(() => {
    if (!voiceId) return
    let live = true
    if (chunkId && getCachedTimings(chunkId, voiceId) === undefined) {
      void loadTimings(chunkId, voiceId).then(() => {
        if (live) bump((n) => n + 1)
      })
    }
    if (nextId) void loadTimings(nextId, voiceId)
    return () => {
      live = false
    }
  }, [chunkId, nextId, voiceId])

  if (!chunkId || !voiceId) return null
  return getCachedTimings(chunkId, voiceId) ?? null
}
