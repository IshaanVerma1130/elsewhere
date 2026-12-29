import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useWakeLock } from '../useWakeLock'

/** A stand-in for navigator.wakeLock that records what was asked of it. */
function fakeWakeLock(behaviour: 'works' | 'rejects' = 'works') {
  const released: object[] = []
  const requests: string[] = []
  const sentinels: { release: () => Promise<void>; released: boolean }[] = []
  return {
    requests,
    released,
    sentinels,
    api: {
      request: async (type: string) => {
        requests.push(type)
        if (behaviour === 'rejects') throw new Error('denied by power policy')
        const sentinel = {
          released: false,
          release: async () => {
            sentinel.released = true
            released.push(sentinel)
          },
        }
        sentinels.push(sentinel)
        return sentinel
      },
    },
  }
}

function setVisibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true })
  document.dispatchEvent(new Event('visibilitychange'))
}

beforeEach(() => {
  setVisibility('visible')
})
afterEach(() => {
  vi.unstubAllGlobals()
  setVisibility('visible')
})

describe('holding the screen awake through a long run', () => {
  // A full book is roughly four hours of inference. If the machine sleeps
  // partway through, the run dies with it.
  it('takes a screen lock when a run starts', async () => {
    const wl = fakeWakeLock()
    vi.stubGlobal('navigator', { ...navigator, wakeLock: wl.api })
    const { rerender } = renderHook(({ active }) => useWakeLock(active), {
      initialProps: { active: false },
    })
    expect(wl.requests).toHaveLength(0)

    await act(async () => {
      rerender({ active: true })
    })
    expect(wl.requests).toEqual(['screen'])
  })

  it('releases it the moment the run stops', async () => {
    const wl = fakeWakeLock()
    vi.stubGlobal('navigator', { ...navigator, wakeLock: wl.api })
    const { rerender } = renderHook(({ active }) => useWakeLock(active), {
      initialProps: { active: true },
    })
    await act(async () => {})
    await act(async () => {
      rerender({ active: false })
    })
    expect(wl.sentinels[0].released).toBe(true)
  })

  it('re-acquires after the tab is hidden and shown again', async () => {
    // The browser drops a wake lock whenever the document hides. Without
    // this the lock is gone the first time you switch tabs - which is
    // exactly when you leave a long run to get on with something else.
    const wl = fakeWakeLock()
    vi.stubGlobal('navigator', { ...navigator, wakeLock: wl.api })
    renderHook(() => useWakeLock(true))
    await act(async () => {})
    expect(wl.requests).toHaveLength(1)

    await act(async () => {
      setVisibility('hidden')
    })
    await act(async () => {
      setVisibility('visible')
    })
    expect(wl.requests.length).toBeGreaterThan(1)
  })

  it('does not re-acquire when no run is going', async () => {
    const wl = fakeWakeLock()
    vi.stubGlobal('navigator', { ...navigator, wakeLock: wl.api })
    renderHook(() => useWakeLock(false))
    await act(async () => {
      setVisibility('hidden')
      setVisibility('visible')
    })
    expect(wl.requests).toHaveLength(0)
  })

  it('carries on when the browser refuses the lock', async () => {
    // Battery saver refuses it. That is a worse run, not a broken one.
    const wl = fakeWakeLock('rejects')
    vi.stubGlobal('navigator', { ...navigator, wakeLock: wl.api })
    expect(() => renderHook(() => useWakeLock(true))).not.toThrow()
    await act(async () => {})
    expect(wl.requests).toEqual(['screen'])
  })

  it('carries on when the API does not exist at all', async () => {
    // Firefox and older Safari have no wakeLock. The run must still work.
    vi.stubGlobal('navigator', { userAgent: 'test' })
    expect(() => renderHook(() => useWakeLock(true))).not.toThrow()
    await act(async () => {})
  })

  it('releases on unmount rather than leaving the screen lit', async () => {
    const wl = fakeWakeLock()
    vi.stubGlobal('navigator', { ...navigator, wakeLock: wl.api })
    const { unmount } = renderHook(() => useWakeLock(true))
    await act(async () => {})
    await act(async () => {
      unmount()
    })
    expect(wl.sentinels[0].released).toBe(true)
  })
})
