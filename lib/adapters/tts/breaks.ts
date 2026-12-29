/**
 * How an engine renders the breaks in a passage: the silence after a
 * sentence, at a paragraph, before a heading, inside a long sentence. The
 * providers share one loop (cut into sentences, speak each, join) and ask
 * their policy how long each silence is, so an engine whose model makes its
 * own pauses can answer differently without a second loop.
 */
export interface BreakContext {
  /** The text between this sentence and the next (or the end of the passage for the last one). */
  gapAfter: string
  isLast: boolean
  /** The whole passage is one short line with no closing punctuation. */
  headingChunk: boolean
}

export interface BreakPolicy {
  /** Silence after a sentence. */
  pauseAfterMs(ctx: BreakContext): number
  /** Silence before a passage that is only a heading. */
  headingLeadMs: number
  /** Silence where one long sentence was cut into pieces. */
  pieceGapMs: number
}

/**
 * A passage that is only a heading: one short line with no closing
 * punctuation. Headings are cut into passages of their own, so the "last
 * sentence of the passage" gets no silence and the next passage's first word
 * lands on its heels.
 */
export function isHeadingChunk(text: string, sentences: { text: string }[]): boolean {
  return sentences.length === 1 && text.trim().length < 80 && !/[.!?…"'”’)\]]$/.test(text.trim())
}

/** Silence in whole samples. */
export function silenceSamples(sampleRate: number, ms: number): Float32Array {
  return new Float32Array(Math.round((sampleRate * ms) / 1000))
}
