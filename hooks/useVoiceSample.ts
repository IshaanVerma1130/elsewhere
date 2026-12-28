'use client'

import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react'
import { usePlayerStore } from '@/stores/playerStore'

/*
 * The one clip playing anywhere on the page. Module-level, not per hook:
 * the Studio draws a Preview button per voice, each with its own hook, and
 * a clip held per hook let a second Preview start over the first.
 */
type Clip = { el: HTMLAudioElement; id: string; owner: object }
let clip: Clip | null = null
const listeners = new Set<() => void>()

function setClip(next: Clip | null) {
  // Detach before pausing so a late `ended`/`error` from the old clip cannot
  // clear the one that replaced it.
  if (clip && clip !== next) {
    clip.el.onended = null
    clip.el.onerror = null
    clip.el.pause()
  }
  clip = next
  for (const l of listeners) l()
}

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

/**
 * One short voice clip at a time, never over the book. Shared by the
 * landing film's cast list and VoiceAudition, so the rule "two narrators
 * never talk at once" lives in one place.
 */
export function useVoiceSample() {
  // This hook's identity: it stops only what it started.
  const owner = useRef({}).current
  const activeId = useSyncExternalStore(
    subscribe,
    () => (clip?.owner === owner ? clip.id : null),
    () => null,
  )
  const pauseBook = usePlayerStore((s) => s.pause)
  const bookPlaying = usePlayerStore((s) => s.isPlaying)

  const stop = useCallback(() => {
    if (clip?.owner === owner) setClip(null)
  }, [owner])

  useEffect(() => stop, [stop])

  // Starting a clip pauses the book first, so this fires only when the book
  // is what started.
  useEffect(() => {
    if (bookPlaying) stop()
  }, [bookPlaying, stop])

  const toggle = useCallback(
    (id: string, src: string) => {
      if (clip?.owner === owner && clip.id === id) return setClip(null)
      pauseBook()
      // Created on press, never on render: nothing is fetched until asked.
      const el = new Audio(src)
      const mine: Clip = { el, id, owner }
      const reset = () => {
        if (clip === mine) setClip(null)
      }
      el.onended = reset
      el.onerror = reset
      setClip(mine)
      void el.play().catch(reset)
    },
    [owner, pauseBook],
  )

  // The playing clip, for a caller that follows its time (the landing's
  // "Hear a page" read-along). Null when nothing of this hook's plays.
  const element = useCallback(() => (clip?.owner === owner ? clip.el : null), [owner])

  return { activeId, toggle, stop, element }
}
