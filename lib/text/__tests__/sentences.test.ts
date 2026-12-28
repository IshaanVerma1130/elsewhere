import { describe, it, expect } from 'vitest'
import { segmentSentences } from '../sentences'

describe('segmentSentences', () => {
  it('splits on sentence boundaries', () => {
    const s = segmentSentences('One. Two. Three.')
    expect(s.map((x) => x.text)).toEqual(['One.', 'Two.', 'Three.'])
  })

  it('does not split on common abbreviations', () => {
    const s = segmentSentences('Dr. Smith arrived. He was late.')
    expect(s.map((x) => x.text)).toEqual([
      'Dr. Smith arrived.',
      'He was late.',
    ])
  })

  // "J. M. Hurst" came out as three sentences, so the voice paused after
  // each initial. Offsets must still slice back to the original text.
  it('keeps name initials inside one sentence', () => {
    const text = 'J. M. Hurst—neither apparently a gunner. John F. Kennedy spoke.'
    const s = segmentSentences(text)
    expect(s.map((x) => x.text)).toEqual([
      'J. M. Hurst—neither apparently a gunner.',
      'John F. Kennedy spoke.',
    ])
    for (const x of s) expect(text.slice(x.start, x.end)).toBe(x.text)
  })

  it('reports offsets that slice back to the sentence', () => {
    const text = 'One. Two.'
    for (const s of segmentSentences(text)) {
      expect(text.slice(s.start, s.end)).toBe(s.text)
    }
  })

  it('never spans a paragraph break', () => {
    const s = segmentSentences('One.\n\nTwo.')
    expect(s.map((x) => x.text)).toEqual(['One.', 'Two.'])
  })

  it('marks the last sentence of each paragraph', () => {
    const s = segmentSentences('One. Two.\n\nThree.')
    expect(s.map((x) => x.endsParagraph)).toEqual([false, true, true])
  })

  it('handles text with no terminal punctuation', () => {
    const s = segmentSentences('A heading with no period')
    expect(s).toHaveLength(1)
    expect(s[0].endsParagraph).toBe(true)
  })

  it('returns nothing for empty or blank input', () => {
    expect(segmentSentences('')).toEqual([])
    expect(segmentSentences('   \n\n  ')).toEqual([])
  })

  it('does not merge an ambiguous abbreviation that ends a sentence', () => {
    const s = segmentSentences('I bought apples, oranges, etc. The store was busy.')
    expect(s.map((x) => x.text)).toEqual([
      'I bought apples, oranges, etc.',
      'The store was busy.',
    ])
  })

  it('does not merge "St." when it ends a sentence', () => {
    const s = segmentSentences('I live on Main St. It is quiet here.')
    expect(s.map((x) => x.text)).toEqual(['I live on Main St.', 'It is quiet here.'])
  })

  it('merges an ambiguous abbreviation when the next sentence continues in lowercase', () => {
    const s = segmentSentences('Use a fruit, e.g. apples are best.')
    expect(s.map((x) => x.text)).toEqual(['Use a fruit, e.g. apples are best.'])
  })

  it('still merges titles unaffected by the ambiguous-class change', () => {
    const s = segmentSentences('Dr. Smith arrived. He was late.')
    expect(s.map((x) => x.text)).toEqual([
      'Dr. Smith arrived.',
      'He was late.',
    ])
  })

  it('merges a title followed by an uppercase name, unlike ambiguous abbreviations', () => {
    const s = segmentSentences('He met Mr. Smith yesterday. It went well.')
    expect(s.map((x) => x.text)).toEqual([
      'He met Mr. Smith yesterday.',
      'It went well.',
    ])
    expect(s[0].text).toContain('Mr. Smith')
  })

  it('reports offsets that slice back to the sentence for both abbreviation classes', () => {
    const text =
      'He met Mr. Smith yesterday. It went well.\n\n' +
      'I live on Main St. It is quiet here.\n\n' +
      'Use a fruit, e.g. apples are best.'
    for (const s of segmentSentences(text)) {
      expect(text.slice(s.start, s.end)).toBe(s.text)
    }
  })

  it('merges a lowercase title, case-insensitively', () => {
    const s = segmentSentences('He went to see the dr. Jones arrived late.')
    expect(s.map((x) => x.text)).toEqual([
      'He went to see the dr. Jones arrived late.',
    ])
  })

  it('does not treat a word merely containing a title abbreviation as one', () => {
    const s = segmentSentences('He was a general. The army moved out.')
    expect(s.map((x) => x.text)).toEqual([
      'He was a general.',
      'The army moved out.',
    ])
  })

  it('keeps the ambiguous-abbreviation rule case-insensitive too', () => {
    const s = segmentSentences('I bought apples, oranges, ETC. The store was busy.')
    expect(s.map((x) => x.text)).toEqual([
      'I bought apples, oranges, ETC.',
      'The store was busy.',
    ])
  })
})
