/**
 * Audio samples per duration frame in a Piper (VITS) voice. The model's
 * `w_ceil` output counts frames, and the decoder upsamples each by the
 * hop length of the spectrogram, 256 for every published voice.
 *
 * Measured, not documented: sum(w_ceil) * 256 equalled the waveform length
 * exactly on lessac low and medium, amy, ryan, ljspeech, kristin and cori.
 */
export const PIPER_HOP = 256

/**
 * The punctuation Piper's phonemizer passes through to the model. Anything
 * else (quotes, brackets, dashes) is dropped before the model sees it, so
 * on the text side only these are clause boundaries.
 */
export const PIPER_PUNCTUATION = ',.;:!?'

/** Total frames of a segment. Times PIPER_HOP it is the audio's exact length. */
export function piperTotalFrames(frames: ArrayLike<number>): number {
  let sum = 0
  for (let i = 0; i < frames.length; i += 1) sum += frames[i]
  return sum
}

/** One phoneme the model spoke, with its time in the segment's own audio clock. */
export type Glyph = { ch: string; startMs: number; endMs: number }

/**
 * The model's per-token durations read back as phonemes.
 *
 * `symbols[i]` is the phoneme character behind input token i ('' for the
 * begin and end markers and for the pad token VITS puts between every two
 * phonemes), and `frames[i]` is how long the model spent on it. Pads and
 * markers take time, so they move the clock, but they are not phonemes and
 * are left out of the result.
 *
 * Returns null when the two arrays disagree in length: nothing can be
 * attributed then.
 */
export function piperGlyphs(
  symbols: readonly string[],
  frames: ArrayLike<number>,
  sampleRate: number,
): Glyph[] | null {
  if (symbols.length !== frames.length) return null
  const msPerFrame = (PIPER_HOP / sampleRate) * 1000
  const glyphs: Glyph[] = []
  let cursor = 0
  for (let i = 0; i < symbols.length; i += 1) {
    const end = cursor + frames[i] * msPerFrame
    if (symbols[i] !== '') glyphs.push({ ch: symbols[i], startMs: cursor, endMs: end })
    cursor = end
  }
  return glyphs
}
