import { describe, it, expect } from 'vitest'
import { sentenceStartsMs, sentenceSkipTarget, RESTART_WINDOW_MS } from '../sentence-skip'
import { SEEK_LEAD_MS } from '../highlight'
import type { Timeline, TimelineSlot } from '../timeline'
import type { WordTiming } from '@/lib/read-along/word-timing'

// Three sentences of 10 characters each.
const offsets = [{ start: 0, end: 10 }, { start: 10, end: 20 }, { start: 20, end: 30 }]

function slot(i: number, startMs: number, generated = true): TimelineSlot {
  return {
    chunkIndex: i, chunkId: `c${i}`, chapterId: 'ch', startMs, durationMs: 3000,
    generated, failed: false, storageKey: generated ? `k${i}` : null, renditionId: null,
    textLength: 30, sentenceOffsets: offsets, hasTimings: false,
  }
}
const timeline = (slots: TimelineSlot[]): Timeline => ({ slots, totalMs: slots.length * 3000 })
const noTimings = () => null

describe('sentence starts', () => {
  it('apportions by characters when the rendition has no word timings', () => {
    expect(sentenceStartsMs(slot(0, 0), null)).toEqual([0, 1000, 2000])
  })

  it('uses the first word of each sentence, less the seek lead, when timings exist', () => {
    const timings: WordTiming[] = [[0, 4, 0], [10, 14, 1400], [20, 24, 2600]]
    expect(sentenceStartsMs(slot(0, 0), timings)).toEqual([0, 1400 - SEEK_LEAD_MS, 2600 - SEEK_LEAD_MS])
  })
})

describe('skipping by sentence', () => {
  const tl = timeline([slot(0, 0), slot(1, 3000)])

  it('goes to the next sentence in the same passage', () => {
    expect(sentenceSkipTarget(tl, { chunkIndex: 0, offsetMs: 200 }, 1, noTimings)).toEqual({ chunkIndex: 0, offsetMs: 1000 })
  })

  it('crosses into the next passage after the last sentence', () => {
    expect(sentenceSkipTarget(tl, { chunkIndex: 0, offsetMs: 2500 }, 1, noTimings)).toEqual({ chunkIndex: 1, offsetMs: 0 })
  })

  it('goes back one sentence near a sentence start, and restarts it when well into it', () => {
    // 200ms into sentence 2: inside the window, so back to sentence 1.
    expect(sentenceSkipTarget(tl, { chunkIndex: 0, offsetMs: 1200 }, -1, noTimings)).toEqual({ chunkIndex: 0, offsetMs: 0 })
    // A 9s passage: sentence 2 starts at 3000, and 5000 is past the window.
    const long = timeline([{ ...slot(0, 0), durationMs: 9000 }])
    expect(3000 + RESTART_WINDOW_MS).toBeLessThan(5000)
    expect(sentenceSkipTarget(long, { chunkIndex: 0, offsetMs: 5000 }, -1, noTimings)).toEqual({ chunkIndex: 0, offsetMs: 3000 })
  })

  it('goes back into the previous passage’s last sentence from the first one', () => {
    expect(sentenceSkipTarget(tl, { chunkIndex: 1, offsetMs: 100 }, -1, noTimings)).toEqual({ chunkIndex: 0, offsetMs: 2000 })
  })

  // A partly made book must not skip into silence.
  it('does nothing past the edge of the made audio', () => {
    const partial = timeline([slot(0, 0), slot(1, 3000, false)])
    expect(sentenceSkipTarget(partial, { chunkIndex: 0, offsetMs: 2500 }, 1, noTimings)).toBeNull()
  })

  // Playback steps over a failed passage to the next one with audio; the
  // skip has to as well, not stop dead and call it "not made yet".
  it('steps over a passage with no audio to the next one that has it', () => {
    const gap = timeline([slot(0, 0), slot(1, 3000, false), slot(2, 6000)])
    expect(sentenceSkipTarget(gap, { chunkIndex: 0, offsetMs: 2500 }, 1, noTimings)).toEqual({ chunkIndex: 2, offsetMs: 0 })
    expect(sentenceSkipTarget(gap, { chunkIndex: 2, offsetMs: 100 }, -1, noTimings)).toEqual({ chunkIndex: 0, offsetMs: 2000 })
  })
})
