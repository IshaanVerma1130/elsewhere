import { describe, it, expect } from 'vitest'
import { chunkText } from '../chunk'
import { segmentSentences } from '../sentences'

const sentence = (n: number, words = 10) =>
  `Sentence${n} ${Array.from({ length: words - 2 }, (_, i) => `w${n}x${i}`).join(' ')} end${n}.`

const paragraph = (start: number, count: number, words = 10) =>
  Array.from({ length: count }, (_, i) => sentence(start + i, words)).join(' ')

describe('chunkText', () => {
  it('fixture sentences actually segment as separate sentences (regression guard)', () => {
    // Guards against a repeat of the lowercase-continuation bug: if a future change
    // to the fixture or to segmentSentences collapses these into one atomic sentence,
    // this fails clearly here instead of surfacing as a mysterious oversized chunk.
    expect(segmentSentences(paragraph(0, 3)).length).toBe(3)
  })

  it('returns one chunk for short text', () => {
    const chunks = chunkText('One. Two. Three.')
    expect(chunks).toHaveLength(1)
    expect(chunks[0].text).toBe('One. Two. Three.')
  })

  it('returns nothing for blank text', () => {
    expect(chunkText('')).toEqual([])
    expect(chunkText('   ')).toEqual([])
  })

  it('keeps every chunk at or under the maximum word count', () => {
    const text = [paragraph(0, 30), paragraph(30, 30), paragraph(60, 30)].join('\n\n')
    for (const chunk of chunkText(text)) {
      expect(chunk.wordCount).toBeLessThanOrEqual(250)
    }
  })

  it('never splits mid-sentence', () => {
    const text = [paragraph(0, 30), paragraph(30, 30)].join('\n\n')
    for (const chunk of chunkText(text)) {
      expect(chunk.text.trim()).toMatch(/(\.|\?|!)$/)
    }
  })

  it('prefers to break at paragraph boundaries', () => {
    const text = [paragraph(0, 18), paragraph(18, 18)].join('\n\n')
    const chunks = chunkText(text)
    expect(chunks).toHaveLength(2)
    expect(chunks[0].text).not.toContain('\n\n')
  })

  it('splits a single oversized paragraph at sentence boundaries', () => {
    const chunks = chunkText(paragraph(0, 60))
    expect(chunks.length).toBeGreaterThan(1)
    for (const chunk of chunks) {
      expect(chunk.wordCount).toBeLessThanOrEqual(250)
    }
  })

  it('reports offsets that slice back to the chunk text', () => {
    const text = [paragraph(0, 30), paragraph(30, 30)].join('\n\n')
    for (const chunk of chunkText(text)) {
      expect(text.slice(chunk.charStart, chunk.charEnd)).toBe(chunk.text)
    }
  })

  it('covers the text in order without overlapping', () => {
    const text = [paragraph(0, 30), paragraph(30, 30)].join('\n\n')
    const chunks = chunkText(text)
    for (let i = 1; i < chunks.length; i += 1) {
      expect(chunks[i].charStart).toBeGreaterThanOrEqual(chunks[i - 1].charEnd)
    }
  })

  it('records sentence offsets relative to the chunk', () => {
    const chunks = chunkText('One. Two. Three.')
    const chunk = chunks[0]
    expect(chunk.sentenceOffsets[0]).toEqual({ start: 0, end: 4 })
    for (const offset of chunk.sentenceOffsets) {
      expect(chunk.text.slice(offset.start, offset.end).length).toBeGreaterThan(0)
    }
    expect(chunk.text.slice(chunk.sentenceOffsets[1].start, chunk.sentenceOffsets[1].end)).toBe('Two.')
  })

  it('honours custom bounds', () => {
    const chunks = chunkText(paragraph(0, 20), { minWords: 20, maxWords: 40 })
    for (const chunk of chunks) {
      expect(chunk.wordCount).toBeLessThanOrEqual(40)
    }
  })
})

describe('chunkText hard breaks', () => {
  it('ends a chunk where the book changes what it is saying', () => {
    // Without this the narration reads a chapter heading and the sentence
    // after it as one breath: "4. Why Trade? Trading appears deceptively
    // easy."
    const text = 'Why Trade?\n\nTrading appears easy. It is not.'
    const chunks = chunkText(text, { hardBreaks: [12] })
    expect(chunks).toHaveLength(2)
    expect(chunks[0].text).toBe('Why Trade?')
    expect(chunks[1].text.startsWith('Trading appears easy.')).toBe(true)
  })

  it('leaves chunking alone when no boundaries are given', () => {
    const text = 'Why Trade?\n\nTrading appears easy. It is not.'
    expect(chunkText(text)).toHaveLength(1)
  })

  it('ignores a boundary that falls inside the chunk already being built', () => {
    // A break at offset 0 is the start of the first chunk, not a division
    // within it, and treating it as one would emit an empty chunk.
    const text = 'One sentence here. Another one.'
    expect(chunkText(text, { hardBreaks: [0] })).toHaveLength(1)
  })

  it('keeps a run of short items together rather than one chunk each', () => {
    // Breaking at every block boundary would turn a twenty-item list into
    // twenty two-word chunks - twenty syntheses, twenty files, a gap between
    // each.
    const text = 'Alpha.\n\nBeta.\n\nGamma.\n\nDelta.'
    expect(chunkText(text, { hardBreaks: [] })).toHaveLength(1)
  })

  it('still respects the word cap between two boundaries', () => {
    // Capitalised: the segmenter needs a sentence to look like one, and
    // "word. word" is not a boundary to it.
    const long = Array.from({ length: 60 }, () => 'Word word word word word.').join(' ')
    const chunks = chunkText(long, { hardBreaks: [], maxWords: 50 })
    expect(chunks.length).toBeGreaterThan(1)
    expect(Math.max(...chunks.map((c) => c.wordCount))).toBeLessThanOrEqual(50)
  })
})
