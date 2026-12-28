/**
 * The longest forward step still counted as listening. `timeupdate` fires
 * about four times a second, but a busy page (a run synthesizing) can stretch
 * that to a second or more, and at 2x a second of wall time is two of audio.
 * Anything past this is a seek or a skipped gap, not something heard.
 */
const MAX_STEP_MS = 3_000

/**
 * How much audio has really been heard, for the funnel's played_2_minutes.
 *
 * Fed the global position on every position update. It adds only forward
 * steps taken while playing, so wall time spent paused, a scrub across the
 * book and the jump over an ungenerated gap all add nothing. A pause drops
 * the anchor, so the first position after resuming is a starting point and
 * not a step.
 *
 * `tick` returns true exactly once, on the update that reaches the
 * threshold.
 */
export function createPlayClock(thresholdMs = 120_000): {
  tick(positionMs: number, playing: boolean): boolean
  playedMs(): number
} {
  let last: number | null = null
  let played = 0
  let fired = false
  return {
    tick(positionMs, playing) {
      if (!playing) {
        last = null
        return false
      }
      const step = last === null ? 0 : positionMs - last
      last = positionMs
      if (step <= 0 || step > MAX_STEP_MS) return false
      played += step
      if (fired || played < thresholdMs) return false
      fired = true
      return true
    },
    playedMs: () => played,
  }
}
