import type { ChunkWordTiming } from '@/lib/adapters/tts/types'
import { toRawRange, type TextEdit } from '@/lib/adapters/normalizer/edits'

/**
 * When a word starts, on the raw text the reader shows:
 * [charStart, charEnd, startMs]. Integers throughout; chars index the chunk's
 * raw text, startMs counts from the start of the encoded MP3's playback.
 *
 * This file is imported by the browser as well as the server, so it must
 * never import anything that reaches the database.
 */
export type WordTiming = [charStart: number, charEnd: number, startMs: number]

/**
 * LAME encoder delay (576) + decoder delay (529). Measured in Chrome on
 * stored renditions: decodeAudioData returns the file untrimmed, and speech
 * first appears ~1105 samples after the PCM's own start.
 */
export const MP3_DECODE_DELAY_SAMPLES = 1105

/** Sanity ceiling on one chunk's word count; a chunk is a few thousand words at most. */
const MAX_TIMINGS = 20_000

/**
 * Normalized-char timings -> raw-chunk WordTiming[], shifted by the decode
 * delay. Several normalized words can land on one raw range ("5 thousand
 * dollars" from "$5K"), and neighbouring ones on ranges that overlap; those
 * are merged into one entry keeping the earliest start, so the result is
 * strictly non-overlapping and sorted by both charStart and startMs. Null in
 * (no timings, or no exact map) -> null out.
 */
export function toStoredTimings(
  words: ChunkWordTiming[] | undefined,
  edits: TextEdit[] | null | undefined,
  sampleRate: number,
): WordTiming[] | null {
  if (!words || !edits || !(sampleRate > 0)) return null
  const delayMs = (MP3_DECODE_DELAY_SAMPLES / sampleRate) * 1000

  const out: WordTiming[] = []
  for (const word of [...words].sort((a, b) => a.startMs - b.startMs)) {
    const [start, end] = toRawRange(edits, word.start, word.end)
    if (end <= start) continue
    const startMs = Math.max(0, Math.round(word.startMs + delayMs))

    const last = out[out.length - 1]
    if (last && start < last[1]) {
      // Overlaps the previous entry: widen it, keep its (earlier) start.
      last[0] = Math.min(last[0], start)
      last[1] = Math.max(last[1], end)
    } else {
      out.push([start, end, startMs])
    }
  }
  return out
}

/**
 * Server-side check on what a client posts: array of [int, int, int],
 * 0 <= charStart < charEnd <= rawLength, 0 <= startMs <= durationMs + 1000,
 * at most 20000 of them.
 */
export function validTimings(value: unknown, rawLength: number, durationMs: number): value is WordTiming[] {
  if (!Array.isArray(value) || value.length > MAX_TIMINGS) return false
  return value.every(
    (t) =>
      Array.isArray(t) &&
      t.length === 3 &&
      t.every((n) => Number.isInteger(n)) &&
      t[0] >= 0 &&
      t[0] < t[1] &&
      t[1] <= rawLength &&
      t[2] >= 0 &&
      t[2] <= durationMs + 1000,
  )
}
