// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { GeneratedAudioEngine } from '../generated-audio-engine'
import { buildTimeline } from '../timeline'
import type { ManifestEntry } from '../manifest'
import { usePlayerStore } from '@/stores/playerStore'

const entry = (i: number): ManifestEntry => ({
  chunkId: `c${i}`, chunkIndex: i, chapterId: 'ch', storageKey: `key-${i}`, renditionId: `r${i}`,
  durationMs: 2000, textLength: 100, sentenceOffsets: [], status: 'ready',
})

beforeEach(() => {
  HTMLMediaElement.prototype.play = vi.fn(() => Promise.resolve())
  HTMLMediaElement.prototype.pause = vi.fn()
  HTMLMediaElement.prototype.load = vi.fn()
  usePlayerStore.setState({ isPlaying: false, muted: false })
})

describe('muted narration', () => {
  // The hero narrates muted so the browser allows it to start, and asks
  // for the muting before the player has opened its element. A muting
  // kept only on the element would be lost, and the hero would talk.
  it('a muting asked for before the element exists is applied when it opens', () => {
    const engine = new GeneratedAudioEngine()
    engine.setMuted(true)
    engine.open()
    engine.load({ timeline: buildTimeline([entry(0), entry(1)]), resolve: (i) => `blob:chunk-${i}` })
    engine.seek({ chunkIndex: 0, offset: 0 })
    engine.play()
    expect(engine.currentRef.current!.muted).toBe(true)
  })

  // The store cannot see the element. A rejected play() reaches it only as
  // the player's pause(); playMuted must read that as "did not start" and
  // not hang or throw.
  it('playMuted resolves false when the start is refused, true when it lands', async () => {
    const refused = usePlayerStore.getState().playMuted()
    expect(usePlayerStore.getState().muted).toBe(true)
    usePlayerStore.getState().pause()
    await expect(refused).resolves.toBe(false)
    expect(usePlayerStore.getState().isPlaying).toBe(false)

    const started = usePlayerStore.getState().playMuted()
    usePlayerStore.getState().reportStarted()
    await expect(started).resolves.toBe(true)
    expect(usePlayerStore.getState().isPlaying).toBe(true)
  })

  // Nothing settles a start that never begins: an AbortError is swallowed
  // by the engine, a 'waiting' engine has no src, and with no player mounted
  // nobody reports at all. The promise hung and its subscription leaked.
  it('a muted start that never begins gives up and stops', async () => {
    vi.useFakeTimers()
    try {
      const start = usePlayerStore.getState().playMuted()
      // Still waiting just short of the limit: a slow first load is not a refusal.
      await vi.advanceTimersByTimeAsync(9_999)
      expect(usePlayerStore.getState().isPlaying).toBe(true)
      await vi.advanceTimersByTimeAsync(1)
      await expect(start).resolves.toBe(false)
      expect(usePlayerStore.getState().isPlaying).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })
})
