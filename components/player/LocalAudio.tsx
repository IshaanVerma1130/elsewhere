'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { usePagePlayer } from '@/components/player/ViewedBook'
import { heldKey, useAudioStore, useHeldChunkIds } from '@/hooks/useAudioStore'
import { renditionProviderId } from '@/lib/adapters/tts/engines'
import type { BrowserAudioStore } from '@/lib/audio/browser-store'
import { AUDIO_HELD_EVENT, announceHeldChanged, type HeldChangedDetail } from '@/lib/player/rendition-events'

export type LocalAudio = {
  /**
   * True when THIS DEPLOYMENT keeps audio in the browser.
   *
   * Distinct from `store !== null`, and the distinction is the point: with
   * browser storage on, the store is null both before it has opened and
   * when it cannot be opened at all. A run started in either of those
   * windows uploads its bytes to a server configured not to accept them,
   * which answers 400 per chunk after paying for the synthesis.
   */
  enabled: boolean
  /** Null on a server-storage deployment, and when IndexedDB is unusable. */
  store: BrowserAudioStore | null
  /** True only when browser storage is on and the store could not be opened. */
  unavailable: boolean
  /**
   * P5-8: `unavailable` is true, specifically because another tab of this
   * app is open on an older version and IndexedDB refuses to upgrade
   * underneath it - closing that tab is the actual fix, which the generic
   * private-window copy does not say.
   */
  blocked: boolean
  /** Chunks of this book this device holds, for the current voice. */
  held: Set<string>
  /**
   * False while the held set has not been read yet. An empty `held` before
   * then is ignorance, not absence, and nothing should claim "no audio".
   */
  settled: boolean
  /** Re-read the held set, after a run stores something. */
  refresh: () => void
  /**
   * The chunk most recently written by a run.
   *
   * Carried so a cached blob URL for it can be dropped: regenerating a chunk
   * replaces its bytes while the old object URL still points at the previous
   * recording, which is the blob-mode twin of the ?v=renditionId bug this
   * project already fixed once.
   */
  lastStored: string | null
  /** Announce that a chunk's bytes were just written. */
  noteStored: (chunkId: string) => void
  /** The id this voice's audio is keyed under: the engine's ('kokoro', 'piper'), not the deployment's. */
  providerId: string
  voiceId: string
}

const EMPTY: LocalAudio = {
  enabled: false,
  store: null,
  unavailable: false,
  blocked: false,
  held: new Set(),
  settled: true,
  refresh: () => {},
  lastStored: null,
  noteStored: () => {},
  providerId: '',
  voiceId: '',
}

const LocalAudioContext = createContext<LocalAudio | null>(null)

/**
 * One copy of "what audio this browser is holding", shared by everything
 * that needs it.
 *
 * Four surfaces need it and they are in different trees: the transport
 * resolves its sources from it, the reader overlays it onto the timeline,
 * export reads its bytes, and the generation panel writes to it. Threading
 * a store object down from a SERVER component is not possible at all, so a
 * context is not a convenience here - it is the only channel.
 *
 * The voice comes from the player store rather than a prop, because it
 * changes at runtime and the held set is keyed by it: a stale voice would
 * have the reader overlay one recording's chunks onto another's timeline.
 */
export function LocalAudioProvider({
  enabled,
  bookId,
  providerId,
  fallbackVoiceId,
  children,
}: {
  enabled: boolean
  bookId: string
  providerId: string
  /** Until the player store has been seeded with the real one. */
  fallbackVoiceId: string
  children: ReactNode
}) {
  const storeVoiceId = usePagePlayer((s) => s.voiceId)
  const voiceId = storeVoiceId || fallbackVoiceId

  // Audio is held under the engine that made it, which in a browser
  // deployment the voice decides ('piper' or 'kokoro'), so everything that
  // reads this context - the transport, export, delete - keys by that.
  const keyProvider = renditionProviderId(providerId, voiceId)

  const { store, unavailable, blocked } = useAudioStore(enabled)
  const { held, readFor, refresh: readAgain } = useHeldChunkIds(store, bookId, keyProvider, voiceId)
  // The first paint used to announce "No audio yet" and "0 of 1105" on
  // every visit, then flip to the truth a moment later once IndexedDB
  // answered. Until this device has been asked, it has not said no.
  const settled = !enabled || unavailable || readFor === heldKey(bookId, keyProvider, voiceId)
  const [lastStored, setLastStored] = useState<string | null>(null)

  // The transport lives in the root layout now, so a book can have two
  // providers at once - the page's and the transport's. A write made under
  // one must reach the other, or the bar would go on treating a freshly
  // stored chunk as missing. Both announce, and both listen, including to
  // themselves: one path, whoever wrote.
  useEffect(() => {
    const onHeld = (event: Event) => {
      const detail = (event as CustomEvent<HeldChangedDetail>).detail
      if (detail?.bookId !== bookId) return
      if (detail.chunkId) setLastStored(detail.chunkId)
      readAgain()
    }
    window.addEventListener(AUDIO_HELD_EVENT, onHeld)
    return () => window.removeEventListener(AUDIO_HELD_EVENT, onHeld)
  }, [bookId, readAgain])

  const refresh = useCallback(() => announceHeldChanged(bookId), [bookId])
  const noteStored = useCallback((chunkId: string) => announceHeldChanged(bookId, chunkId), [bookId])

  const value = useMemo<LocalAudio>(
    () => ({
      enabled,
      store,
      unavailable,
      blocked,
      held,
      settled,
      refresh,
      lastStored,
      noteStored,
      providerId: keyProvider,
      voiceId,
    }),
    [enabled, store, unavailable, blocked, held, settled, refresh, lastStored, noteStored, keyProvider, voiceId],
  )

  return <LocalAudioContext.Provider value={value}>{children}</LocalAudioContext.Provider>
}

/**
 * The shared local audio, or an inert stand-in.
 *
 * The stand-in is what lets every consumer be rendered and tested on its
 * own: a null store and an empty held set is exactly the server-storage
 * case, which is the behaviour those components had before any of this
 * existed.
 */
export function useLocalAudio(): LocalAudio {
  return useContext(LocalAudioContext) ?? EMPTY
}
