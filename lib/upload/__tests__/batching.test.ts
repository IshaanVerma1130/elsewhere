import { describe, it, expect } from 'vitest'
import { batchChapters } from '../client'

const chapter = (index: number, chars: number) => ({
  index,
  title: `Ch ${index}`,
  text: 'x'.repeat(chars),
  blocks: [],
  depth: 0,
  matter: 'body' as const,
})

// 'あ' is a single UTF-16 code unit but encodes to 3 bytes in UTF-8, so it
// distinguishes byte-based accounting from character-count accounting.
const cjkChapter = (index: number, chars: number) => ({
  index,
  title: `Ch ${index}`,
  text: 'あ'.repeat(chars),
  blocks: [],
  depth: 0,
  matter: 'body' as const,
})

describe('batchChapters', () => {
  it('keeps small books in a single batch', () => {
    const batches = batchChapters([chapter(0, 100), chapter(1, 100)])
    expect(batches).toHaveLength(1)
    expect(batches[0]).toHaveLength(2)
  })

  it('splits when the cumulative size exceeds the limit', () => {
    const batches = batchChapters(
      [chapter(0, 600), chapter(1, 600), chapter(2, 600)],
      1000,
    )
    expect(batches).toHaveLength(3)
  })

  it('never drops or reorders chapters', () => {
    const input = Array.from({ length: 10 }, (_, i) => chapter(i, 400))
    const flat = batchChapters(input, 1000).flat()
    expect(flat.map((c) => c.index)).toEqual(input.map((c) => c.index))
  })

  it('returns nothing for an empty list', () => {
    expect(batchChapters([])).toEqual([])
  })

  it('counts chapter size by UTF-8 bytes, not character count, so CJK text batches differently than equivalent ASCII', () => {
    // Same character count (100) in each chapter, but ASCII is 1 byte per
    // character (200 bytes total) while CJK is 3 bytes per character (600
    // bytes total) here. A 500-byte cap keeps the ASCII pair in one batch
    // but forces the CJK pair to split.
    const asciiBatches = batchChapters([chapter(0, 100), chapter(1, 100)], 500)
    const cjkBatches = batchChapters([cjkChapter(0, 100), cjkChapter(1, 100)], 500)

    expect(asciiBatches).toHaveLength(1)
    expect(cjkBatches).toHaveLength(2)
  })

  it('throws naming the chapter when a single chapter exceeds the byte cap on its own, instead of emitting it as a lone batch', () => {
    expect(() => batchChapters([chapter(0, 100), chapter(1, 5000)], 1000)).toThrow(
      /Ch 1/,
    )
  })
})
