import type { SentenceOffset } from '@/lib/db/schema'
import type { WordTiming } from '@/lib/read-along/word-timing'

/**
 * How far before a word's stored start a seek lands, so its onset is not
 * clipped. The vocoder begins a phoneme slightly before its stored start;
 * measured lead is ~40 ms, and 60 covers it with a little to spare.
 */
export const SEEK_LEAD_MS = 60

/**
 * Index of the last word with startMs <= `ms`, or -1 before the first.
 * Timings are sorted by startMs, so binary search. This is the raw lookup in
 * the stored clock; what the reader shows as "being spoken" is
 * `spokenWordIndex`.
 */
export function wordIndexAt(timings: WordTiming[], ms: number): number {
  let lo = 0
  let hi = timings.length - 1
  let found = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (timings[mid][2] <= ms) {
      found = mid
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return found
}

/**
 * Index of the word being spoken at `ms`, as the listener hears it: the word
 * lookup with the same lead a seek uses (SEEK_LEAD_MS) applied the other
 * way. The audible onset precedes the stored start by 7-83 ms (mean ~40), so
 * the highlight moves slightly BEFORE a word's stored start. Using one lead
 * in both directions also makes seek and highlight agree: a seek lands at
 * `start - SEEK_LEAD_MS`, and this maps that time back onto the same word,
 * not the previous one.
 */
export function spokenWordIndex(timings: WordTiming[], ms: number): number {
  return wordIndexAt(timings, ms + SEEK_LEAD_MS)
}

/**
 * Which sentence is being spoken `elapsedMs` into a chunk.
 *
 * Estimated, not measured: no TTS provider we can use emits word- or
 * sentence-level timestamps, and getting real ones would mean forced
 * alignment (Whisper) as an extra pipeline stage. Instead elapsed time is
 * apportioned across the chunk's characters, which assumes a roughly constant
 * speaking rate. Over a 150-250 word chunk the drift stays small, and it
 * resets exactly at each chunk boundary because every chunk recomputes from
 * its own elapsed time.
 *
 * When the rendition carries stored word timings (`timings`), the answer
 * comes from them instead: the sentence holding the word being spoken.
 * The estimate below is the fallback for renditions without them.
 *
 * Returns -1 when there is nothing to highlight.
 */
export function activeSentenceIndex(
  offsets: SentenceOffset[],
  elapsedMs: number,
  durationMs: number,
  timings?: WordTiming[] | null,
): number {
  if (offsets.length === 0) return -1
  if (timings && timings.length > 0) {
    const w = spokenWordIndex(timings, elapsedMs)
    if (w < 0) return 0
    const char = timings[w][0]
    let owner = 0
    for (let i = 0; i < offsets.length; i += 1) {
      if (offsets[i].start <= char) owner = i
      if (char >= offsets[i].start && char < offsets[i].end) return i
    }
    return owner
  }
  // A chunk whose duration is not known yet cannot be apportioned; showing
  // the first sentence beats showing none.
  if (durationMs <= 0) return 0

  const first = offsets[0].start
  const last = offsets[offsets.length - 1].end
  const span = last - first
  if (span <= 0) return 0

  const fraction = Math.min(1, Math.max(0, elapsedMs / durationMs))
  const targetChar = first + fraction * span

  for (let i = 0; i < offsets.length; i += 1) {
    if (targetChar < offsets[i].end) return i
  }
  return offsets.length - 1
}

/**
 * When the narration reaches a given character of a chunk.
 *
 * The exact inverse of activeSentenceIndex's map, deliberately: that
 * function apportions elapsed time across the chunk's character span, so
 * running it backwards means a seek built from this lands the highlight
 * on precisely the sentence that was clicked. The same offsets, the same
 * linear model - nothing new is estimated here, and nothing can disagree.
 *
 * What it is NOT is a measurement of the speech. The model assumes a
 * chunk is read at a constant number of characters per second, so a seek
 * into a long passage can land a word or two from the intended one. It
 * cannot be better than the highlight, and it is never worse.
 *
 * With stored word timings it is a lookup instead: the word containing the
 * character (else the next one, else the last), minus SEEK_LEAD_MS so the
 * word's onset is not clipped. The end is inclusive: a click's caret lands
 * on the nearer edge between characters, so one just past a word's last
 * letter is still on that word. Words are separated by at least a character,
 * so this can only match two when a word starts exactly where the previous
 * one ends; the earlier wins.
 */
export function elapsedMsForChar(
  offsets: SentenceOffset[],
  targetChar: number,
  durationMs: number,
  timings?: WordTiming[] | null,
): number {
  if (timings && timings.length > 0) {
    const word =
      timings.find((t) => targetChar >= t[0] && targetChar <= t[1]) ??
      timings.find((t) => t[0] >= targetChar) ??
      timings[timings.length - 1]
    return Math.max(0, word[2] - SEEK_LEAD_MS)
  }
  if (offsets.length === 0 || durationMs <= 0) return 0

  const first = offsets[0].start
  const last = offsets[offsets.length - 1].end
  const span = last - first
  if (span <= 0) return 0

  const fraction = Math.min(1, Math.max(0, (targetChar - first) / span))
  return Math.round(fraction * durationMs)
}
