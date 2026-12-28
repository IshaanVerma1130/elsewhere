'use client'

import { useEffect, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useRunStore } from '@/stores/runStore'

/** How many chunks a run must make before its pace is worth quoting. */
const SETTLED_AFTER = 3

/**
 * How long this book's run has left, from its own pace: the time per chunk
 * this run has actually made, times the chunks still to make. Chunks it
 * skipped as already there take no time, and counting them made a
 * continued run's estimate collapse once it reached them. Null until the run
 * has made a few (the first include loading the voice, and say nothing
 * about the rest), and whenever this book is not the one being made.
 */
export function useRunPace(bookId: string): { leftMs: number | null } {
  // Shallow: a fresh object per read would re-render on every store write.
  const run = useRunStore(
    useShallow((s) => (s.bookId === bookId ? { ready: s.ready, made: s.made, total: s.total, phase: s.phase } : null)),
  )
  const start = useRef<{ at: number; made: number } | null>(null)
  const [now, setNow] = useState(() => Date.now())

  const generating = run?.phase === 'generating'
  useEffect(() => {
    if (!generating) {
      start.current = null
      return
    }
    // Measured from when making began, not from when the voice loaded.
    start.current ??= { at: Date.now(), made: useRunStore.getState().made }
    const id = window.setInterval(() => setNow(Date.now()), 15_000)
    return () => window.clearInterval(id)
  }, [generating])

  if (!run || !generating || !start.current) return { leftMs: null }
  const made = run.made - start.current.made
  if (made < SETTLED_AFTER) return { leftMs: null }
  const perChunk = (Math.max(now, Date.now()) - start.current.at) / made
  return { leftMs: Math.max(0, (run.total - run.ready) * perChunk) }
}
