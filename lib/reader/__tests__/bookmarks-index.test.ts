import { describe, it, expect } from 'vitest'
import { bookmarksIndex } from '../bookmarks-index'
import type { ReaderChunk } from '@/components/reader/ReaderPane'

const chunk = (id: string, index: number, rawText: string): ReaderChunk => ({ id, chapterId: 'c', index, rawText })
const chunks = [chunk('a', 0, 'Call me Ishmael. Some years ago.'), chunk('b', 1, 'It was the best of times.')]
const starts = [{ startIndex: 0, chapterId: 'c', title: 'Loomings' }]
const at = (id: string, chunkId: string, start: number, createdAt = '2026-10-21T00:00:00Z') => ({ id, chunkId, start, createdAt })

describe('bookmarks index', () => {
  it('lists bookmarks in the order the book reads, not the order they were made', () => {
    // Made last, but earliest in the text: the list reads like the book.
    const rows = bookmarksIndex([at('late', 'b', 0, '2026-10-20'), at('mid', 'a', 17), at('first', 'a', 0)], chunks, starts)
    expect(rows.map((r) => r.id)).toEqual(['first', 'mid', 'late'])
  })

  it('shows the words from the bookmarked spot on, and skips a passage the reader no longer holds', () => {
    const rows = bookmarksIndex([at('x', 'a', 17), at('gone', 'zzz', 0)], chunks, starts)
    expect(rows).toHaveLength(1)
    expect(rows[0].excerpt).toBe('Some years ago.')
    expect(rows[0].chapterTitle).toBe('Loomings')
  })
})
