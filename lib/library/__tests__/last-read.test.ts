import { describe, it, expect } from 'vitest'
import { lastRead } from '../last-read'

const at = (iso: string, chunkIndex = 3) => ({ chapterTitle: null, remainingMs: null, chunkIndex, updatedAt: new Date(iso) })

describe('lastRead', () => {
  it('picks the book saved most recently, not the first on the shelf, and never a finished one', () => {
    const books = [
      { id: 'first-added', finishedAt: null },
      { id: 'reading-now', finishedAt: null },
      { id: 'just-finished', finishedAt: new Date('2026-10-12T09:00:00Z') },
      { id: 'never-opened', finishedAt: null },
    ]
    const positions = new Map([
      ['first-added', at('2026-10-01T10:00:00Z')],
      ['reading-now', at('2026-10-11T21:00:00Z')],
      ['just-finished', at('2026-10-12T09:00:00Z')],
    ])
    expect(lastRead(books, positions)?.book.id).toBe('reading-now')
    expect(lastRead([books[3]], positions)).toBeNull()
  })
})
