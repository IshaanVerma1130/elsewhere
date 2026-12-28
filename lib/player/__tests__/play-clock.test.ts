import { describe, it, expect } from 'vitest'
import { createPlayClock } from '../play-clock'

/** Feeds a position forward in timeupdate-sized steps, returning how many ticks said "reached". */
function listen(clock: ReturnType<typeof createPlayClock>, from: number, ms: number, playing = true) {
  let reached = 0
  for (let at = from; at <= from + ms; at += 250) if (clock.tick(at, playing)) reached += 1
  return reached
}

describe('played_2_minutes clock', () => {
  it('counts audio that actually advanced, once - not paused time, seeks or jumps', () => {
    // The funnel event means "listened for two minutes", so it must not fire
    // for a position that merely moved: a scrub across the book, or a
    // position that kept changing while the player said it was paused.
    const clock = createPlayClock()

    expect(listen(clock, 0, 100_000)).toBe(0) // 100s of listening
    expect(clock.tick(900_000, true)).toBe(false) // a seek far ahead: nothing
    expect(listen(clock, 100_000, 100_000, false)).toBe(0) // 100s while paused: nothing
    expect(listen(clock, 900_250, 15_000)).toBe(0) // 115s so far

    // Crossing 120s fires exactly once, and never again.
    expect(listen(clock, 915_250, 20_000)).toBe(1)
    expect(listen(clock, 935_250, 60_000)).toBe(0)
  })
})
