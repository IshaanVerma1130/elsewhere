import { describe, it, expect } from 'vitest'
import { chapterTarget } from '../media-session'
import type { Timeline } from '../timeline'

// Three chapters starting at chunks 10, 20 and 30; every chunk 10-39 generated.
const starts = [
  { startIndex: 10, chapterId: 'a', title: 'One' },
  { startIndex: 20, chapterId: 'b', title: 'Two' },
  { startIndex: 30, chapterId: 'c', title: 'Three' },
]
const timeline = {
  slots: Array.from({ length: 30 }, (_, k) => ({
    chunkIndex: 10 + k,
    generated: true,
    startMs: k * 1000,
    durationMs: 1000,
  })),
  totalMs: 30_000,
} as unknown as Timeline

describe('chapterTarget', () => {
  it('restarts the chapter, or goes back one when already at its start', () => {
    // Players restart the track on "previous" unless you're at its very start.
    expect(chapterTarget(starts, timeline, 25, 5_000, -1)).toBe(20)
    expect(chapterTarget(starts, timeline, 20, 1_000, -1)).toBe(10)
    expect(chapterTarget(starts, timeline, 25, 0, 1)).toBe(30)
    expect(chapterTarget(starts, timeline, 35, 0, 1)).toBeNull()
  })
})
