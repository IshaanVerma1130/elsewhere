'use client'

import { useCallback } from 'react'
import type { Timeline } from '@/lib/player/timeline'
import { elapsedMsForChar } from '@/lib/player/highlight'
import { getCachedTimings, loadTimings } from '@/lib/player/timings-client'
import { usePlayerStore } from '@/stores/playerStore'
import { useReaderStore } from '@/stores/readerStore'
import { usePageVoice, useViewedBook } from '@/components/player/ViewedBook'

/** How long a click waits for a passage's timings before using the estimate. */
const TIMINGS_WAIT_MS = 800

/**
 * Listen from a character in a passage.
 *
 * The one map from text to time. The chunk bars and the notes index both
 * go through it; two copies of this map is how the reader and the voice
 * drift apart.
 */
export function useListenFrom(timeline: Timeline) {
  const setPosition = usePlayerStore((s) => s.setPosition)
  const play = usePlayerStore((s) => s.play)
  const setFollowing = useReaderStore((s) => s.setFollowing)
  const viewed = useViewedBook()
  const [voiceId] = usePageVoice()

  return useCallback(
    async (chunkIndex: number, charOffset: number) => {
      // From the TIMELINE, not the entries prop. The timeline is what the
      // highlight is apportioned against, and it carries the durations of
      // audio generated in this browser; the prop still has null for them.
      // Reading a different duration here than the highlight reads is the
      // one way this could land somewhere the highlight disagrees with.
      const target = timeline.slots.find((s) => s.chunkIndex === chunkIndex)
      // Stored word timings put the seek on the clicked word. If the
      // passage has them but they have not arrived, wait briefly; a click
      // must not hang on the network, so past that the estimate does it.
      let timings = null
      if (target?.hasTimings) {
        timings = getCachedTimings(target.chunkId, voiceId)
        if (timings === undefined) {
          const ctrl = new AbortController()
          const timer = setTimeout(() => ctrl.abort(), TIMINGS_WAIT_MS)
          timings = await loadTimings(target.chunkId, voiceId, ctrl.signal)
          clearTimeout(timer)
        }
      }
      const at = target
        ? elapsedMsForChar(target.sentenceOffsets, charOffset, target.durationMs, timings)
        : 0
      // A click on another book's text is the one thing that hands it the
      // transport. Browsing never does; this does, and plays from the word.
      if (viewed && usePlayerStore.getState().book?.bookId !== viewed.bookId) {
        viewed.takeOver(chunkIndex, at)
      } else {
        setPosition(chunkIndex, at)
        play()
      }
      setFollowing(true)
    },
    [timeline, setPosition, play, setFollowing, viewed, voiceId],
  )
}
