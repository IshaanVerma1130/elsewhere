// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { GeneratedAudioEngine } from '../generated-audio-engine'
import { buildTimeline } from '../timeline'
import type { ManifestEntry } from '../manifest'

const entry = (i: number): ManifestEntry => ({
  chunkId: `c${i}`, chunkIndex: i, chapterId: 'ch', storageKey: `key-${i}`, renditionId: `r${i}`,
  durationMs: 2000, textLength: 100, sentenceOffsets: [], status: 'ready',
})

beforeEach(() => {
  vi.useFakeTimers()
  HTMLMediaElement.prototype.play = vi.fn(() => Promise.resolve())
  HTMLMediaElement.prototype.pause = vi.fn()
  HTMLMediaElement.prototype.load = vi.fn()
})
afterEach(() => vi.useRealTimers())

describe('a passage that never starts sounding', () => {
  // Regression: on iPhone, after a short passage the next one could sit
  // loading forever - no error, the highlight moved on, and Play only
  // re-asked the stuck element. The engine now reloads an element that
  // has not moved, and leaves one that is playing alone.
  it('is reloaded when it has not moved, and a playing one is not', () => {
    const engine = new GeneratedAudioEngine()
    const onStall = vi.fn()
    engine.open()
    engine.listen({ onProgress: () => {}, onEnded: () => {}, onError: () => {}, onStall })
    engine.load({ timeline: buildTimeline([entry(0), entry(1)]), resolve: (i) => `blob:chunk-${i}` })
    engine.seek({ chunkIndex: 0, offset: 0 })
    engine.play()
    const el = engine.currentRef.current!
    const load = vi.mocked(el.load)
    load.mockClear()

    // Playing: timeupdate keeps arriving, so nothing is reloaded.
    for (let t = 0; t < 10_000; t += 250) {
      el.dispatchEvent(new Event('timeupdate'))
      vi.advanceTimersByTime(250)
    }
    expect(load).not.toHaveBeenCalled()

    // Stuck: caught within two of the watchdog's 4s windows.
    vi.advanceTimersByTime(8_000)
    expect(onStall).toHaveBeenCalledWith(expect.objectContaining({ chunkIndex: 0, attempt: 1 }))
    expect(load).toHaveBeenCalledTimes(1)

    // Paused by the listener: the watchdog stands down.
    engine.pause()
    vi.advanceTimersByTime(60_000)
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('keeps the speed through its own reload', () => {
    // A real load() resets playbackRate to the default, and no player
    // effect follows the watchdog's reload to put the speed back.
    const engine = new GeneratedAudioEngine()
    engine.open()
    engine.load({ timeline: buildTimeline([entry(0)]), resolve: (i) => `blob:chunk-${i}` })
    engine.seek({ chunkIndex: 0, offset: 0 })
    const el = engine.currentRef.current!
    el.load = function (this: HTMLMediaElement) { this.playbackRate = this.defaultPlaybackRate }
    engine.setRate(1.5)
    engine.play()
    vi.advanceTimersByTime(8_000)
    expect(el.playbackRate).toBe(1.5)
  })
})
