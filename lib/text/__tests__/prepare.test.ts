import { describe, it, expect } from 'vitest'
import { prepareChapter } from '../prepare'
import { chunkText } from '../chunk'

describe('preparing a chapter the same way twice', () => {
  const text = 'The Real Princess\n\nThere was once a Prince who wanted to marry a real Princess.'
  const blocks = [
    { kind: 'h2' as const, start: 0, end: 17, marks: [] },
    { kind: 'p' as const, start: 19, end: text.length, marks: [] },
  ]

  it('breaks where the book stops saying one kind of thing', () => {
    // The pipeline gives a heading a chunk of its own. The sample builder
    // called chunkText on the raw text with no breaks and folded the
    // heading into the prose after it, so a two-chapter book came out as
    // 14 chunks from the app and 12 from the builder - and a sample whose
    // boundaries differ from its audio drifts for the rest of the book.
    const prepared = prepareChapter(text, blocks)
    expect(prepared.hardBreaks).toContain(19)

    const pieces = chunkText(prepared.text, { hardBreaks: prepared.hardBreaks })
    expect(pieces[0].text).toBe('The Real Princess')
  })

  it('does not break between the items of a list', () => {
    // Breaking there would turn a twenty-item list into twenty two-word
    // syntheses.
    const prepared = prepareChapter('One\n\nTwo\n\nThree', [
      { kind: 'li' as const, start: 0, end: 3, marks: [] },
      { kind: 'li' as const, start: 5, end: 8, marks: [] },
      { kind: 'li' as const, start: 10, end: 15, marks: [] },
    ])
    expect(prepared.hardBreaks).toEqual([])
  })

  it('drops a block the cleaned text no longer has room for', () => {
    const prepared = prepareChapter('Short.', [
      { kind: 'p' as const, start: 0, end: 6, marks: [] },
      { kind: 'p' as const, start: 900, end: 950, marks: [] },
    ])
    expect(prepared.blocks).toHaveLength(1)
  })
})
