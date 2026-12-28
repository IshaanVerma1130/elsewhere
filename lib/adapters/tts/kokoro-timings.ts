/** Samples per duration frame. Measured, not documented: waveform.length / sum(max(1, round(d))) was exactly 600 for 5 sentences x 2 voices on both the q8 and fp32 exports. */
export const SAMPLES_PER_FRAME = 600

/**
 * Mirrors PUNCTUATION in vendor/kokoro-js/src/phonemize.js; update together.
 * kokoro-js's phonemizer passes exactly these through untouched, which is what makes them fixed points.
 */
export const KOKORO_PUNCTUATION = ';:,.!?¡¿—…"«»“”(){}[]'

/** PyTorch's round(): halves go to the even neighbour, so 2.5 -> 2 and 3.5 -> 4. Math.round would shift every later time by a frame. */
function roundHalfToEven(x: number): number {
  const floor = Math.floor(x)
  const diff = x - floor
  if (diff < 0.5) return floor
  if (diff > 0.5) return floor + 1
  return floor % 2 === 0 ? floor : floor + 1
}

/** Whole frames the model spends on one prediction: rounded, never below one. */
function frameCount(duration: number): number {
  return Math.max(1, roundHalfToEven(duration))
}

/** Total frames of a segment's audio, as rounded here. Times SAMPLES_PER_FRAME it is the audio's exact length. */
export function totalFrames(durations: ArrayLike<number>): number {
  let sum = 0
  for (let i = 0; i < durations.length; i += 1) sum += frameCount(durations[i])
  return sum
}

export type PhonemeSpan = {
  kind: 'word' | 'punct'
  /** The phoneme characters (for 'punct', the punctuation itself, spaces trimmed). */
  text: string
  /** Milliseconds from the start of the untrimmed segment audio. */
  startMs: number
  /** Milliseconds from the start of the untrimmed segment audio. */
  endMs: number
}

/**
 * Splits the phoneme string into words and punctuation runs, each with the
 * start and end time of its audio.
 *
 * Returns null when `durations.length !== phonemes.length + 2` (one duration
 * per character plus a pad at each end); nothing can be attributed then.
 * Times are milliseconds from the start of the untrimmed segment audio.
 *
 * SAMPLES_PER_FRAME was measured at speed 1, and the worker never passes a
 * speed. A caller should check `sum(frames) * SAMPLES_PER_FRAME ===
 * audio.length` (frames as rounded here) and fall back if it does not hold.
 */
export function phonemeSpans(
  phonemes: string,
  durations: ArrayLike<number>,
  sampleRate: number,
): PhonemeSpan[] | null {
  if (durations.length !== phonemes.length + 2) return null
  const msPerFrame = (SAMPLES_PER_FRAME / sampleRate) * 1000
  // The model rounds each prediction to whole frames, never below one. The
  // raw floats summed to within 2% of the audio; the rounded ones are exact.
  const ms = (i: number) => frameCount(durations[i]) * msPerFrame

  const spans: PhonemeSpan[] = []
  let cursor = ms(0)
  let open: PhonemeSpan | null = null
  for (let k = 0; k < phonemes.length; k += 1) {
    const ch = phonemes[k]
    const kind = /\s/.test(ch) ? null : KOKORO_PUNCTUATION.includes(ch) ? 'punct' : 'word'
    if (!kind || (open && open.kind !== kind)) open = null
    if (kind && !open) {
      open = { kind, text: '', startMs: cursor, endMs: cursor }
      spans.push(open)
    }
    cursor += ms(k + 1)
    if (open) {
      open.text += ch
      open.endMs = cursor
    }
  }
  return spans
}
