'use client'

import { useEffect } from 'react'
import { usePlayerStore } from '@/stores/playerStore'
import { narrationNowMs } from '@/lib/player/clock'
import { spokenWordIndex } from '@/lib/player/highlight'
import { chunkRange } from '@/lib/reader/chunk-range'
import { WORD_PRIORITY } from '@/lib/reader/paint'
import type { WordTiming } from '@/lib/read-along/word-timing'

/** The name globals.css styles with ::highlight(). */
const WORD = 'narration-word'

const supported = () => typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight !== 'undefined'

/**
 * Underlines the word being spoken, through the CSS Custom Highlight API.
 *
 * A highlight, not a wrapping span: the book is ~10,000 spans and a word
 * changes several times a second, so anything that touches React state or
 * the DOM tree would re-render or re-lay-out the page at that rate. A
 * registered Range restyles text without either.
 *
 * The frame loop reads the element's own clock (see lib/player/clock);
 * `timeupdate` arrives four times a second, which is a word or two late.
 * It runs only while it can be seen - playing, the tab visible - and
 * cancels its frame on every way out. Paused, the word is painted once and
 * again on each seek, so it is never stale.
 * Where the API does not exist nothing is drawn and nothing else changes.
 */
export function useWordHighlight({
  chunkId,
  chunkIndex,
  timings,
  playing,
  enabled,
}: {
  chunkId: string | null
  /** The passage `chunkId` and `timings` belong to. */
  chunkIndex: number
  timings: WordTiming[] | null
  playing: boolean
  enabled: boolean
}): void {
  const active = supported() && enabled && Boolean(chunkId) && Boolean(timings?.length)

  // Whatever was painted belongs to the passage and timings it was painted
  // for. Kept apart from the loop so that pausing, which restarts the loop,
  // does not wipe the word.
  useEffect(() => {
    if (!supported()) return
    return () => {
      CSS.highlights.delete(WORD)
    }
  }, [chunkId, timings, enabled])

  useEffect(() => {
    if (!active || !chunkId || !timings) return

    let shown = -2
    // What is painted, and the text it covered when it was painted.
    let painted: { range: Range; text: string } | null = null

    const paint = () => {
      // At a passage boundary the player has already moved to the next
      // chunk while these timings still belong to the last: the element's
      // clock restarts at zero, and read against the old timings it would
      // underline a word from the start of the passage that just ended.
      if (usePlayerStore.getState().chunkIndex !== chunkIndex) return
      const ms = narrationNowMs()
      if (ms === null) return
      // The Range hangs off text nodes inside the run spans, and those are
      // re-sliced whenever the halo moves to a new sentence or a mark
      // changes: React rewrites or replaces the nodes and the Range
      // collapses or slides onto other characters. The loop reaches a
      // sentence's first word before the halo's re-render does, so this is
      // the common case, not the rare one. A Range that no longer covers
      // what it was painted over is painted again.
      if (
        painted &&
        (painted.range.collapsed ||
          !painted.range.startContainer.isConnected ||
          painted.range.toString() !== painted.text)
      ) {
        shown = -2
      }
      // The lead the sentence halo uses, so the two never disagree.
      const word = spokenWordIndex(timings, ms)
      if (word === shown) return
      shown = word
      const range = word >= 0 ? chunkRange(document, chunkId, timings[word][0], timings[word][1]) : null
      if (range) {
        painted = { range, text: range.toString() }
        const highlight = new Highlight(range)
        highlight.priority = WORD_PRIORITY
        CSS.highlights.set(WORD, highlight)
      } else {
        painted = null
        CSS.highlights.delete(WORD)
      }
    }

    if (!playing) {
      // Paused there is no loop, but the word must still be right: after a
      // seek, on switching the setting on, and on opening a saved position.
      // Each waits a frame, because the player sets the element's
      // currentTime in an effect that runs after the store changes.
      let pending: number | null = null
      const once = () => {
        pending = null
        paint()
      }
      const schedule = () => {
        if (pending === null) pending = requestAnimationFrame(once)
      }
      schedule()
      // Imperatively, not a selector: seekId moves on every seek, and a
      // subscription that re-rendered here would re-render the book.
      let seek = usePlayerStore.getState().seekId
      const unsubscribe = usePlayerStore.subscribe((s) => {
        if (s.seekId === seek) return
        seek = s.seekId
        schedule()
      })
      return () => {
        unsubscribe()
        if (pending !== null) cancelAnimationFrame(pending)
      }
    }

    let frame: number | null = null
    const tick = () => {
      frame = requestAnimationFrame(tick)
      paint()
    }
    const stop = () => {
      if (frame !== null) cancelAnimationFrame(frame)
      frame = null
    }
    const onVisibility = () => {
      stop()
      if (document.visibilityState === 'visible') frame = requestAnimationFrame(tick)
    }

    if (document.visibilityState === 'visible') frame = requestAnimationFrame(tick)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      stop()
    }
  }, [active, playing, chunkId, chunkIndex, timings])
}
