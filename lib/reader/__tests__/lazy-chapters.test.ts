import { describe, expect, it } from 'vitest'
import { chaptersShipped } from '../lazy-chapters'

describe('which chapters the book page ships whole', () => {
  // The page shipped every chapter, so a 768-passage book was 2.9 MB and the
  // reader could not hydrate until all of it arrived. The rule: the saved
  // chapter and its neighbours, plus what must be whole for another reason.
  const order = ['a', 'b', 'c', 'd', 'e', 'f', 'g']
  const chars = (over: Record<string, number> = {}) =>
    new Map(order.map((id) => [id, 5000] as const).map(([id, n]) => [id, over[id] ?? n]))

  it('holds the saved chapter and its neighbours, any marked chapter, and chapters with no text', () => {
    const shipped = chaptersShipped({
      order,
      chapterChars: chars({ g: 0 }),
      savedChapterId: 'c',
      markedChapterIds: ['f'],
    })
    expect([...shipped].sort()).toEqual(['b', 'c', 'd', 'f', 'g'])
  })

  it('opens a book with no saved place on its first chapter', () => {
    const shipped = chaptersShipped({ order, chapterChars: chars(), savedChapterId: null, markedChapterIds: [] })
    expect([...shipped].sort()).toEqual(['a', 'b'])
  })
})
