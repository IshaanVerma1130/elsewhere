'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { BrowserAudioStore } from '@/lib/audio/browser-store'

export type AudioTally = {
  /** Distinct passages with audio, here or on the server. */
  passages: number
  /** Bytes the server holds - what deleting frees from the cloud quota. */
  cloudBytes: number
  /** Bytes this browser holds. */
  localBytes: number
}

export type AudioInventory = {
  /** Per voice, keyed `${providerId}:${voiceId}`. */
  byVoice: Map<string, AudioTally>
  all: AudioTally & { voices: number }
}

type ServerRow = { chunkId: string; providerId: string; voiceId: string; storageKey: string | null; sizeBytes: number | null }

/**
 * What audio a book has, per voice and in all, from both places it can
 * be: the server's renditions (with their sizes) and this browser's own
 * store. "Manage audio" states these before anything is deleted, so the
 * confirmation names real numbers rather than an unnamed quantity.
 *
 * Read when asked (`refresh`) - on opening the Studio and after a delete -
 * not on every render: it reads every held passage's size from IndexedDB.
 */
export function useAudioInventory(
  bookId: string,
  store: BrowserAudioStore | null,
): { inventory: AudioInventory | null; refresh: () => void } {
  const [inventory, setInventory] = useState<AudioInventory | null>(null)
  const request = useRef(0)

  const refresh = useCallback(async () => {
    const id = ++request.current
    try {
      const [res, held] = await Promise.all([
        fetch(`/api/books/${bookId}/renditions`, { cache: 'no-store' }),
        store ? store.heldRenditions(bookId) : Promise.resolve([]),
      ])
      if (!res.ok || id !== request.current) return
      const body = (await res.json()) as { renditions?: ServerRow[] }
      const renditions = Array.isArray(body.renditions) ? body.renditions : []
      if (id !== request.current) return
      const voices = new Map<string, { chunks: Set<string>; cloudBytes: number; localBytes: number }>()
      const voice = (providerId: string, voiceId: string) => {
        const key = `${providerId}:${voiceId}`
        let v = voices.get(key)
        if (!v) voices.set(key, (v = { chunks: new Set(), cloudBytes: 0, localBytes: 0 }))
        return v
      }
      for (const r of renditions) {
        const v = voice(r.providerId, r.voiceId)
        v.chunks.add(r.chunkId)
        if (r.storageKey) v.cloudBytes += r.sizeBytes ?? 0
      }
      for (const h of held) {
        const v = voice(h.providerId, h.voiceId)
        v.chunks.add(h.chunkId)
        v.localBytes += h.sizeBytes
      }
      const byVoice = new Map<string, AudioTally>()
      const all = { passages: 0, cloudBytes: 0, localBytes: 0, voices: 0 }
      for (const [key, v] of voices) {
        byVoice.set(key, { passages: v.chunks.size, cloudBytes: v.cloudBytes, localBytes: v.localBytes })
        all.passages += v.chunks.size
        all.cloudBytes += v.cloudBytes
        all.localBytes += v.localBytes
        all.voices += 1
      }
      setInventory({ byVoice, all })
    } catch {
      // Best effort, like every other storage read here: the section keeps
      // whatever it last knew.
    }
  }, [bookId, store])

  useEffect(() => {
    void refresh()
  }, [refresh])

  return { inventory, refresh: useCallback(() => void refresh(), [refresh]) }
}
