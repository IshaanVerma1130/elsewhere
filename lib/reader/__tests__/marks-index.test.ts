import { describe, it, expect } from 'vitest'
import { marksIndex, notesMarkdown, notesFilename } from '../marks-index'
import type { ReaderChunk, ReaderMark } from '@/components/reader/ReaderPane'

const chunks: ReaderChunk[] = [
  { id: 'k0', chapterId: 'c1', index: 0, rawText: 'The first passage here.' },
  { id: 'k1', chapterId: 'c1', index: 1, rawText: 'The second passage here.' },
  { id: 'k2', chapterId: 'c2', index: 2, rawText: 'The third passage here.' },
]
const starts = [
  { startIndex: 0, chapterId: 'c1', title: 'One' },
  { startIndex: 2, chapterId: 'c2', title: 'Two' },
]
const mark = (id: string, chunkId: string, start: number, end: number, note?: string): ReaderMark => ({
  id, chunkId, start, end, colour: 'yellow', style: 'highlight', note: note ?? null,
})

describe('finding the notes you made', () => {
  it('lists a mark made later but earlier in the book first', () => {
    // listMarks returns creation order. Re-reading your marks is re-reading
    // the book, so the book's order is the only one that makes sense.
    const rows = marksIndex([mark('late', 'k0', 4, 9), mark('early', 'k2', 4, 9)].reverse(), chunks, starts)
    expect(rows.map((r) => r.id)).toEqual(['late', 'early'])
    expect(rows[0].text).toBe('first')
    expect(rows[1].chapterTitle).toBe('Two')
  })

  it('lists one selection across a passage boundary as one note, not one per passage', () => {
    // A selection is stored as one row per chunk it touches, and the index
    // listed each row - so highlighting a long stretch came back as several
    // notes cut at boundaries the reader never sees.
    const rows = marksIndex(
      [mark('a', 'k0', 4, 23, 'why'), mark('b', 'k1', 0, 10), mark('c', 'k2', 4, 9)],
      chunks,
      starts,
    )
    expect(rows.map((r) => [r.id, r.text, r.note])).toEqual([
      ['a', 'first passage here. The second', 'why'],
      ['c', 'third', null],
    ])
  })

  it('writes Markdown a person would paste into their own notes', () => {
    const rows = marksIndex([mark('m', 'k1', 4, 10, 'why it matters')], chunks, starts)
    expect(notesMarkdown(rows, { title: 'Book', author: 'Author' })).toBe(
      '# Book — Author\n\n## One\n\n> second\n\nwhy it matters\n',
    )
  })

  it('names the file after the book, as the audio export does', () => {
    expect(notesFilename({ title: 'Book', author: 'Author' })).toBe('Book - Author-notes.md')
  })

  it('keeps a line that looks like Markdown as quoted text, not rendered', () => {
    // A numbered line became a list; a "---" or "_ _ _" scene break became
    // a rule or turned the line above into a heading; a line opening with a
    // fence swallowed the rest of the quote as code.
    const cases: [string, string][] = [
      ['1. The first reason it matters.', '> 1\\. The first reason it matters.'],
      ['---', '> \\---'],
      ['_ _ _', '> \\_ _ _'],
      ['```js', '> \\```js'],
      ['~~~', '> \\~~~'],
    ]
    for (const [text, quoted] of cases) {
      const rows = marksIndex(
        [mark('m', 'k0', 0, text.length)],
        [{ id: 'k0', chapterId: 'c1', index: 0, rawText: text }],
        starts,
      )
      expect(notesMarkdown(rows, { title: 'Book', author: 'Author' }), text).toContain(`${quoted}\n`)
    }
  })
})
