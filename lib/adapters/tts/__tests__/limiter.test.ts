import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { AdaptiveLimiter, parseRetryAfterMs, sharedLimiter, resetSharedLimiters } from '../limiter'
import { QuotaExhaustedError } from '../types'

class Rejection extends Error {
  constructor(readonly status: number, readonly retryAfter: string | null = null) {
    super(`HTTP ${status}`)
  }
}

const isRateLimit = (err: unknown) => err instanceof Rejection && err.status === 429
const retryAfterOf = (err: unknown) =>
  err instanceof Rejection ? parseRetryAfterMs(err.retryAfter) : null

function makeLimiter(overrides = {}) {
  return new AdaptiveLimiter({
    initialIntervalMs: 100,
    minIntervalMs: 50,
    maxIntervalMs: 2000,
    maxAttempts: 3,
    isRateLimit,
    retryAfterOf,
    ...overrides,
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  resetSharedLimiters()
})
afterEach(() => vi.useRealTimers())

describe('parseRetryAfterMs', () => {
  it('reads delay-seconds', () => {
    expect(parseRetryAfterMs('30')).toBe(30000)
  })

  it('reads an HTTP date', () => {
    const now = Date.parse('2026-01-01T00:00:00Z')
    const later = new Date(now + 45000).toUTCString()
    expect(parseRetryAfterMs(later, now)).toBe(45000)
  })

  it('returns null for missing or unparseable values', () => {
    expect(parseRetryAfterMs(null)).toBeNull()
    expect(parseRetryAfterMs('soon')).toBeNull()
  })

  it('never returns a negative delay', () => {
    const now = Date.parse('2026-01-01T00:00:00Z')
    const past = new Date(now - 60000).toUTCString()
    expect(parseRetryAfterMs(past, now)).toBe(0)
  })
})

describe('AdaptiveLimiter', () => {
  it('passes a successful result straight through', async () => {
    const limiter = makeLimiter()
    const promise = limiter.run(async () => 'ok')
    await vi.runAllTimersAsync()
    await expect(promise).resolves.toBe('ok')
  })

  it('retries a rate-limited call and succeeds', async () => {
    const limiter = makeLimiter()
    let calls = 0
    const promise = limiter.run(async () => {
      calls += 1
      if (calls === 1) throw new Rejection(429)
      return 'ok'
    })
    await vi.runAllTimersAsync()
    await expect(promise).resolves.toBe('ok')
    expect(calls).toBe(2)
  })

  it('slows down after a rate limit', async () => {
    const limiter = makeLimiter()
    const before = limiter.intervalMs
    const promise = limiter.run(async () => {
      throw new Rejection(429)
    })
    const assertion = expect(promise).rejects.toThrow(QuotaExhaustedError)
    await vi.runAllTimersAsync()
    await assertion
    expect(limiter.intervalMs).toBeGreaterThan(before)
  })

  it('gives up as QuotaExhaustedError after maxAttempts', async () => {
    const limiter = makeLimiter({ maxAttempts: 2 })
    let calls = 0
    const promise = limiter.run(async () => {
      calls += 1
      throw new Rejection(429)
    })
    const assertion = expect(promise).rejects.toThrow(QuotaExhaustedError)
    await vi.runAllTimersAsync()
    await assertion
    expect(calls).toBe(2)
  })

  it('does not retry a non-rate-limit error', async () => {
    const limiter = makeLimiter()
    let calls = 0
    const promise = limiter.run(async () => {
      calls += 1
      throw new Rejection(400)
    })
    const assertion = expect(promise).rejects.toThrow(/HTTP 400/)
    await vi.runAllTimersAsync()
    await assertion
    expect(calls).toBe(1)
  })

  it('speeds up again after sustained success', async () => {
    const limiter = makeLimiter()
    const slowed = limiter.run(async () => {
      throw new Rejection(429)
    })
    const slowedAssertion = expect(slowed).rejects.toThrow(QuotaExhaustedError)
    await vi.runAllTimersAsync()
    await slowedAssertion
    const penalised = limiter.intervalMs

    for (let i = 0; i < 10; i += 1) {
      const ok = limiter.run(async () => 'ok')
      await vi.runAllTimersAsync()
      await ok
    }
    expect(limiter.intervalMs).toBeLessThan(penalised)
  })

  it('never drops below the floor or rises above the ceiling', async () => {
    const limiter = makeLimiter({ minIntervalMs: 80, maxIntervalMs: 200 })
    for (let i = 0; i < 20; i += 1) {
      const ok = limiter.run(async () => 'ok')
      await vi.runAllTimersAsync()
      await ok
    }
    expect(limiter.intervalMs).toBeGreaterThanOrEqual(80)

    for (let i = 0; i < 5; i += 1) {
      const bad = limiter.run(async () => {
        throw new Rejection(429)
      })
      const assertion = expect(bad).rejects.toThrow(QuotaExhaustedError)
      await vi.runAllTimersAsync()
      await assertion
    }
    expect(limiter.intervalMs).toBeLessThanOrEqual(200)
  })

  it('reset returns it to the initial interval', async () => {
    const limiter = makeLimiter()
    const bad = limiter.run(async () => {
      throw new Rejection(429)
    })
    const assertion = expect(bad).rejects.toThrow(QuotaExhaustedError)
    await vi.runAllTimersAsync()
    await assertion
    limiter.reset()
    expect(limiter.intervalMs).toBe(100)
  })

  it('spaces concurrent call starts by at least intervalMs', async () => {
    const limiter = makeLimiter()
    const interval = limiter.intervalMs
    const starts: number[] = []

    // Fire several calls back-to-back without awaiting between them, the
    // way independent HTTP requests sharing one limiter would.
    const calls = [1, 2, 3].map(() =>
      limiter.run(async () => {
        starts.push(Date.now())
        return 'ok'
      }),
    )
    await vi.runAllTimersAsync()
    await Promise.all(calls)

    expect(starts).toHaveLength(3)
    for (let i = 1; i < starts.length; i += 1) {
      expect(starts[i] - starts[i - 1]).toBeGreaterThanOrEqual(interval)
    }
  })

  // Pins finding 3 of the whole-phase review: these sleeps happen inside a
  // serverless request handler, and sustained 429s carrying Gemini's usual
  // ~37s retryDelay could push the cumulative in-request sleep past the
  // platform's function limit. The platform then kills the request and the
  // browser gets a 504, which the runner reads as an ordinary chunk error
  // instead of a quota park — so the loop keeps burning quota. Verified both
  // tests fail (calls === 4, and 134s of in-request sleep) when the
  // budget check in waitWithinBudget is removed.
  it('gives up as QuotaExhaustedError rather than sleeping past its total wait budget', async () => {
    const randomSpy = vi.spyOn(Math, 'random').mockReturnValue(0)
    // Two 37s waits already exceed the 45s budget, so the second retry must
    // not be slept at all.
    const limiter = makeLimiter({
      maxAttempts: 4,
      maxIntervalMs: 60000,
      maxTotalWaitMs: 45000,
    })
    let calls = 0
    const start = Date.now()

    try {
      const promise = limiter.run(async () => {
        calls += 1
        throw new Rejection(429, '37')
      })
      const assertion = expect(promise).rejects.toThrow(QuotaExhaustedError)
      await vi.runAllTimersAsync()
      await assertion

      expect(calls).toBe(2)
      expect(Date.now() - start).toBeLessThanOrEqual(45000)
    } finally {
      randomSpy.mockRestore()
    }
  })

  it('applies a default budget comfortably under a typical 60s function limit', async () => {
    const randomSpy = vi.spyOn(Math, 'random').mockReturnValue(0)
    // Same shape, but with no maxTotalWaitMs supplied: the built-in default
    // must still bound the sleeping.
    const limiter = makeLimiter({ maxAttempts: 4, maxIntervalMs: 60000 })
    let calls = 0
    const start = Date.now()

    try {
      const promise = limiter.run(async () => {
        calls += 1
        throw new Rejection(429, '37')
      })
      const assertion = expect(promise).rejects.toThrow(QuotaExhaustedError)
      await vi.runAllTimersAsync()
      await assertion

      expect(Date.now() - start).toBeLessThan(60000)
      expect(calls).toBeLessThan(4)
    } finally {
      randomSpy.mockRestore()
    }
  })

  it('honours an explicit Retry-After as a floor on the retry wait, not just a jitter ceiling', async () => {
    const limiter = makeLimiter({ maxAttempts: 2 })
    const randomSpy = vi.spyOn(Math, 'random').mockReturnValue(0)
    let calls = 0
    const retryAfterMs = 800

    try {
      const promise = limiter.run(async () => {
        calls += 1
        // 0.8s Retry-After, comfortably inside maxIntervalMs so it is not
        // clamped away, and above the plain slowdown (100ms * 2 = 200ms) so
        // it is the binding constraint on the wait.
        if (calls === 1) throw new Rejection(429, '0.8')
        return 'ok'
      })

      // Even with jitter rolling its minimum (0), the wait must not resolve
      // before the server's mandated delay has elapsed.
      await vi.advanceTimersByTimeAsync(retryAfterMs - 1)
      expect(calls).toBe(1)

      await vi.advanceTimersByTimeAsync(1)
      await expect(promise).resolves.toBe('ok')
      expect(calls).toBe(2)
    } finally {
      randomSpy.mockRestore()
    }
  })
})

describe('sharedLimiter', () => {
  const opts = {
    initialIntervalMs: 100,
    minIntervalMs: 50,
    maxIntervalMs: 2000,
    maxAttempts: 3,
    isRateLimit,
    retryAfterOf,
  }

  it('returns the same instance for the same key', () => {
    const a = sharedLimiter('gemini:key-1', opts)
    const b = sharedLimiter('gemini:key-1', opts)
    expect(a).toBe(b)
  })

  it('returns different instances for different keys', () => {
    const a = sharedLimiter('gemini:key-1', opts)
    const b = sharedLimiter('gemini:key-2', opts)
    expect(a).not.toBe(b)
  })

  it('retains a previously learned interval across retrievals by key', async () => {
    const first = sharedLimiter('gemini:key-3', opts)
    const bad = first.run(async () => {
      throw new Rejection(429)
    })
    const assertion = expect(bad).rejects.toThrow(QuotaExhaustedError)
    await vi.runAllTimersAsync()
    await assertion
    const slowedInterval = first.intervalMs
    expect(slowedInterval).toBeGreaterThan(opts.initialIntervalMs)

    const again = sharedLimiter('gemini:key-3', opts)
    expect(again.intervalMs).toBe(slowedInterval)
  })

  it('resetSharedLimiters causes the next call to hand back a fresh instance', () => {
    const before = sharedLimiter('gemini:key-4', opts)
    resetSharedLimiters()
    const after = sharedLimiter('gemini:key-4', opts)
    expect(after).not.toBe(before)
    expect(after.intervalMs).toBe(opts.initialIntervalMs)
  })
})

describe('the limiter wedging itself permanently', () => {
  // Scaled 100:1 so the test runs in milliseconds; the shape is Gemini's
  // real configuration, where maxIntervalMs 60s sat above a 45s wait budget.
  // Three consecutive 429s pushed the interval past the budget, and from
  // then on the FIRST wait of every run() was refused before `fn` was ever
  // called. Nothing lowers the interval except five consecutive successes,
  // which can no longer happen - and the limiter is module state, so it
  // stayed wedged until the process restarted.
  const wedgeOpts = {
    initialIntervalMs: 10,
    minIntervalMs: 10,
    maxIntervalMs: 600,
    maxAttempts: 1,
    maxTotalWaitMs: 450,
  }

  /** Fake timers are global in this file, so every run has to be driven. */
  async function settle<T>(p: Promise<T>): Promise<T | undefined> {
    const caught = p.catch(() => undefined)
    await vi.runAllTimersAsync()
    return caught
  }

  it('still calls the provider after repeated rate limiting', async () => {
    const limiter = makeLimiter(wedgeOpts)
    for (let i = 0; i < 3; i += 1) {
      await settle(limiter.run(async () => { throw new Rejection(429, '0.37') }))
    }

    let invoked = 0
    for (let i = 0; i < 5; i += 1) {
      await settle(limiter.run(async () => { invoked += 1; return 'ok' }))
    }
    // Before the clamp this was exactly 0: every call threw without ever
    // reaching the provider.
    expect(invoked).toBeGreaterThan(0)
  })

  it('never lets the interval exceed what one call can afford to wait', async () => {
    const limiter = makeLimiter(wedgeOpts)
    for (let i = 0; i < 6; i += 1) {
      await settle(limiter.run(async () => { throw new Rejection(429, '0.37') }))
    }
    expect(limiter.intervalMs).toBeLessThanOrEqual(wedgeOpts.maxTotalWaitMs)
  })

  it('does not consume a slot for a call it refused to make', async () => {
    // A refused run() made no request, so it must not push the next real call
    // further out. Ten of them used to stack ten intervals onto the queue.
    //
    // The distinguishing move is advancing the clock past ONE interval and
    // then trying again: with the slot released, the queue has drained and
    // the call lands; with ten refusals' worth of debt on it, it is still
    // ~3.8s in the future and cannot.
    const tight = { ...wedgeOpts, initialIntervalMs: 400, minIntervalMs: 400, maxTotalWaitMs: 5 }
    const limiter = makeLimiter(tight)

    let invoked = 0
    await settle(limiter.run(async () => { invoked += 1; return 'first' }))
    expect(invoked).toBe(1)

    for (let i = 0; i < 10; i += 1) {
      await settle(limiter.run(async () => { invoked += 1; return 'refused' }))
    }
    expect(invoked).toBe(1)

    await vi.advanceTimersByTimeAsync(600)

    let landed = false
    await settle(limiter.run(async () => { landed = true; return 'after' }))
    expect(landed).toBe(true)
  })
})
