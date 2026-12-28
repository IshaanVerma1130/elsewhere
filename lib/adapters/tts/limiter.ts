import { QuotaExhaustedError } from './types'

export type LimiterOptions = {
  initialIntervalMs: number
  minIntervalMs: number
  maxIntervalMs: number
  maxAttempts: number
  isRateLimit: (err: unknown) => boolean
  retryAfterOf: (err: unknown) => number | null
  /**
   * Total time a single `run()` may spend asleep before it gives up. See
   * DEFAULT_MAX_TOTAL_WAIT_MS.
   */
  maxTotalWaitMs?: number
}

/**
 * These sleeps happen inside a serverless request handler. Sustained 429s
 * carrying a long RetryInfo (Gemini routinely asks for ~37s) could push the
 * cumulative in-request sleep past the platform's function limit, at which
 * point the platform kills the request and the browser sees a 504 — NOT a
 * 429. The runner only parks the book on a 429, so a 504 read as an ordinary
 * chunk error and the loop kept going, burning quota against a book that
 * should have parked. Giving up just under a typical 60s limit turns that
 * into a 429 the client can actually act on.
 */
const DEFAULT_MAX_TOTAL_WAIT_MS = 45000

const SPEEDUP_AFTER_SUCCESSES = 5
const SLOWDOWN_FACTOR = 2
const SPEEDUP_FACTOR = 0.8

export function parseRetryAfterMs(
  header: string | null,
  now: number = Date.now(),
): number | null {
  if (!header) return null
  const seconds = Number(header)
  if (Number.isFinite(seconds)) return Math.max(0, Math.round(seconds * 1000))
  const at = Date.parse(header)
  if (Number.isNaN(at)) return null
  return Math.max(0, at - now)
}

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms))

export class AdaptiveLimiter {
  private current: number
  private successes = 0
  private nextAllowedAt = 0
  /**
   * The spacing ceiling, clamped to what a single run() can actually afford
   * to wait.
   *
   * Without the clamp the limiter wedges itself permanently. Gemini's
   * maxIntervalMs was 60s against a 45s wait budget, so three consecutive
   * 429s (it routinely asks for ~37s) pushed `current` to 60s - and from
   * then on the FIRST wait of every run() exceeded the budget and threw
   * before `fn` was ever called. The only thing that lowers `current` is
   * five consecutive successes, which can no longer happen, and because
   * this is module state keyed by (model, apiKeyHash) it survived every
   * later request for the lifetime of the process.
   */
  private readonly ceilingMs: number

  constructor(private readonly options: LimiterOptions) {
    this.current = options.initialIntervalMs
    const budget = options.maxTotalWaitMs ?? DEFAULT_MAX_TOTAL_WAIT_MS
    this.ceilingMs = Math.min(options.maxIntervalMs, budget)
  }

  get intervalMs(): number {
    return this.current
  }

  reset(): void {
    this.current = this.options.initialIntervalMs
    this.successes = 0
    this.nextAllowedAt = 0
  }

  private slowDown(retryAfterMs: number | null): void {
    const widened = this.current * SLOWDOWN_FACTOR
    const target = retryAfterMs !== null ? Math.max(widened, retryAfterMs) : widened
    this.current = Math.min(this.ceilingMs, target)
    this.successes = 0
  }

  private speedUp(): void {
    this.successes += 1
    if (this.successes < SPEEDUP_AFTER_SUCCESSES) return
    this.successes = 0
    this.current = Math.max(this.options.minIntervalMs, this.current * SPEEDUP_FACTOR)
  }

  /**
   * Claims this call's start slot and returns how long the caller must wait
   * for it. Reserving synchronously, before anything is awaited, is what
   * keeps concurrent callers sharing one limiter (see `sharedLimiter`) from
   * all reading the same `nextAllowedAt`, sleeping the same duration, and
   * firing together. Gemini's quota is requests-per-minute, not concurrent
   * connections, so only the START of each call needs spacing — calls may
   * still overlap in flight.
   */
  private reserveSlot(): { waitMs: number; release: () => void } {
    const now = Date.now()
    const previous = this.nextAllowedAt
    const startAt = Math.max(now, previous)
    this.nextAllowedAt = startAt + this.current
    // Released when the caller turns out not to be able to afford the wait.
    // Without this, a run() that gives up still consumed its slot and pushed
    // nextAllowedAt another interval into the future, so ten refused calls
    // that made no request at all put the next real one ten minutes out.
    return { waitMs: startAt - now, release: () => { this.nextAllowedAt = previous } }
  }

  async run<T>(fn: () => Promise<T>): Promise<T> {
    let lastRetryAfter: number | null = null
    const budget = this.options.maxTotalWaitMs ?? DEFAULT_MAX_TOTAL_WAIT_MS
    let totalWaited = 0

    /**
     * Sleeps only if the budget can still cover it. Refusing to sleep past
     * the budget is the whole point: a QuotaExhaustedError thrown here
     * reaches the client as a 429 that parks the book, whereas sleeping on
     * would hand it a platform 504 it cannot interpret.
     */
    const waitWithinBudget = async (ms: number): Promise<void> => {
      if (ms <= 0) return
      if (totalWaited + ms > budget) {
        throw new QuotaExhaustedError(
          'TTS quota exhausted: the required retry wait exceeds what one request can absorb',
          lastRetryAfter,
        )
      }
      totalWaited += ms
      await sleep(ms)
    }

    for (let attempt = 1; attempt <= this.options.maxAttempts; attempt += 1) {
      const slot = this.reserveSlot()
      try {
        await waitWithinBudget(slot.waitMs)
      } catch (err) {
        slot.release()
        throw err
      }
      try {
        const result = await fn()
        this.speedUp()
        return result
      } catch (err) {
        if (!this.options.isRateLimit(err)) throw err

        lastRetryAfter = this.options.retryAfterOf(err)
        this.slowDown(lastRetryAfter)

        if (attempt < this.options.maxAttempts) {
          // An explicit Retry-After is a floor, not a jitter ceiling: the
          // server said how long to wait, so honour that exactly and only
          // add jitter above it (to de-lockstep concurrent callers) when
          // there is headroom below `this.current`.
          const floor = lastRetryAfter ?? 0
          const jitterRange = Math.max(0, this.current - floor)
          await waitWithinBudget(floor + Math.random() * jitterRange)
        }
      }
    }

    throw new QuotaExhaustedError(
      'TTS quota exhausted after repeated rate limiting',
      lastRetryAfter,
    )
  }
}

const sharedLimiters = new Map<string, AdaptiveLimiter>()

/**
 * Limiters must outlive the provider instances that use them: providers are
 * constructed per request, so a per-instance limiter would relearn the
 * sustainable rate from scratch on every single chunk. Keyed rather than a
 * single global because quota is scoped per API key and per model.
 */
export function sharedLimiter(key: string, opts: LimiterOptions): AdaptiveLimiter {
  const existing = sharedLimiters.get(key)
  // Deferred: `opts` is ignored when `key` already has a cached limiter —
  // the first caller's config wins for the lifetime of the process.
  if (existing) return existing
  const created = new AdaptiveLimiter(opts)
  sharedLimiters.set(key, created)
  return created
}

/** Test seam: the registry is module state and leaks between test cases. */
export function resetSharedLimiters(): void {
  sharedLimiters.clear()
}
