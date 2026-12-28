import { segmentSentences, type Sentence } from './sentences'

export type TextChunk = {
  text: string
  charStart: number
  charEnd: number
  wordCount: number
  sentenceOffsets: { start: number; end: number }[]
}

function countWords(text: string): number {
  const matches = text.match(/\S+/g)
  return matches ? matches.length : 0
}

/**
 * Offsets at which a chunk must end, whatever its word count.
 *
 * Passed the boundaries where the book changes what KIND of thing it is
 * saying - prose to heading, heading to list. Without them a chunk merges a
 * chapter heading into the sentence after it, and the narration reads
 * "4. Why Trade? Trading appears deceptively easy." as one breath.
 *
 * Deliberately NOT every block boundary. Breaking between consecutive list
 * items would turn a twenty-item list into twenty two-word chunks: twenty
 * separate syntheses, twenty files, and a gap between each - which is worse
 * narration than the problem it would solve.
 */
export function chunkText(
  text: string,
  opts: { minWords?: number; maxWords?: number; hardBreaks?: number[] } = {},
): TextChunk[] {
  const minWords = opts.minWords ?? 150
  const maxWords = opts.maxWords ?? 250
  const hardBreaks = [...(opts.hardBreaks ?? [])].sort((a, b) => a - b)

  const sentences = segmentSentences(text)
  if (sentences.length === 0) return []

  const chunks: TextChunk[] = []
  let current: Sentence[] = []
  let words = 0

  const flush = (): void => {
    if (current.length === 0) return
    const charStart = current[0].start
    const charEnd = current[current.length - 1].end
    const slice = text.slice(charStart, charEnd)
    chunks.push({
      text: slice,
      charStart,
      charEnd,
      wordCount: countWords(slice),
      sentenceOffsets: current.map((s) => ({
        start: s.start - charStart,
        end: s.end - charStart,
      })),
    })
    current = []
    words = 0
  }

  for (const sentence of sentences) {
    const sentenceWords = countWords(sentence.text)

    // A boundary crossed by adding this sentence ends the chunk first, so
    // the break lands ON the boundary rather than swallowing it.
    const crossesBreak =
      current.length > 0 &&
      hardBreaks.some((at) => at > current[0].start && at <= sentence.start)
    if (crossesBreak) flush()

    if (current.length > 0 && words + sentenceWords > maxWords) flush()

    current.push(sentence)
    words += sentenceWords

    if (words >= maxWords) flush()
    else if (words >= minWords && sentence.endsParagraph) flush()
  }

  flush()
  return chunks
}
