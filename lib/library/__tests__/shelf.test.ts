import { describe, it, expect } from 'vitest'
import { parseLibraryParams, shelfView, tabOf, type ShelfBook } from '../shelf'

const b = (id: string, over: Partial<ShelfBook> = {}): ShelfBook => ({
  id, title: id, author: null, createdAt: '2026-01-01T00:00:00Z', finishedAt: null, readAt: null, ...over,
})

describe('the Library shelf', () => {
  it('sorts each book into one tab: finished wins, then started, else not started', () => {
    expect(tabOf(b('a', { finishedAt: '2026-02-01T00:00:00Z', readAt: '2026-02-01T00:00:00Z' }))).toBe('finished')
    expect(tabOf(b('b', { readAt: '2026-02-01T00:00:00Z' }))).toBe('reading')
    expect(tabOf(b('c'))).toBe('not-started')
  })

  it('opens on All, and sends a link to a dropped tab there too', () => {
    expect(parseLibraryParams(new URLSearchParams()).tab).toBe('all')
    expect(parseLibraryParams(new URLSearchParams('tab=reading')).tab).toBe('all')
    expect(parseLibraryParams(new URLSearchParams('tab=finished')).tab).toBe('finished')
  })

  it('narrows to the tab and the search, then sorts', () => {
    const books = [
      b('Emma', { author: 'Jane Austen', readAt: '2026-03-01T00:00:00Z' }),
      b('Persuasion', { author: 'Jane Austen', readAt: '2026-04-01T00:00:00Z' }),
      b('Dracula', { author: 'Bram Stoker', readAt: '2026-05-01T00:00:00Z', finishedAt: '2026-05-02T00:00:00Z' }),
    ]
    expect(shelfView(books, 'all', 'recent', 'austen').map((x) => x.id)).toEqual(['Persuasion', 'Emma'])
    expect(shelfView(books, 'finished', 'recent', '').map((x) => x.id)).toEqual(['Dracula'])
    expect(shelfView(books, 'all', 'title', '').map((x) => x.id)).toEqual(['Dracula', 'Emma', 'Persuasion'])
  })
})
