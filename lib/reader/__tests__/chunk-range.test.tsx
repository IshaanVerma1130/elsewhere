import { describe, it, expect } from 'vitest'
import { chunkRange, chunkOffsetAt, chunkPlaceAt } from '../chunk-range'

describe('chunkRange', () => {
  it('maps chunk characters onto the DOM across pieces and nested run spans', () => {
    // A chunk spanning two paragraphs is two pieces, the second beginning at
    // offset 40, and each piece's text is split into runs by marks and the
    // narrated sentence. Counting characters from the first piece, or
    // ignoring the run spans, lands the range on the wrong words.
    const raw = 'First paragraph of the chunk, ends here.\nSecond paragraph carries on to its end.'
    const root = document.createElement('div')
    root.innerHTML =
      `<span data-chunk-id="c1" data-chunk-offset="0">${raw.slice(0, 40)}</span>` +
      `<span data-chunk-id="c1" data-chunk-offset="40">` +
      `<span>${raw.slice(40, 44)}</span><em>${raw.slice(44, 50)}</em><span>${raw.slice(50)}</span></span>`

    expect(chunkRange(root, 'c1', 45, 52)!.toString()).toBe(raw.slice(45, 52))
    // And back: a click lands on a (text node, offset) inside the second
    // piece's nested runs, and must come out as that character's place in
    // the piece - the seek goes to the word under the pointer, not the
    // paragraph's first word.
    const piece = root.children[1]
    const at = chunkRange(root, 'c1', 47, 48)!
    expect(chunkOffsetAt(piece, at.startContainer, at.startOffset)).toBe(47 - 40)
    const later = chunkRange(root, 'c1', 52, 53)!
    expect(chunkOffsetAt(piece, later.startContainer, later.startOffset)).toBe(52 - 40)
    expect(chunkOffsetAt(root.children[0], at.startContainer, at.startOffset)).toBeNull()
    // Not rendered: past the chunk, and a chunk that is not on the page.
    expect(chunkRange(root, 'c1', 500, 510)).toBeNull()
    expect(chunkRange(root, 'other', 0, 4)).toBeNull()
  })
})

describe('chunkPlaceAt', () => {
  it('names the passage character under a click inside a mark, not the mark\'s start', () => {
    // BUG: tapping a word inside a highlight opened the mark's popover, and
    // its play button seeked to the mark's FIRST word. The tap's own place
    // was thrown away. A click lands on a text node inside the mark's span.
    const root = document.createElement('div')
    root.innerHTML =
      `<span data-chunk-id="c1" data-chunk-offset="40">before <mark data-mark="m1">one two three</mark> after</span>`
    const text = root.querySelector('mark')!.firstChild!
    expect(chunkPlaceAt(text, 4)).toEqual({ chunkId: 'c1', start: 40 + 'before '.length + 4 })
    expect(chunkPlaceAt(document.createTextNode('x'), 0)).toBeNull()
  })
})
