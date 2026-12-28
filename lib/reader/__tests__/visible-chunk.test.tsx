import { describe, it, expect, afterEach } from 'vitest'
import { bookmarksOnPage, visibleChunks } from '../visible-chunk'
import { registerHtmlChapter } from '../html-chapters'
import type { TextIndex } from '@/lib/book/text-walk'

const rect = (left: number, top: number, right: number, bottom: number) =>
  ({ left, top, right, bottom, width: right - left, height: bottom - top, x: left, y: top }) as DOMRect

function piece(index: number, box: DOMRect) {
  const el = document.createElement('p')
  el.dataset.chunkIndex = String(index)
  el.getBoundingClientRect = () => box
  document.body.appendChild(el)
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('which passages are showing', () => {
  it('ignores the last passage of the spread before, though it ends inside the window', () => {
    // Regression: Pages clips to its own box, but the test was against the
    // window. With a 112px side margin and a 64px gutter, the spread before
    // ends at x=48 - inside the window, outside the box - so its last
    // paragraph was taken as the first one showing, and a bookmark made on
    // the spread opened a page earlier.
    const pages = document.createElement('div')
    pages.setAttribute('data-pages', '')
    pages.getBoundingClientRect = () => rect(112, 88, 1000, 700)
    document.body.appendChild(pages)
    piece(6, rect(-400, 300, 48, 340)) // before the spread: clipped
    piece(7, rect(112, 90, 500, 130)) // top of the spread
    piece(8, rect(560, 90, 990, 130)) // its right column
    piece(9, rect(1064, 90, 1500, 130)) // after the spread: clipped
    expect(visibleChunks()).toMatchObject({ first: 7, last: 8 })
  })

  it('points at the line showing when a passage began on the spread before', () => {
    // Regression: a stored passage can hold several paragraphs, the first on
    // the spread before. The caret was asked for at the top of the window,
    // above Pages' box, found nothing, and the bookmark fell back to the
    // passage's start - the page before. The point must sit on the line that
    // is inside the box.
    const pages = document.createElement('div')
    pages.setAttribute('data-pages', '')
    pages.getBoundingClientRect = () => rect(112, 88, 1000, 700)
    document.body.appendChild(pages)
    const root = document.createElement('section')
    root.getBoundingClientRect = () => rect(-800, 88, 1000, 700)
    const lines = [rect(-300, 600, 48, 640), rect(112, 90, 500, 130)]
    const index = { rangeFor: () => ({ getClientRects: () => lines }) } as unknown as TextIndex
    const off = registerHtmlChapter({ chapterId: 'c', root, index, chunks: [{ id: 'k', index: 7, charStart: 0, charEnd: 900 }] })
    const shown = visibleChunks()
    off()
    expect(shown?.first).toBe(7)
    expect(shown!.at.x).toBeGreaterThanOrEqual(112)
    expect(shown!.at.y).toBeGreaterThanOrEqual(90)
    expect(shown!.at.y).toBeLessThanOrEqual(130)
  })

  it('puts a bookmark on the spread its word is on, not on every spread its passage runs over', () => {
    // Regression: the bookmark icon asked whether the passage was showing, so
    // a passage running across two spreads filled the icon on both, and
    // pressing it on the earlier one took away the bookmark made on the
    // later one.
    const pages = document.createElement('div')
    pages.setAttribute('data-pages', '')
    pages.getBoundingClientRect = () => rect(112, 88, 1000, 700)
    document.body.appendChild(pages)
    const root = document.createElement('section')
    root.getBoundingClientRect = () => rect(-800, 88, 1000, 700)
    const before = [rect(-300, 600, 48, 640)]
    const here = [rect(112, 90, 500, 130)]
    const index = {
      rangeFor: (from: number) => ({ getClientRects: () => (from < 500 ? before : here) }),
    } as unknown as TextIndex
    const off = registerHtmlChapter({ chapterId: 'c', root, index, chunks: [{ id: 'k', index: 7, charStart: 0, charEnd: 900 }] })
    const at = (id: string, start: number) => ({ id, chunkId: 'k', start, createdAt: '' })
    const marked = bookmarksOnPage([at('early', 0), at('late', 600)]).map((b) => b.id)
    off()
    expect(marked).toEqual(['late'])
  })
})
