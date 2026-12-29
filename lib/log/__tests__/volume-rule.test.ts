import { describe, it, expect } from 'vitest'
import fs from 'node:fs'

// The spec's hard volume rule, machine-enforced. Logging timeupdate would
// cost 45,444 events / 11MB per playthrough against 3,422 events / 0.8MB for
// an entire ingest-generate-listen cycle.
describe('volume rule', () => {
  // Every timeupdate passes through two handlers since the element code
  // moved into the engine: the engine's onTime, which reads the element,
  // and the player's onProgress, which writes the store. Either one logging
  // is the same regression.
  it.each([
    ['lib/player/generated-audio-engine.ts', 'private onTime', 'private onEnded'],
    ['hooks/useAudiobookPlayer.ts', 'onProgress:', 'onEnded:'],
  ])('never logs from a timeupdate handler (%s)', (path, startMarker, endMarker) => {
    const src = fs.readFileSync(path, 'utf8')

    const start = src.indexOf(startMarker)
    const end = src.indexOf(endMarker)

    // A missing marker must fail loudly, not silently slice an empty (or
    // backwards) range. `String.slice` never throws on an out-of-range
    // index - a not-found start (-1) or end (-1) still returns a string,
    // which `not.toMatch` would happily pass, so this test would go GREEN
    // after a rename while checking nothing at all. That is the worst
    // failure mode for a test whose only job is stopping a 45,444-event,
    // 11MB-per-playthrough regression from timeupdate (~4 times a second)
    // reaching a real logging call.
    expect(
      start,
      `could not find "${startMarker}" in ${path} - if the handler was renamed, update this test's marker to match, don't remove the check`,
    ).toBeGreaterThanOrEqual(0)
    expect(
      end,
      `could not find "${endMarker}" in ${path} - if the handler was renamed, update this test's marker to match, don't remove the check`,
    ).toBeGreaterThanOrEqual(0)
    expect(
      start,
      `"${startMarker}" must appear before "${endMarker}" in ${path} for this slice to actually isolate the timeupdate handler`,
    ).toBeLessThan(end)

    const handler = src.slice(start, end)
    expect(
      handler,
      'a timeupdate handler must never call clientLog(...) or getLogger(...): timeupdate fires ~4 times a second, which would cost 45,444 events (11MB) per playthrough against 3,422 events (0.8MB) for an entire ingest-generate-listen cycle. Move any new logging out of this handler - player.chunk.advanced already covers per-chunk progress, and position within a chunk is derivable from it.',
    ).not.toMatch(/clientLog\(|getLogger\(/)
  })
})
