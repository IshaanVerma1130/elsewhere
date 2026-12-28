export type RunnerEvent =
  /**
   * `done` counts every passage walked, including ones that already had
   * audio; `made` only the ones this run actually made. The difference is
   * what a continued run skips.
   */
  | { type: 'progress'; done: number; total: number; made: number }
  /**
   * The run parked because something ran out and will not clear by trying
   * the next chunk. `reason` says WHICH thing: an exhausted API quota is
   * waited out, a full disk is not, and telling a reader with no space left
   * to come back tomorrow sends them somewhere that cannot help.
   *
   * 'hours' is the server saying the account used its month's narration
   * (the 429 body's `reason`); the panel opens the limit sheet on it. A 429
   * that names nothing - the rate limiter's - parks the run the same way
   * but is not a plan limit, so it carries no reason.
   */
  | { type: 'quota'; reason?: 'api' | 'storage' | 'hours' }
  | { type: 'error'; message: string }
  | { type: 'stalled'; failures: number }
  | { type: 'aborted' }
  | { type: 'done' }
  /**
   * The run never started at all - distinct from 'error', which counts
   * segments that were attempted and failed. R6: before a run, the browser
   * runner ensures the book has a device home; a cloud book with no live
   * reservation for this device stops here rather than synthesizing audio
   * nothing will accept.
   *
   * 'wrong-device' and 'reservation-elsewhere' (G, residual review) are
   * deliberately distinct, though both mean "another browser has this":
   * 'wrong-device' is the book's DEVICE HOME being another browser, which
   * "Generate it here instead" (I5) can fix by claiming it;
   * 'reservation-elsewhere' is a CLOUD book whose live reservation belongs
   * to a different device - resetting the home would do nothing for that
   * (the book isn't device-home at all), so the panel offers no button for
   * it, only "try again once it finishes".
   */
  | {
      type: 'blocked'
      /**
       * 'moving' (Part 4 I1): a moveToDevice download is in progress for
       * this book on THIS browser - the run must not start while it holds
       * that marker, since the download is about to verify exactly what
       * this device holds and a run writing new passages mid-check would
       * race it.
       */
      reason: 'no-reservation' | 'wrong-device' | 'reservation-elsewhere' | 'no-home' | 'moving'
    }

/**
 * A systemic failure (a revoked API key, a provider outage, a broken
 * deploy) fails every chunk the same way. Without a cap the loop would
 * march through all ~448 chunks of a real book, each one a real outbound
 * provider call — and, when the LLM normalizer is enabled, a billable
 * normalizer call BEFORE the TTS attempt, since normalization is persisted
 * first. Counting CONSECUTIVE failures rather than cumulative ones keeps a
 * book with a few scattered bad chunks finishing normally: any success
 * resets the counter.
 */
const MAX_CONSECUTIVE_FAILURES = 5

export async function synthesizeBook(opts: {
  chunkIds: string[]
  voiceId: string
  onEvent: (event: RunnerEvent) => void
  signal?: AbortSignal
  fetchImpl?: typeof fetch
}): Promise<void> {
  const { chunkIds, voiceId, onEvent, signal } = opts
  const doFetch = opts.fetchImpl ?? fetch
  const total = chunkIds.length
  let done = 0
  let made = 0
  let consecutiveFailures = 0

  for (const chunkId of chunkIds) {
    if (signal?.aborted) {
      onEvent({ type: 'aborted' })
      return
    }

    let response: Awaited<ReturnType<typeof fetch>>
    try {
      response = await doFetch(`/api/chunks/${chunkId}/synthesize`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ voiceId }),
        signal,
      })
    } catch (err) {
      // A genuine cancellation makes the in-flight fetch reject (AbortError).
      // That's not a chunk failure — report it as an abort, not an error.
      if (signal?.aborted) {
        onEvent({ type: 'aborted' })
        return
      }
      onEvent({
        type: 'error',
        message: err instanceof Error ? err.message : 'Request failed',
      })
      consecutiveFailures += 1
      if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
        onEvent({ type: 'stalled', failures: consecutiveFailures })
        return
      }
      continue
    }

    if (response.status === 429) {
      // The book is parked. Continuing would only burn more quota.
      onEvent(await quotaEvent(response))
      return
    }

    if (!response.ok) {
      const detail = await response.json().catch(() => ({}) as { error?: string })
      onEvent({ type: 'error', message: detail.error ?? `Request failed (${response.status})` })
      consecutiveFailures += 1
      if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
        onEvent({ type: 'stalled', failures: consecutiveFailures })
        return
      }
      continue
    }

    consecutiveFailures = 0
    done += 1
    // The server answers a passage it already holds from cache.
    const body = (await response.json().catch(() => null)) as { cached?: boolean } | null
    if (!body?.cached) made += 1
    onEvent({ type: 'progress', done, total, made })
  }

  if (signal?.aborted) {
    onEvent({ type: 'aborted' })
    return
  }

  onEvent({ type: 'done' })
}

/** The quota event for a 429, carrying the plan limit the body names. */
export async function quotaEvent(response: { json(): Promise<unknown> }): Promise<RunnerEvent> {
  try {
    const detail = (await response.json()) as { reason?: string }
    return detail.reason === 'hours' ? { type: 'quota', reason: 'hours' } : { type: 'quota' }
  } catch {
    return { type: 'quota' }
  }
}
