import { describe, it, expect } from 'vitest'
import { layoutChapter, unclaimedChunks, markRuns, type LayoutBlock, type LayoutChunk } from '../layout'

const block = (over: Partial<LayoutBlock> & { start: number; end: number }): LayoutBlock => ({
  kind: 'p',
  marks: [],
  ...over,
})

// "Title" 0-5, "\n\n", "One two." 7-15, "\n\n", "Item A" 17-23
const CHAPTER = 'Title\n\nOne two.\n\nItem A'

const chunk = (
  id: string,
  index: number,
  charStart: number,
  charEnd: number,
): LayoutChunk => ({
  id,
  index,
  charStart,
  charEnd,
  rawText: CHAPTER.slice(charStart, charEnd),
})

describe('layoutChapter', () => {
  it('gives each block the text that falls inside it', () => {
    const laid = layoutChapter(
      [block({ kind: 'h1', start: 0, end: 5 }), block({ start: 7, end: 15 })],
      [chunk('k1', 0, 0, 15)],
    )
    expect(laid.map((l) => [l.block.kind, l.pieces.map((p) => p.text).join('')])).toEqual([
      ['h1', 'Title'],
      ['p', 'One two.'],
    ])
  })

  it('splits one chunk across the blocks it covers', () => {
    // A run of short list items narrates as a single breath, so one chunk
    // legitimately spans several blocks.
    const laid = layoutChapter(
      [block({ kind: 'li', start: 0, end: 5 }), block({ kind: 'li', start: 7, end: 15 })],
      [chunk('k1', 0, 0, 15)],
    )
    expect(laid.map((l) => l.pieces.map((p) => p.text))).toEqual([['Title'], ['One two.']])
    expect(laid.every((l) => l.pieces.every((p) => p.chunkId === 'k1'))).toBe(true)
  })

  it('joins several chunks inside one block', () => {
    // And the reverse: a long paragraph is several chunks.
    const laid = layoutChapter(
      [block({ start: 0, end: 15 })],
      [chunk('k1', 0, 0, 5), chunk('k2', 1, 7, 15)],
    )
    expect(laid[0].pieces.map((p) => [p.chunkId, p.text])).toEqual([
      ['k1', 'Title'],
      ['k2', 'One two.'],
    ])
  })

  it('reports where each piece sits inside its chunk, for the highlight', () => {
    // Sentence offsets are measured against the chunk, so a piece that
    // starts partway into one has to say by how much or the highlight lands
    // on the wrong words.
    const laid = layoutChapter([block({ start: 7, end: 15 })], [chunk('k1', 0, 0, 15)])
    expect(laid[0].pieces[0].offsetInChunk).toBe(7)
  })

  it('reports where each piece sits inside its block, for inline marks', () => {
    const laid = layoutChapter([block({ start: 0, end: 15 })], [chunk('k2', 1, 7, 15)])
    expect(laid[0].pieces[0].offsetInBlock).toBe(7)
  })

  it('gives a rule or a picture no text at all', () => {
    const laid = layoutChapter(
      [block({ kind: 'hr', start: 6, end: 6 }), block({ kind: 'figure', start: 6, end: 6 })],
      [chunk('k1', 0, 0, 15)],
    )
    expect(laid.map((l) => l.pieces)).toEqual([[], []])
  })

  it('puts blocks in reading order whatever order they arrived in', () => {
    const laid = layoutChapter(
      [block({ start: 7, end: 15 }), block({ kind: 'h1', start: 0, end: 5 })],
      [chunk('k1', 0, 0, 15)],
    )
    expect(laid.map((l) => l.block.kind)).toEqual(['h1', 'p'])
  })

  it('leaves a block empty when no chunk reaches it', () => {
    const laid = layoutChapter([block({ start: 17, end: 23 })], [chunk('k1', 0, 0, 15)])
    expect(laid[0].pieces).toEqual([])
  })
})

describe('unclaimedChunks', () => {
  it('reports everything when a book has no structure at all', () => {
    // Anything ingested before blocks existed. Rendering only what blocks
    // cover would show a blank page for the whole library.
    const chunks = [chunk('k1', 0, 0, 15)]
    expect(unclaimedChunks([], chunks)).toEqual(chunks)
  })

  it('reports nothing when every chunk is covered', () => {
    expect(unclaimedChunks([block({ start: 0, end: 15 })], [chunk('k1', 0, 0, 15)])).toEqual([])
  })

  it('reports only the chunks no block reaches', () => {
    const covered = chunk('k1', 0, 0, 5)
    const orphan = chunk('k2', 1, 17, 23)
    expect(unclaimedChunks([block({ start: 0, end: 5 })], [covered, orphan])).toEqual([orphan])
  })
})

describe('markRuns', () => {
  it('leaves unmarked text as one run', () => {
    expect(markRuns('plain', [], 0)).toEqual([{ text: 'plain', kinds: new Set() }])
  })

  it('splits at a mark boundary', () => {
    const runs = markRuns('one two', [{ start: 4, end: 7, kind: 'em' }], 0)
    expect(runs.map((r) => [r.text, [...r.kinds]])).toEqual([
      ['one ', []],
      ['two', ['em']],
    ])
  })

  it('handles marks that cross rather than nest', () => {
    // <b>a <i>b</b> c</i> is invalid HTML but entirely ordinary in an EPUB,
    // and reconstructing a tree from crossing ranges is a much harder
    // problem than colouring each character with the marks over it.
    const runs = markRuns(
      'abcd',
      [
        { start: 0, end: 3, kind: 'strong' },
        { start: 2, end: 4, kind: 'em' },
      ],
      0,
    )
    expect(runs.map((r) => [r.text, [...r.kinds].sort()])).toEqual([
      ['ab', ['strong']],
      ['c', ['em', 'strong']],
      ['d', ['em']],
    ])
  })

  it('maps a mark onto a piece that starts partway into its block', () => {
    // The piece knows its own offset; the mark is measured from the block.
    const runs = markRuns('two', [{ start: 4, end: 7, kind: 'em' }], 4)
    expect(runs.map((r) => [r.text, [...r.kinds]])).toEqual([['two', ['em']]])
  })

  it('ignores a mark that falls entirely outside the piece', () => {
    expect(markRuns('two', [{ start: 0, end: 3, kind: 'em' }], 4)).toEqual([
      { text: 'two', kinds: new Set() },
    ])
  })

  it('clips a mark that only partly overlaps the piece', () => {
    const runs = markRuns('cdef', [{ start: 0, end: 4, kind: 'strong' }], 2)
    expect(runs.map((r) => [r.text, [...r.kinds]])).toEqual([
      ['cd', ['strong']],
      ['ef', []],
    ])
  })
})
