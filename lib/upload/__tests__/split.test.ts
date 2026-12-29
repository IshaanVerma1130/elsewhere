import { describe, it, expect } from 'vitest'
import { splitOversizedChapters } from '../split'
import { batchChapters } from '../client'
import type { ParsedChapter } from '@/lib/epub/parse'

// A dictionary is one file of several megabytes. Its chapter was refused
// whole ("is too large to upload on its own"), so the book could not be
// added at all. Cut into parts, the book uploads and its links still land.
function paragraphs(n: number, chars: number): Pick<ParsedChapter, 'text' | 'blocks'> {
  let text = ''
  const blocks: ParsedChapter['blocks'] = []
  for (let i = 0; i < n; i++) {
    if (text) text += '\n\n'
    const start = text.length
    text += `${i}`.padEnd(chars, 'x')
    blocks.push({ kind: 'p', start, end: text.length, marks: [] })
  }
  return { text, blocks }
}

describe('splitOversizedChapters', () => {
  it('cuts an oversize chapter so every part uploads, and retargets links into it', () => {
    const big: ParsedChapter = { index: 1, title: 'Abbreviations', depth: 0, matter: 'front', ...paragraphs(40, 100) }
    const before: ParsedChapter = { index: 0, title: 'Title', depth: 0, matter: 'body', text: 'hello', blocks: [{ kind: 'p', start: 0, end: 5, marks: [], links: [{ start: 0, end: 5, chapter: 1, at: big.blocks[30].start }] }] }
    const after: ParsedChapter = { index: 2, title: 'End', depth: 0, matter: 'body', text: 'bye', blocks: [] }

    const out = splitOversizedChapters([before, big, after], 1000)

    expect(() => batchChapters(out, 1000)).not.toThrow()
    expect(out.map((c) => c.index)).toEqual(out.map((_, i) => i))
    expect(out[out.length - 1].title).toBe('End')
    const link = out[0].blocks[0].links![0]
    const part = out[link.chapter!]
    expect(part.title).toContain('Abbreviations')
    // The link's place is the same paragraph it named in the whole chapter.
    expect(part.text.slice(link.at!, link.at! + 2)).toBe('30')
    expect(part.text.slice(part.blocks[0].start, part.blocks[0].end).length).toBe(100)
    // Judged front matter by its title, but megabytes of text is the book.
    expect(out.slice(1, -1).every((c) => c.matter === 'body')).toBe(true)
  })

  it('leaves a book with no oversize chapter untouched', () => {
    const small: ParsedChapter[] = [{ index: 0, title: 'A', depth: 0, matter: 'body', text: 'x', blocks: [] }]
    expect(splitOversizedChapters(small, 1000)).toBe(small)
  })
})
