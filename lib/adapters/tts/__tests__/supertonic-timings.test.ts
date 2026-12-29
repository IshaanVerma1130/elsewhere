import { describe, expect, it } from 'vitest'
import { estimateWordTimings } from '../supertonic-timings'

const RATE = 16000
/** Speech-like noise for `ms`, or silence when `loud` is false. */
const tone = (ms: number, loud = true) =>
  Float32Array.from({ length: (RATE * ms) / 1000 }, (_, i) => (loud ? 0.3 * Math.sin(i * 0.3) : 0))
const concat = (...parts: Float32Array[]) => {
  const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

// A constant speaking rate over a sentence put "then" near the middle of the
// audio whatever the voice did, so a long pause after a comma shifted every
// later word early and the highlight ran ahead of the narration. The words
// must follow where the audio really pauses.
describe('estimateWordTimings', () => {
  it('starts the words after a comma where the audio pauses, not where a constant rate would', () => {
    // "Well," 300 ms, a 400 ms pause, then "then we go" 900 ms; 200 ms of padding at each end.
    const audio = concat(tone(200, false), tone(300), tone(400, false), tone(900), tone(200, false))
    const words = estimateWordTimings('Well, then we go.', audio, RATE)
    expect(words.map((w) => w.start)).toEqual([0, 6, 11, 14])
    const [well, then] = words
    expect(well.startMs).toBeGreaterThanOrEqual(190)
    expect(well.endMs).toBeLessThanOrEqual(510)
    expect(then.startMs).toBeGreaterThanOrEqual(890)
    for (let i = 1; i < words.length; i++) expect(words[i].startMs).toBeGreaterThanOrEqual(words[i - 1].endMs - 1)
    expect(words[3].endMs).toBeLessThanOrEqual(1800)
  })
})
