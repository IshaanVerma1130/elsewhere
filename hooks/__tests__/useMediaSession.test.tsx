import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import { useMediaSession, type MediaSessionInput } from '../useMediaSession'

const handlers = new Map<string, ((d?: unknown) => void) | null>()
const session = {
  metadata: null as unknown,
  playbackState: 'none',
  setActionHandler: (a: string, h: ((d?: unknown) => void) | null) => handlers.set(a, h),
  setPositionState: vi.fn(),
}

beforeEach(() => {
  handlers.clear()
  Object.defineProperty(navigator, 'mediaSession', { value: session, configurable: true })
  vi.stubGlobal('MediaMetadata', class { constructor(init: object) { Object.assign(this, init) } })
})
afterEach(() => {
  // @ts-expect-error test cleanup of a stubbed property
  delete navigator.mediaSession
  vi.unstubAllGlobals()
})

function input(over: Partial<MediaSessionInput> = {}): MediaSessionInput {
  return {
    media: { title: 'Two Fairy Tales', author: 'Hans Christian Andersen', artworkUrl: null },
    chapterTitle: 'The Real Princess',
    isPlaying: true,
    globalMs: 0,
    totalMs: 60_000,
    speed: 1,
    seekId: 0,
    actions: { play: vi.fn(), pause: vi.fn(), seekTo: vi.fn(), previousLine: vi.fn(), nextLine: vi.fn() },
    ...over,
  }
}

describe('useMediaSession', () => {
  it('leads with the chapter, its track buttons move a line, and it offers no ±10s', () => {
    const i = input()
    const { unmount } = renderHook(() => useMediaSession(i))
    expect(session.metadata).toMatchObject({ title: 'The Real Princess', album: 'Two Fairy Tales' })
    handlers.get('nexttrack')?.()
    expect(i.actions.nextLine).toHaveBeenCalledOnce()
    // Present at all, a seek handler makes iOS show ±10s in place of these.
    expect(handlers.get('seekforward')).toBeNull()
    unmount()
    // Left behind, a handler would drive a player that no longer exists.
    expect(handlers.get('nexttrack')).toBeNull()
  })

  it('restates the book position when the element loads the next passage', () => {
    // iOS reset the lock screen to 0:00 on every passage: it rebuilds Now
    // Playing from the element when its src changes, dropping the position
    // the page had set.
    const el = document.createElement('audio')
    let i = input({ element: { current: el }, globalMs: 42_000 })
    const { rerender } = renderHook(() => useMediaSession(i))
    session.setPositionState.mockClear()
    i = { ...i, globalMs: 43_000 }
    rerender()
    el.dispatchEvent(new Event('playing'))
    expect(session.setPositionState).toHaveBeenLastCalledWith({ duration: 60, position: 43, playbackRate: 1 })
  })
})
