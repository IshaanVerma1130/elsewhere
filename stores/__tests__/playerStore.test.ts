import { describe, it, expect, beforeEach } from 'vitest'
import { usePlayerStore, PLAYBACK_SPEEDS } from '../playerStore'

const reset = () =>
  usePlayerStore.setState({ chunkIndex: 0, offsetMs: 0, isPlaying: false, speed: 1 })

beforeEach(reset)

describe('playerStore', () => {
  it('offers six preset speeds', () => {
    expect([...PLAYBACK_SPEEDS]).toEqual([0.75, 1, 1.25, 1.5, 1.75, 2])
  })

  it('starts paused at the beginning', () => {
    const s = usePlayerStore.getState()
    expect(s.isPlaying).toBe(false)
    expect(s.chunkIndex).toBe(0)
    expect(s.offsetMs).toBe(0)
  })

  it('sets a position as one atomic move', () => {
    usePlayerStore.getState().setPosition(4, 1200)
    expect(usePlayerStore.getState().chunkIndex).toBe(4)
    expect(usePlayerStore.getState().offsetMs).toBe(1200)
  })

  it('never emits a torn position pair (atomicity via subscribe)', () => {
    // Seed a known position
    usePlayerStore.getState().setPosition(3, 9000)

    // Collect all intermediate states via subscribe
    const emissions: Array<{ chunkIndex: number; offsetMs: number }> = []
    const unsubscribe = usePlayerStore.subscribe((state) => {
      emissions.push({ chunkIndex: state.chunkIndex, offsetMs: state.offsetMs })
    })

    // Call setPosition with new values
    usePlayerStore.getState().setPosition(7, 100)

    // Stop listening
    unsubscribe()

    // Assert no torn pairs: no emission where new chunk is paired with old offset or vice versa
    for (const emission of emissions) {
      // Invalid: chunkIndex already 7 while offsetMs still 9000
      expect(
        emission.chunkIndex === 7 && emission.offsetMs === 9000
      ).toBe(false)
      // Invalid: chunkIndex still 3 while offsetMs already 100
      expect(
        emission.chunkIndex === 3 && emission.offsetMs === 100
      ).toBe(false)
    }

    // Final state must be correct
    expect(usePlayerStore.getState().chunkIndex).toBe(7)
    expect(usePlayerStore.getState().offsetMs).toBe(100)
  })

  it('advances the offset without disturbing the chunk', () => {
    usePlayerStore.getState().setPosition(3, 0)
    usePlayerStore.getState().setOffset(900)
    expect(usePlayerStore.getState().chunkIndex).toBe(3)
    expect(usePlayerStore.getState().offsetMs).toBe(900)
  })

  it('toggles between playing and paused', () => {
    usePlayerStore.getState().toggle()
    expect(usePlayerStore.getState().isPlaying).toBe(true)
    usePlayerStore.getState().toggle()
    expect(usePlayerStore.getState().isPlaying).toBe(false)
  })

  it('play and pause are idempotent', () => {
    usePlayerStore.getState().play()
    usePlayerStore.getState().play()
    expect(usePlayerStore.getState().isPlaying).toBe(true)
    usePlayerStore.getState().pause()
    usePlayerStore.getState().pause()
    expect(usePlayerStore.getState().isPlaying).toBe(false)
  })

  it('changes speed', () => {
    usePlayerStore.getState().setSpeed(1.5)
    expect(usePlayerStore.getState().speed).toBe(1.5)
  })

  it('takes a custom speed, clamped to the range and snapped to the step', () => {
    usePlayerStore.getState().setSpeed(1.3500000001)
    expect(usePlayerStore.getState().speed).toBe(1.35)
    usePlayerStore.getState().setSpeed(9)
    expect(usePlayerStore.getState().speed).toBe(3)
    usePlayerStore.getState().setSpeed(0.1)
    expect(usePlayerStore.getState().speed).toBe(0.5)
  })

  it('rewinds to the start of the chunk when the voice changes', () => {
    // Renditions are keyed (chunkId, providerId, voiceId). A different voice
    // is a different recording with a different length, so keeping the old
    // offset would land somewhere arbitrary in the new audio.
    usePlayerStore.getState().setPosition(2, 5000)
    usePlayerStore.getState().setVoice('bm_george')
    expect(usePlayerStore.getState().voiceId).toBe('bm_george')
    expect(usePlayerStore.getState().chunkIndex).toBe(2)
    expect(usePlayerStore.getState().offsetMs).toBe(0)
  })
})
