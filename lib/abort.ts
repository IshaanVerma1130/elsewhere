/**
 * Cancellation helpers shared by every caller that has to wait on work it
 * does not own.
 */

/**
 * The rejection an aborted wait produces. `DOMException` with name
 * 'AbortError' is what `fetch` and the rest of the platform throw, so callers
 * can treat our cancellations exactly like a cancelled request. The fallback
 * keeps the name meaningful anywhere DOMException is unavailable.
 */
export function abortError(): Error {
  return typeof DOMException !== 'undefined'
    ? new DOMException('The operation was aborted.', 'AbortError')
    : Object.assign(new Error('The operation was aborted.'), { name: 'AbortError' })
}

/**
 * Settles the way `promise` does, unless `signal` fires first.
 *
 * This does NOT cancel the underlying work — it cannot, because the work
 * belongs to someone else (a model download inside transformers.js, an
 * inference call inside kokoro-js). What it cancels is our *waiting*, and
 * that is the part the user experiences as Stop.
 *
 * The distinction is not academic. Kokoro's WebGPU path in Safari acquires a
 * working adapter, loads the model, and then never resolves generate(). A
 * caller that simply awaits it parks there forever and never reaches its own
 * abort checks, which is precisely how Stop came to look broken. Racing the
 * signal means a hung or merely slow provider can no longer hold the user
 * hostage.
 *
 * The pending promise is deliberately left running rather than discarded:
 * a model download that is already in flight should finish into the browser
 * cache so the next attempt reuses it instead of starting over.
 */
export function raceAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise
  if (signal.aborted) return Promise.reject(abortError())

  // Observe any later rejection so abandoning this race cannot surface as an
  // unhandled rejection once we have stopped listening.
  promise.catch(() => {})

  let onAbort!: () => void
  const aborted = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(abortError())
    signal.addEventListener('abort', onAbort, { once: true })
  })

  // Detach on the winning path too: without this, a long-lived signal
  // accumulates one listener per chunk across a 448-chunk book.
  return Promise.race([promise, aborted]).finally(() => {
    signal.removeEventListener('abort', onAbort)
  })
}
