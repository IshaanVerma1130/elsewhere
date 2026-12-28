import { describe, expect, it, vi } from 'vitest'
import { createRefreshThrottle, REFRESH_THROTTLE_MS } from '@/lib/player/manifest-client'

describe('createRefreshThrottle', () => {
  // Regression: the first progress event waited the whole window, so a
  // listener who pressed play as the first passage finished heard it with the
  // manifest saying it had no word timings, and no word was underlined for
  // ~10s. The first event of a burst must run at once; the rest coalesce.
  it('runs the first event at once and coalesces the rest to the window end', () => {
    vi.useFakeTimers()
    try {
      const run = vi.fn()
      const t = createRefreshThrottle(run)
      t.request()
      expect(run).toHaveBeenCalledTimes(1)
      vi.advanceTimersByTime(2_000)
      t.request()
      t.request()
      expect(run).toHaveBeenCalledTimes(1)
      vi.advanceTimersByTime(REFRESH_THROTTLE_MS)
      expect(run).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })
})
