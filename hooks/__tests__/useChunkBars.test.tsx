import { describe, it, expect } from 'vitest'
import { renderHook } from '@testing-library/react'
import { useChunkBars } from '../useChunkBars'

/** jsdom lays nothing out, so each box is given the left edge it has in a browser. */
function at(el: Element, left: number) {
  el.getBoundingClientRect = () =>
    ({ left, right: left + 100, top: 0, bottom: 20, width: 100, height: 20, x: left, y: 0 }) as DOMRect
}

describe('useChunkBars', () => {
  it('puts a list item’s bar in the margin, not on its number', () => {
    // The bar used to be placed against the piece's offsetParent. Inside a
    // list that is the <li>, which starts 24px in from the column (the
    // list's pl-6, with the "1." marker hanging outside it), so every bar
    // in a list landed on the numbers instead of in the margin.
    const article = document.createElement('article')
    const li = document.createElement('li')
    const piece = document.createElement('span')
    piece.setAttribute('data-chunk-id', 'c1')
    const bar = document.createElement('span')
    bar.setAttribute('data-chunk-bar', '')
    piece.appendChild(bar)
    li.appendChild(piece)
    article.appendChild(li)
    document.body.appendChild(article)

    at(article, 100)
    at(li, 124)
    at(piece, 128)
    at(bar, 128)
    Object.defineProperty(piece, 'offsetParent', { value: li, configurable: true })

    renderHook(() => useChunkBars({ current: article }, 'x'))

    // Column left (100) - piece left (128) - the 20px gutter.
    expect(bar.style.left).toBe('-48px')
    article.remove()
  })

  it('puts the bar of a passage that starts mid-line in the margin, not through the text', () => {
    // An absolutely placed child of a wrapped inline box is offset from the
    // box's FIRST line fragment, but `left` was measured from the union of
    // all its lines - which starts at the margin. A passage beginning after
    // "...to be shot." drew its bar as a grey line down the middle of the
    // paragraph.
    const article = document.createElement('article')
    const piece = document.createElement('span')
    piece.setAttribute('data-chunk-id', 'c1')
    const bar = document.createElement('span')
    bar.setAttribute('data-chunk-bar', '')
    piece.appendChild(bar)
    article.appendChild(piece)
    document.body.appendChild(article)

    at(article, 100)
    at(piece, 100)
    at(bar, 580)
    const line = (left: number) => ({ left, right: left + 100, top: 0, bottom: 20, width: 100, height: 20 }) as DOMRect
    piece.getClientRects = () => Object.assign([line(600), line(100)], { item: () => null }) as unknown as DOMRectList

    renderHook(() => useChunkBars({ current: article }, 'x'))

    // Column left (100) - first line's left (600) - the 20px gutter.
    expect(bar.style.left).toBe('-520px')
    article.remove()
  })
})
