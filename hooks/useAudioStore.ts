'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { openAudioStoreDetailed, type BrowserAudioStore } from '@/lib/audio/browser-store'
import { clientLog } from '@/lib/log/client'

/**
 * Opens this browser's audio store, once.
 *
 * `unavailable` is true only when browser storage is ENABLED and IndexedDB
 * could not be opened - private windows and blocked site data both present
 * that way. A server-storage deployment has no business complaining about
 * IndexedDB, so the flag stays false there however unavailable it is.
 *
 * `blocked` (P5-8, Part 5 controller ruling) narrows one specific reason
 * `unavailable` can be true: another tab of this app is open on an older
 * version and IndexedDB refuses to upgrade underneath it. The private-window
 * copy ("try a normal window, or allow this site to store data") is simply
 * false for this reader - closing the other tab is what actually fixes it -
 * so a caller that shows the reason needs the two told apart, not folded
 * into one boolean the way `openAudioStore` still folds them for everyone
 * else.
 *
 * Persistence is requested once, on first open. It is best-effort on every
 * engine, and Safari deletes all script-writable storage after seven days
 * without a visit regardless, so export is the real answer and this is only
 * a hedge.
 */
export function useAudioStore(enabled: boolean): {
  store: BrowserAudioStore | null
  unavailable: boolean
  blocked: boolean
} {
  const [store, setStore] = useState<BrowserAudioStore | null>(null)
  const [unavailable, setUnavailable] = useState(false)
  const [blocked, setBlocked] = useState(false)
  const askedToPersist = useRef(false)

  useEffect(() => {
    if (!enabled) {
      setStore(null)
      setUnavailable(false)
      setBlocked(false)
      return
    }
    let cancelled = false

    void (async () => {
      const { store: opened, blocked: wasBlocked } = await openAudioStoreDetailed()
      if (cancelled) return
      setStore(opened)
      setUnavailable(opened === null)
      setBlocked(wasBlocked)
      if (!opened || askedToPersist.current) return
      askedToPersist.current = true

      try {
        if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
          const granted = await navigator.storage.persist()
          clientLog({ level: 'info', event: 'store.persist.requested', granted })
        }
      } catch {
        // Nothing to do about a refusal, and it must not stop a run.
      }
    })()

    return () => {
      cancelled = true
    }
  }, [enabled])

  return { store, unavailable, blocked }
}

/**
 * Which chunks of a book this device already holds.
 *
 * Read once per book and voice rather than per chunk, and refreshed
 * explicitly when the run stores something - the set only grows by writes
 * this page itself makes, so polling it would be asking a question whose
 * answer only this page can change.
 */
export function useHeldChunkIds(
  store: BrowserAudioStore | null,
  bookId: string,
  providerId: string,
  voiceId: string,
): { held: Set<string>; readFor: string | null; refresh: () => void } {
  const [held, setHeld] = useState<Set<string>>(new Set())
  // Which (book, provider, voice) `held` was last read for. Until it matches
  // the current key, an empty set means "not looked yet", not "none here".
  const [readFor, setReadFor] = useState<string | null>(null)
  const [nonce, setNonce] = useState(0)

  useEffect(() => {
    if (!store) {
      setHeld(new Set())
      setReadFor(null)
      return
    }
    let cancelled = false
    const key = heldKey(bookId, providerId, voiceId)
    void store.heldChunkIds(bookId, providerId, voiceId).then((ids) => {
      if (cancelled) return
      setHeld(ids)
      setReadFor(key)
    })
    return () => {
      cancelled = true
    }
  }, [store, bookId, providerId, voiceId, nonce])

  return { held, readFor, refresh: useCallback(() => setNonce((n) => n + 1), []) }
}

export function heldKey(bookId: string, providerId: string, voiceId: string): string {
  return `${bookId}|${providerId}|${voiceId}`
}

/**
 * Drops audio for books this account no longer has.
 *
 * A book deleted on ANOTHER device leaves its blobs here forever: the server
 * cascade cannot reach them, and the delete that would have is not happening
 * in this browser. One index read against a leak nothing else would surface.
 */
export function useOrphanSweep(store: BrowserAudioStore | null, serverBookIds: string[]): void {
  const swept = useRef(false)

  useEffect(() => {
    if (!store || swept.current) return
    swept.current = true
    const known = new Set(serverBookIds)

    void (async () => {
      try {
        for (const bookId of await store.heldBookIds()) {
          if (known.has(bookId)) continue
          await store.deleteBook(bookId)
          clientLog({ level: 'info', event: 'store.orphan.cleared', bookId })
        }
      } catch {
        // Housekeeping. It must never stop the shelf from rendering.
      }
    })()
  }, [store, serverBookIds])
}
