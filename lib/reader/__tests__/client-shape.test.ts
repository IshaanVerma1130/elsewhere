import { describe, expect, it } from 'vitest'
import type { Chapter, Chunk } from '@/lib/db/schema'
import { toContentsChapter, toReaderChapter, toReaderChunk } from '../client-shape'

describe('what the book page sends to the reader', () => {
  // The book page passed database rows where ReaderChunk and ReaderChapter
  // were declared. Rows satisfy those types structurally, so every other
  // column was serialized into the page too: 5.4 MB for a 1341-chunk book,
  // 621 KB of it normalizedText the reader never reads.
  it('carries only the declared fields, not the rest of the row', () => {
    const chunk = {
      id: 'c1', bookId: 'b1', chapterId: 'ch1', index: 0, rawText: 'Hello.', normalizedText: 'Hello.',
      wordCount: 1, charStart: 0, charEnd: 6, sentenceOffsets: [{ start: 0, end: 6 }],
      status: 'pending', attempts: 0, errorMessage: null, normalizerId: null, narrated: true,
    } as Chunk
    expect(Object.keys(toReaderChunk(chunk)).sort()).toEqual(
      ['chapterId', 'charEnd', 'charStart', 'id', 'index', 'rawText', 'sentenceOffsets'],
    )

    const chapter = {
      id: 'ch1', bookId: 'b1', index: 0, title: 'One', charStart: 0, charEnd: 6, depth: 0,
      blocks: [{ kind: 'p', start: 0, end: 6, marks: [] }], matter: 'body', html: '<p>Hello.</p>',
    } as Chapter
    expect(Object.keys(toReaderChapter(chapter)).sort()).toEqual(['depth', 'html', 'id', 'index', 'matter', 'title'])
    expect(toContentsChapter(chapter)).not.toHaveProperty('html')
  })
})
