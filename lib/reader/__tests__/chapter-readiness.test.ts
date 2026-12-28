import { describe, it, expect } from 'vitest'
import { chapterAudio, voicedSummary } from '../chapter-readiness'
import type { Timeline } from '@/lib/player/timeline'

// [chunkIndex, chapterId, generated, durationMs]
function tl(slots: Array<[number, string, boolean, number]>): Timeline {
  return {
    slots: slots.map(([chunkIndex, chapterId, generated, durationMs]) => ({
      chunkIndex, chapterId, generated, durationMs, failed: false,
    })),
    totalMs: 0,
  } as unknown as Timeline
}

const starts = [
  { chapterId: 'c1', title: 'Letter 1' },
  { chapterId: 'c2', title: 'Letter 2' },
  { chapterId: 'c3', title: 'Letter 3' },
]

describe('which chapters can be heard', () => {
  it('calls a chapter with one failed passage partial, not ready', () => {
    const map = chapterAudio(tl([[0, 'c1', true, 1000], [1, 'c1', false, 1000], [2, 'c2', true, 1000]]), ['c1', 'c2', 'front'])
    expect(map.get('c1')).toBe('partial')
    expect(map.get('c2')).toBe('ready')
    // A chapter with no narrated passages - front matter - is absent.
    expect(map.has('front')).toBe(false)
  })

  it('adds up only audio that exists, never the estimates', () => {
    // The 5_000 is buildTimeline's estimate for a passage with no audio.
    // Printed as "ready to play" it would be a lie.
    const summary = voicedSummary(
      starts,
      tl([[0, 'c1', true, 60_000], [1, 'c2', true, 60_000], [2, 'c3', false, 5_000]]),
    )
    expect(summary).toEqual({ label: 'Letter 1 to Letter 2', readyMs: 120_000 })
  })
})
