'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { openAudioStore, type BrowserAudioStore } from '@/lib/audio/browser-store'
import { presence, type Presence } from '@/lib/audio/presence'
import { MOVE_MARKER_STALE_MS } from '@/lib/audio/moves'
import { RUN_HEARTBEAT_STALE_MS } from '@/lib/audio/upload-queue'
import { useTransferStore } from '@/stores/transferStore'
import { AUDIO_LOCAL_CLEARED_EVENT, announceHeldChanged, type LocalClearedDetail } from '@/lib/player/rendition-events'

type RenditionsResponse = {
  home: 'cloud' | 'device' | null
  deviceId: string | null
  deviceLabel: string | null
  reservation: { kind: string; deviceId: string } | null
  renditions: { chunkId: string; voiceId: string; storageKey: string | null }[]
}

/**
 * What §8 actually shows for one book, refreshed from the server's own
 * record - never trusting what this browser last remembered about itself.
 *
 * R14c: fetches on mount, when this book's local copies were just cleared
 * (UploadQueueHost, after a move-to-cloud settles), and when the transfer
 * store reports this book's upload as settled/done - and nowhere else. A
 * naive effect keyed on the whole transfer-store slice would refire on
 * every progress tick of an unrelated upload, so the 'done' transition is
 * watched with a ref instead of being re-fetched on every render where the
 * status happens to already be 'done'.
 *
 * M10 (Part 4 final review): returns `{ presence, refresh }` - a manual
 * refresh (e.g. right after starting a move) needs a handle, not just the
 * automatic triggers above. Two more M10 fixes live in `refresh` itself:
 * the store is opened once and reused, not reopened on every call; and a
 * request id guards against an in-flight call for a bookId this hook has
 * since moved past (or a call this same bookId's own next refresh has
 * already superseded) overwriting newer state with a stale response.
 */
export function useAudioPresence(bookId: string): { presence: Presence | null; refresh: () => void; checked: boolean } {
  const [result, setResult] = useState<Presence | null>(null)
  // True once a check has finished, answered or not: a failed read leaves
  // presence null, and a surface waiting on it must not wait forever.
  const [checked, setChecked] = useState(false)
  const transferStatus = useTransferStore((s) => s.byBook[bookId]?.status)
  const prevStatus = useRef(transferStatus)
  const storeRef = useRef<Promise<BrowserAudioStore | null> | null>(null)
  const requestId = useRef(0)

  const refresh = useCallback(async () => {
    const id = ++requestId.current
    try {
      if (!storeRef.current) storeRef.current = openAudioStore()
      const [renditionsRes, store] = await Promise.all([
        fetch(`/api/books/${bookId}/renditions`),
        storeRef.current,
      ])
      // M10: a later call (this bookId or a new one) has already started -
      // its response, once it lands, is the one that should win.
      if (id !== requestId.current) return
      if (!renditionsRes.ok) return setChecked(true)
      const data = (await renditionsRes.json()) as RenditionsResponse
      const [held, thisDevice, movingSince, outbox] = await Promise.all([
        store ? store.heldRenditions(bookId) : Promise.resolve([]),
        store ? store.deviceId() : Promise.resolve(''),
        store ? store.movingSince(bookId) : Promise.resolve(null),
        store ? store.outbox(bookId) : Promise.resolve([]),
      ])
      if (id !== requestId.current) return
      // No home means no audio anywhere: its audio was deleted, from this
      // browser or another (Manage audio). Whatever this browser still
      // holds for it is a leftover - and any of it still in the outbox
      // would be sent up again under the book's next reservation, bringing
      // deleted audio back. Cleared here, where every browser looks when it
      // opens the book. Never while a run or a move is live in this
      // browser: a run claims a home before it writes a byte, and a fresh
      // heartbeat with no home is a run about to, not a leftover.
      if (store && data.home === null && (held.length > 0 || outbox.length > 0) && !(movingSince !== null && Date.now() - movingSince < MOVE_MARKER_STALE_MS)) {
        const since = await store.runActiveSince(bookId)
        if (since === null || Date.now() - since >= RUN_HEARTBEAT_STALE_MS) {
          await store.deleteBook(bookId)
          announceHeldChanged(bookId)
          held.length = 0
          outbox.length = 0
        }
      }
      setResult(
        presence({
          home: data.home,
          deviceId: data.deviceId,
          deviceLabel: data.deviceLabel,
          thisDevice,
          server: data.renditions,
          held,
          reservation: data.reservation,
          moving: movingSince !== null && Date.now() - movingSince < MOVE_MARKER_STALE_MS,
          pendingUploads: outbox.length,
        }),
      )
    } catch {
      // Best effort: a failed check just leaves whatever presence was
      // already shown on screen, the same as any other transient fetch.
      if (id === requestId.current) setChecked(true)
    }
  }, [bookId])

  useEffect(() => {
    void refresh()
  }, [refresh])

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<LocalClearedDetail>).detail
      if (detail?.bookId === bookId) void refresh()
    }
    window.addEventListener(AUDIO_LOCAL_CLEARED_EVENT, handler)
    return () => window.removeEventListener(AUDIO_LOCAL_CLEARED_EVENT, handler)
  }, [bookId, refresh])

  useEffect(() => {
    if (transferStatus === 'done' && prevStatus.current !== 'done') void refresh()
    prevStatus.current = transferStatus
  }, [transferStatus, refresh])

  return { presence: result, checked: checked || result !== null, refresh: useCallback(() => void refresh(), [refresh]) }
}
