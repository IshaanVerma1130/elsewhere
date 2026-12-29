import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { ChapterScrubber, formatMs } from '../ChapterScrubber'
import { buildTimeline } from '@/lib/player/timeline'
import type { ManifestEntry } from '@/lib/player/manifest'

const e = (i: number, ms: number | null, ch: string): ManifestEntry => ({
  chunkId: `c${i}`, chunkIndex: i, chapterId: ch, storageKey: ms === null ? null : `k${i}`, durationMs: ms,
  textLength: 100, sentenceOffsets: [], status: ms === null ? 'pending' : 'ready', renditionId: null,
})

describe('the chapter scrubber', () => {
  // Chapter A is passage 0 (0-1000ms). Chapter B is passages 1-3: made
  // from 1000 to 6000ms, then a passage with no audio yet.
  const timeline = buildTimeline([e(0, 1000, 'a'), e(1, 2000, 'b'), e(2, 3000, 'b'), e(3, null, 'b')])
  const starts = [{ startIndex: 0, chapterId: 'a', title: 'A' }, { startIndex: 1, chapterId: 'b', title: 'B' }]

  it('spans only the chapter being heard', () => {
    render(<ChapterScrubber timeline={timeline} starts={starts} globalMs={1500} onSeek={vi.fn()} />)
    const slider = screen.getByRole('slider', { name: 'Seek' })
    expect(slider).toHaveAttribute('min', '0')
    expect(slider).toHaveValue('500')
  })

  it('will not seek past the audio made so far', () => {
    const onSeek = vi.fn()
    render(<ChapterScrubber timeline={timeline} starts={starts} globalMs={1500} onSeek={onSeek} />)
    const slider = screen.getByRole('slider', { name: 'Seek' })
    fireEvent.change(slider, { target: { value: String(Number(slider.getAttribute('max'))) } })
    expect(onSeek).toHaveBeenLastCalledWith(6000)
  })
})

describe('formatMs', () => {
  it('formats zero', () => {
    expect(formatMs(0)).toBe('0:00')
  })

  it('formats seconds below one minute', () => {
    expect(formatMs(5_000)).toBe('0:05')
  })

  it('formats minutes without hours (unpadded minutes)', () => {
    expect(formatMs(65_000)).toBe('1:05')
  })

  it('formats two-digit minutes without hours', () => {
    expect(formatMs(600_000)).toBe('10:00')
  })

  it('formats exactly one hour', () => {
    expect(formatMs(3_600_000)).toBe('1:00:00')
  })

  it('formats hours with padded minutes', () => {
    expect(formatMs(3_665_000)).toBe('1:01:05')
  })

  it('formats realistic full-book length', () => {
    expect(formatMs(11_525_000)).toBe('3:12:05')
  })
})
