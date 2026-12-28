/**
 * Fixed windows, as plain arithmetic.
 *
 * A fixed window is one counter row per (key, bucket). It permits a
 * burst across a window boundary — twice the limit in one instant, at
 * worst — which a sliding-window log would not. That is the right
 * trade here: the burst is irrelevant for abuse control, and a log
 * costs a row per request instead of a row per window.
 */
export function bucketFor(nowMs: number, windowSeconds: number): number {
  return Math.floor(nowMs / 1000 / windowSeconds)
}

/** The instant this bucket stops counting, and may be deleted. */
export function expiresAt(bucket: number, windowSeconds: number): Date {
  return new Date((bucket + 1) * windowSeconds * 1000)
}
