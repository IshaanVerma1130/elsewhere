'use client'

import { useEffect } from 'react'
import { usePlayerStore, isPlaybackSpeed } from '@/stores/playerStore'

const KEY = (bookId: string) => `speed:${bookId}`

/**
 * Remembers how fast to read THIS book.
 *
 * Speed is per book, not per account: people race through a manual at
 * 1.5 and take a novel at 1. One global setting means every book opens
 * at whatever speed the last one needed.
 *
 * Kept in localStorage rather than on the row, because it is a property
 * of listening on this device - the speed that suits headphones on a
 * commute is not the speed that suits a kitchen speaker - and because a
 * preference is not worth a write to the database on every change.
 */
export function useBookSpeed(bookId: string): void {
  const speed = usePlayerStore((s) => s.speed)
  const setSpeed = usePlayerStore((s) => s.setSpeed)

  // Restore on arrival, before anything plays.
  useEffect(() => {
    try {
      const raw = localStorage.getItem(KEY(bookId))
      const stored = raw === null ? NaN : Number(raw)
      if (isPlaybackSpeed(stored)) setSpeed(stored)
    } catch {
      // Private window or blocked storage. The default speed is fine.
    }
  }, [bookId, setSpeed])

  useEffect(() => {
    try {
      localStorage.setItem(KEY(bookId), String(speed))
    } catch {
      // As above: losing a remembered speed is not worth surfacing.
    }
  }, [bookId, speed])
}
