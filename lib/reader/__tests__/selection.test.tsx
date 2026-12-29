import { describe, it, expect } from 'vitest'
import { rangesFromSelection } from '../selection'

/** Two pieces of one chunk, then a piece of the next - the real shape. */
function page() {
  const root = document.createElement('div')
  root.innerHTML = [
    '<p><span data-chunk-id="a" data-chunk-offset="0">The quick brown fox </span></p>',
    '<p><span data-chunk-id="a" data-chunk-offset="20">jumped over it.</span></p>',
    '<p><span data-chunk-id="b" data-chunk-offset="0">Then it rained.</span></p>',
  ].join('')
  document.body.append(root)
  return root
}

/** A range over characters [from, to) of the nth piece's text node. */
function within(root: HTMLElement, piece: number, from: number, to: number) {
  const node = root.querySelectorAll('[data-chunk-id]')[piece].firstChild!
  const r = document.createRange()
  r.setStart(node, from)
  r.setEnd(node, to)
  return r
}

describe('turning a selection into chunk offsets', () => {
  it('reads the offset off the piece, not from the first span', () => {
    // The piece beginning at 20 must report 20+n. Counting from the
    // first span of the chunk would put every mark in a multi-paragraph
    // chunk in the wrong place.
    const root = page()
    expect(rangesFromSelection(root, within(root, 1, 0, 6))).toEqual([
      { chunkId: 'a', start: 20, end: 26 },
    ])
  })

  it('splits a selection that crosses a chunk boundary', () => {
    // Marking a sentence that straddles a boundary is still marking one
    // sentence; it has to survive as the two halves it occupies.
    const root = page()
    const r = document.createRange()
    const pieces = root.querySelectorAll('[data-chunk-id]')
    r.setStart(pieces[1].firstChild!, 7)
    r.setEnd(pieces[2].firstChild!, 4)

    expect(rangesFromSelection(root, r)).toEqual([
      { chunkId: 'a', start: 27, end: 35 },
      { chunkId: 'b', start: 0, end: 4 },
    ])
  })

  it('has nothing to say about an empty selection', () => {
    const root = page()
    expect(rangesFromSelection(root, within(root, 0, 3, 3))).toEqual([])
  })
})
