import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { chapterRemainingMs, buildTimeline } from '@/lib/player/timeline'
import { useTransportKeys } from '../useTransportKeys'
import { useSleepTimer } from '../useSleepTimer'
import { usePlayerStore } from '@/stores/playerStore'
import type { ManifestEntry } from '@/lib/player/manifest'

const entry = (i: number, ms: number): ManifestEntry => ({
  chunkId: `c${i}`, chunkIndex: i, chapterId: 'ch', storageKey: `k${i}`, renditionId: `r${i}`,
  durationMs: ms, textLength: 10, sentenceOffsets: [], status: 'ready',
})

describe('time left in the chapter', () => {
  it('counts to the next chapter, less what has been heard', () => {
    // Exact rather than estimated: every generated slot's duration was
    // measured from its own encoded frames. The book's total is a
    // different question and is still the bar's extent.
    const timeline = buildTimeline([entry(0, 1000), entry(1, 2000), entry(2, 4000), entry(3, 8000)])
    const starts = [{ startIndex: 0 }, { startIndex: 2 }]

    // Half a second into chunk 0: 500 left of it, plus all of chunk 1.
    expect(chapterRemainingMs(timeline, starts, 0, 500)).toBe(2500)
    // Chapter two runs 2..3 and stops there, not to the end of the book.
    expect(chapterRemainingMs(timeline, starts, 2, 0)).toBe(12000)
    // A position the timeline does not contain has no answer - which is
    // not the same as none left, and must not read as "0 min left".
    expect(chapterRemainingMs(timeline, starts, 99, 0)).toBeNull()
  })
})

describe('keyboard shortcuts', () => {
  const actions = () => ({
    toggle: vi.fn(), back: vi.fn(), forward: vi.fn(), previous: vi.fn(), next: vi.fn(),
  })

  it('leaves the key alone when it belongs to something else', () => {
    // Space is the whole problem: a reading page scrolls with it, a
    // focused button is activated by it, and a text field needs it. Play
    // /pause only wins when none of those is true.
    const a = actions()
    renderHook(() => useTransportKeys(a))

    const input = document.createElement('input')
    document.body.append(input)
    input.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }))
    expect(a.toggle).not.toHaveBeenCalled()

    const button = document.createElement('button')
    document.body.append(button)
    button.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }))
    expect(a.toggle).not.toHaveBeenCalled()

    window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ' }))
    expect(a.toggle).toHaveBeenCalledTimes(1)

    // And a browser shortcut stays the browser's.
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', metaKey: true }))
    expect(a.back).not.toHaveBeenCalled()

    input.remove()
    button.remove()
  })

  it('leaves Space to the page where the transport is only a bar, not the thing being read', () => {
    // The bar is on every screen now. On the shelf and in Settings, Space and
    // the arrows are how the page scrolls; taking them there pauses a book
    // the reader cannot see (Settings hides the bar) when they meant to scroll.
    const a = actions()
    renderHook(() => useTransportKeys(a, false))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ' }))
    expect(a.toggle).not.toHaveBeenCalled()
  })
})

describe('the sleep timer', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    usePlayerStore.setState({ isPlaying: true, chunkIndex: 0 })
  })
  afterEach(() => vi.useRealTimers())

  it('counts wall-clock time, not audio time', () => {
    // Someone falling asleep is doing it in wall-clock time. Pausing to
    // answer the door should not buy them another ten minutes of book.
    const { result } = renderHook(() => useSleepTimer(null))
    act(() => result.current.set({ kind: 'minutes', minutes: 15 }))

    act(() => {
      usePlayerStore.getState().pause()
      usePlayerStore.getState().play()
      vi.advanceTimersByTime(15 * 60_000 + 1000)
    })
    expect(usePlayerStore.getState().isPlaying).toBe(false)
  })

  it('stops after the last chunk of the chapter, not on it', () => {
    // Stopping ON it would cut off the chapter's final passage, which is
    // the one thing "end of chapter" promises.
    const { result } = renderHook(() => useSleepTimer(3))
    act(() => result.current.set({ kind: 'chapter' }))

    act(() => usePlayerStore.setState({ chunkIndex: 3 }))
    expect(usePlayerStore.getState().isPlaying).toBe(true)

    act(() => usePlayerStore.setState({ chunkIndex: 4 }))
    expect(usePlayerStore.getState().isPlaying).toBe(false)
  })
})
