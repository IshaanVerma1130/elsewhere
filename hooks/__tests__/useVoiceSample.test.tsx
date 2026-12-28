import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useVoiceSample } from '../useVoiceSample'
import { usePlayerStore } from '@/stores/playerStore'

beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  usePlayerStore.setState({ isPlaying: true })
})

describe('useVoiceSample', () => {
  it('pauses the book to play a clip, and stops the clip when the book resumes', () => {
    const { result } = renderHook(() => useVoiceSample())
    act(() => result.current.toggle('af_heart', '/voices/kokoro/af_heart.mp3'))
    expect(result.current.activeId).toBe('af_heart')
    expect(usePlayerStore.getState().isPlaying).toBe(false)
    act(() => usePlayerStore.setState({ isPlaying: true }))
    // Two narrators at once is the failure this exists to prevent.
    expect(result.current.activeId).toBeNull()
  })

  // Regression: each Preview button in the Studio held its own clip, so
  // starting a second voice's sample played it over the first.
  it('stops one Preview button\'s clip when another starts', () => {
    const a = renderHook(() => useVoiceSample())
    const b = renderHook(() => useVoiceSample())
    act(() => a.result.current.toggle('ryan', '/voices/kokoro/ryan.mp3'))
    act(() => b.result.current.toggle('hfc', '/voices/kokoro/hfc.mp3'))
    expect(a.result.current.activeId).toBeNull()
    expect(b.result.current.activeId).toBe('hfc')
  })
})
