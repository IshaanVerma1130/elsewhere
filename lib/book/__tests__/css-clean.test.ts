import { describe, expect, it } from 'vitest'
import { cleanBookCss } from '../css-clean'

describe('cleanBookCss', () => {
  it("keeps a book's structure and drops what the reader's theme owns", () => {
    const css = cleanBookCss([
      `@import url(fonts.css);
       @font-face { font-family: Book; src: url(book.ttf) }
       body.calibre { color: #000; background: white; font-family: Georgia; margin: 5%; text-align: justify }
       h1 { font-size: 1.5em; text-align: center; font-family: Georgia, serif; color: navy !important }
       p.indent { text-indent: 18pt; font-size: 12px; margin: 0 }
       .sc { font-variant: small-caps }
       td { border: 1px solid #333 }
       body p.poem { margin-left: 2em }`,
    ])
    expect(css).toBe(
      [
        '.book-html h1 { font-size: 1.5em; text-align: center }',
        '.book-html p.indent { text-indent: 1.5em; margin: 0 }',
        '.book-html .sc { font-variant: small-caps }',
        '.book-html td { border: 1px solid }',
        '.book-html .book-part p.poem { margin-left: 2em }',
      ].join('\n'),
    )
  })
})
