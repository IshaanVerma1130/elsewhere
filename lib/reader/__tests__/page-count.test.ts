import { describe, expect, it } from 'vitest'
import { pageIndicator, placeOfLabel, placeOfPage, printedPages, type OutlineChapter } from '../page-count'

const book: OutlineChapter[] = [
  { id: 'a', index: 0, title: 'One', chars: 2200, headings: [] },
  { id: 'b', index: 1, title: 'Two', chars: 4000, headings: [{ at: 0, text: 'Two' }, { at: 2000, text: 'Later' }] },
  { id: 'c', index: 2, title: 'Three', chars: 900, headings: [] },
]

describe('page indicator', () => {
  it('counts the laid-out chapter exactly and estimates the rest from the page size', () => {
    // 1000 characters a page: One (2,200) starts three pages, a part page counted whole, Three is 1; Two, on screen, is laid out at 5.
    expect(pageIndicator(book, { chapterId: 'b', page: 2, pages: 5 }, 1000)).toEqual({ page: 5, total: 9 })
  })

  it('takes the scrubber to the chapter and the heading under the thumb', () => {
    // Pages 4-7 are Two (four estimated pages); page 6 is halfway in, past "Later".
    expect(placeOfPage(book, 6, 1000)).toEqual({ chapter: book[1], at: 2000, heading: 'Later' })
  })
})

describe('go to printed page', () => {
  const pdf: OutlineChapter[] = [
    { ...book[0], pages: [{ label: 'xii', at: 0 }, { label: '1', at: 900 }] },
    { ...book[1], pages: [{ label: 'A-3', at: 40 }] },
  ]

  it('finds a page by what a reader types: case, a "p." and the dots a label cannot hold do not matter', () => {
    expect(placeOfLabel(pdf, 'XII')).toEqual({ chapter: pdf[0], at: 0 })
    expect(placeOfLabel(pdf, ' p. 1 ')).toEqual({ chapter: pdf[0], at: 900 })
    expect(placeOfLabel(pdf, 'a.3')).toEqual({ chapter: pdf[1], at: 40 })
    expect(placeOfLabel(pdf, '99')).toBeNull()
  })

  it('reads a chapter\'s pages from its blocks, and nothing for a book without', () => {
    expect(printedPages([{ start: 0 }, { start: 30, pages: ['7', '8'] }])).toEqual({ pages: [{ label: '7', at: 30 }, { label: '8', at: 30 }] })
    expect(printedPages([{ start: 0 }])).toEqual({})
  })
})
