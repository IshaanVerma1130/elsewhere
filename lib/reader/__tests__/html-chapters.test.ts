// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { indexChapter } from '@/lib/book/text-walk'
import { htmlPointToChunk, htmlRangesFromSelection, registerHtmlChapter } from '../html-chapters'

let unregister = () => {}
afterEach(() => unregister())

/** A chapter in its own markup, cut into two passages the way the chunker would. */
function chapter() {
  const root = document.createElement('section')
  root.innerHTML = '<section class="book-part"><h1>One</h1><p>First <i>words</i> here.</p><p>Second line.</p></section>'
  document.body.append(root)
  const index = indexChapter(root)
  // "One\n\nFirst words here.\n\nSecond line."
  const split = index.text.indexOf('Second')
  unregister = registerHtmlChapter({
    chapterId: 'c1',
    root,
    index,
    chunks: [
      { id: 'a', index: 0, charStart: 0, charEnd: split - 2 },
      { id: 'b', index: 1, charStart: split, charEnd: index.text.length },
    ],
  })
  return root
}

describe('markup chapters', () => {
  it('stores a selection across two passages as one range in each', () => {
    const root = chapter()
    const first = root.querySelector('i')!
    const range = document.createRange()
    range.setStart(first.firstChild!, 0) // "words"
    range.setEnd(root.querySelectorAll('p')[1].firstChild!, 6) // "Second"
    expect(htmlRangesFromSelection(range)).toEqual([
      { chunkId: 'a', start: 'One\n\nFirst '.length, end: 'One\n\nFirst words here.'.length },
      { chunkId: 'b', start: 0, end: 6 },
    ])
  })

  it('finds the passage and the offset under a tap', () => {
    const root = chapter()
    const second = root.querySelectorAll('p')[1].firstChild!
    expect(htmlPointToChunk(second, 7)).toMatchObject({ chunk: { id: 'b' }, offset: 7 })
  })
})
