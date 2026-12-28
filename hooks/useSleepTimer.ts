'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { usePlayerStore } from '@/stores/playerStore'

/** The choices, in minutes. `chapter` stops at the end of the current one. */
export const SLEEP_OPTIONS = [15, 30, 45, 60] as const

export type SleepSetting = { kind: 'off' } | { kind: 'minutes'; minutes: number } | { kind: 'chapter' }

/**
 * Stop playing, later.
 *
 * Counts down in wall-clock time rather than audio time, because the
 * person setting it is falling asleep in wall-clock time - pausing to
 * answer the door should not buy them another ten minutes of book.
 *
 * "End of chapter" is the other thing people mean by this, and it is not
 * a duration at all: it is a boundary. The caller supplies the chapter's
 * last chunk, and playback stops when the position passes it.
 */
export function useSleepTimer(lastChunkOfChapter: number | null) {
  const [setting, setSetting] = useState<SleepSetting>({ kind: 'off' })
  const [remainingMs, setRemainingMs] = useState<number | null>(null)
  const pause = usePlayerStore((s) => s.pause)
  const chunkIndex = usePlayerStore((s) => s.chunkIndex)
  const deadline = useRef<number | null>(null)

  const set = useCallback((next: SleepSetting) => {
    setSetting(next)
    deadline.current = next.kind === 'minutes' ? Date.now() + next.minutes * 60_000 : null
    setRemainingMs(next.kind === 'minutes' ? next.minutes * 60_000 : null)
  }, [])

  useEffect(() => {
    if (setting.kind !== 'minutes') return
    const id = setInterval(() => {
      const left = (deadline.current ?? 0) - Date.now()
      if (left <= 0) {
        pause()
        setSetting({ kind: 'off' })
        setRemainingMs(null)
        deadline.current = null
        return
      }
      setRemainingMs(left)
    }, 1000)
    return () => clearInterval(id)
  }, [setting, pause])

  useEffect(() => {
    if (setting.kind !== 'chapter' || lastChunkOfChapter === null) return
    // Strictly past: stopping ON the last chunk would cut the chapter's
    // final passage off, which is the one thing "end of chapter" promises.
    if (chunkIndex > lastChunkOfChapter) {
      pause()
      setSetting({ kind: 'off' })
    }
  }, [setting, chunkIndex, lastChunkOfChapter, pause])

  return { setting, set, remainingMs }
}
