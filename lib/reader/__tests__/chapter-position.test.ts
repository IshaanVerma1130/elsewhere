import { describe, it, expect } from 'vitest'
import { chapterAt, chapterAtLine, type ChapterStart } from '../chapter-position'

// Real shape: the body starts at 27 because the 27 chunks before it are the
// cover, the copyright page and the contents.
const starts: ChapterStart[] = [
  { startIndex: 27, chapterId: 'pref', title: 'PREFACE' },
  { startIndex: 33, chapterId: 'c1', title: '1. Trading' },
  { startIndex: 54, chapterId: 'c2', title: '2. Psychology' },
]

describe('chapterAt', () => {
  it('names the chapter a position falls inside', () => {
    expect(chapterAt(starts, 33)?.chapterId).toBe('c1')
    expect(chapterAt(starts, 40)?.chapterId).toBe('c1')
    expect(chapterAt(starts, 53)?.chapterId).toBe('c1')
    expect(chapterAt(starts, 54)?.chapterId).toBe('c2')
    expect(chapterAt(starts, 9999)?.chapterId).toBe('c2')
  })

  it('answers with the first chapter below the first start', () => {
    // Index 0 is a real saved position and the default for a book never
    // opened, and it sits in front matter, which is numbered but never
    // narrated. Answering null would leave the head blank and the sidebar
    // unmarked on first load.
    expect(chapterAt(starts, 0)?.chapterId).toBe('pref')
    expect(chapterAt(starts, 26)?.chapterId).toBe('pref')
  })

  it('has nothing to say about a book with no chapters', () => {
    expect(chapterAt([], 5)).toBeNull()
  })
})

describe('chapterAtLine', () => {
  it('names the last chapter whose top has reached the line, and the first above them all', () => {
    // Above the first chapter is the opening of the book (front matter, the
    // narration strip), which belongs to no chapter but sits before the first.
    const sections = [
      { chapterId: 'pref', top: 100 },
      { chapterId: 'c1', top: 900 },
      { chapterId: 'c2', top: 5000 },
    ]
    expect(chapterAtLine(sections, 288)).toBe('pref')
    expect(chapterAtLine(sections, 900)).toBe('c1')
    expect(chapterAtLine(sections, 4999)).toBe('c1')
    expect(chapterAtLine(sections, 50)).toBe('pref')
    expect(chapterAtLine([], 50)).toBeNull()
  })
})
