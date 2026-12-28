export type Sentence = {
  text: string
  start: number
  end: number
  endsParagraph: boolean
}

const segmenter = new Intl.Segmenter('en', { granularity: 'sentence' })

// Intl.Segmenter's ICU sentence-break suppressions for abbreviations like
// "Dr." are not guaranteed across runtimes. When the host doesn't suppress
// the break, merge the abbreviation sentence into the one that follows.
//
// Titles are effectively never sentence-final: a name follows.
const TITLE_ABBREVIATION =
  /(?:^|\s)(?:Mr|Mrs|Ms|Messrs|Dr|Prof|Rev|Hon|Fr|Pres|Gov|Sen|Rep|Capt|Col|Gen|Lt|Sgt)\.$/i

// These can end a sentence, so only merge when the next one continues in lowercase.
const AMBIGUOUS_ABBREVIATION =
  /(?:^|\s)(?:etc|al|vs|cf|e\.g|i\.e|ca|approx|St|Ave|Rd|Blvd|Jr|Sr|Inc|Ltd|Co|Corp|No)\.$/i

// A name initial ("J. M. Hurst", "John F. Kennedy"). Never sentence-final in
// practice: a surname follows, so merge when the next sentence is capitalised.
const INITIAL_ABBREVIATION = /(?:^|\s)[A-Z]\.$/

export function segmentSentences(text: string): Sentence[] {
  const sentences: Sentence[] = []
  const paragraphPattern = /\n{2,}/g

  let cursor = 0
  const bounds: { start: number; end: number }[] = []
  let match: RegExpExecArray | null
  while ((match = paragraphPattern.exec(text)) !== null) {
    bounds.push({ start: cursor, end: match.index })
    cursor = match.index + match[0].length
  }
  bounds.push({ start: cursor, end: text.length })

  for (const bound of bounds) {
    const paragraph = text.slice(bound.start, bound.end)
    if (!paragraph.trim()) continue

    const inParagraph: Sentence[] = []
    for (const part of segmenter.segment(paragraph)) {
      const trimmedStart = part.segment.search(/\S/)
      if (trimmedStart === -1) continue
      const raw = part.segment.slice(trimmedStart)
      const trimmed = raw.replace(/\s+$/, '')
      if (!trimmed) continue

      const start = bound.start + part.index + trimmedStart
      inParagraph.push({
        text: trimmed,
        start,
        end: start + trimmed.length,
        endsParagraph: false,
      })
    }

    for (let i = inParagraph.length - 2; i >= 0; i -= 1) {
      const current = inParagraph[i]
      const next = inParagraph[i + 1]
      const startsLower = /^[a-z]/.test(next.text)
      const shouldMerge =
        TITLE_ABBREVIATION.test(current.text) ||
        (INITIAL_ABBREVIATION.test(current.text) && /^[A-Z]/.test(next.text)) ||
        (AMBIGUOUS_ABBREVIATION.test(current.text) && startsLower)
      if (!shouldMerge) continue
      const merged = inParagraph[i]
      merged.text = paragraph.slice(merged.start - bound.start, next.end - bound.start)
      merged.end = next.end
      inParagraph.splice(i + 1, 1)
    }

    if (inParagraph.length > 0) {
      inParagraph[inParagraph.length - 1].endsParagraph = true
      sentences.push(...inParagraph)
    }
  }

  return sentences
}
