import type { Timeline, TimelineSlot } from './timeline'
import { elapsedMsForChar } from './highlight'
import type { WordTiming } from '@/lib/read-along/word-timing'

/**
 * How far into a sentence "previous" still means "the one before". A CD
 * player's rule: a press just after a sentence begins goes back a whole
 * sentence; a press later on restarts the one being read.
 */
export const RESTART_WINDOW_MS = 1500

/**
 * When each sentence of a passage begins, in ms from the passage start.
 *
 * Built from elapsedMsForChar, the same map the reader uses to seek a
 * click, so a skip lands on exactly the sentence the highlight then
 * lights: word timings where the rendition has them, the character
 * estimate where it does not. Forced non-decreasing and anchored at 0,
 * because a timing lookup can put a sentence's first word a hair before
 * the previous one's when a heading has no words of its own.
 */
export function sentenceStartsMs(
  slot: Pick<TimelineSlot, 'sentenceOffsets' | 'durationMs'>,
  timings: WordTiming[] | null,
): number[] {
  const offsets = slot.sentenceOffsets
  if (offsets.length === 0) return [0]
  const starts = offsets.map((o) => elapsedMsForChar(offsets, o.start, slot.durationMs, timings))
  starts[0] = 0
  for (let i = 1; i < starts.length; i += 1) starts[i] = Math.max(starts[i], starts[i - 1])
  return starts
}

/**
 * Where "next sentence" or "previous sentence" goes from `at`, or null when
 * there is nowhere to go: nothing after `at` has audio yet, or `at` is not
 * on the timeline at all.
 */
export function sentenceSkipTarget(
  timeline: Timeline,
  at: { chunkIndex: number; offsetMs: number },
  dir: 1 | -1,
  timingsFor: (slot: TimelineSlot) => WordTiming[] | null,
): { chunkIndex: number; offsetMs: number } | null {
  const i = timeline.slots.findIndex((s) => s.chunkIndex === at.chunkIndex)
  if (i < 0) return null
  const slot = timeline.slots[i]
  const starts = sentenceStartsMs(slot, timingsFor(slot))

  if (dir === 1) {
    const next = starts.find((s) => s > at.offsetMs + 1)
    if (next !== undefined) return { chunkIndex: slot.chunkIndex, offsetMs: next }
    // Over any passage with no audio (failed, or not made yet) to the next
    // one that has it - the step playback itself takes. Null only at the
    // true edge of the made audio.
    const after = timeline.slots.slice(i + 1).find((x) => x.generated)
    return after ? { chunkIndex: after.chunkIndex, offsetMs: 0 } : null
  }

  let k = 0
  for (let j = 0; j < starts.length; j += 1) if (starts[j] <= at.offsetMs) k = j
  if (at.offsetMs - starts[k] > RESTART_WINDOW_MS) return { chunkIndex: slot.chunkIndex, offsetMs: starts[k] }
  if (k > 0) return { chunkIndex: slot.chunkIndex, offsetMs: starts[k - 1] }
  // The nearest earlier passage with audio; none (the book's start, or
  // nothing made before here) leaves the start of this one.
  const before = timeline.slots.slice(0, i).reverse().find((x) => x.generated)
  if (!before) return { chunkIndex: slot.chunkIndex, offsetMs: 0 }
  const prev = sentenceStartsMs(before, timingsFor(before))
  return { chunkIndex: before.chunkIndex, offsetMs: prev[prev.length - 1] }
}
