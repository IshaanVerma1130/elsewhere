import { describe, expect, it } from 'vitest'
import { parseChaptersBody } from '../validation'

describe("chapter blocks carry a PDF's printed pages", () => {
  it('keeps short labels and drops anything else, rather than refusing the book', () => {
    const [chapter] = parseChaptersBody({
      chapters: [{ index: 0, title: 'One', text: 'Some words.', blocks: [{ kind: 'p', start: 0, end: 11, marks: [], pages: ['12', 'xii', 7, 'a-very-long-label-indeed', ''] }] }],
    })
    expect(chapter.blocks[0].pages).toEqual(['12', 'xii'])
  })
})
