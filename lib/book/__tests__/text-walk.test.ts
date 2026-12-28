// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { cleanupText } from '@/lib/text/cleanup'
import type { WEl } from '@/lib/epub/html-to-text'
import { cleanSection, htmlBodyOf, partHtml } from '../clean'
import { indexChapter, walkSection } from '../text-walk'

/** The upload's half: clean a section, store it, walk the stored markup. */
function upload(source: string): { html: string; text: string } {
  const doc = new DOMParser().parseFromString(source, 'application/xhtml+xml')
  const { html, bodyClass } = cleanSection(htmlBodyOf(doc), {
    docKey: 'ch1.xhtml',
    imageKey: () => null,
    linkTarget: (href) => `book:ch1.xhtml${href}`,
    noteFor: () => 'A note.',
  })
  const stored = partHtml(html, bodyClass)
  const holder = document.createElement('div')
  holder.innerHTML = stored
  return { html: stored, text: cleanupText(walkSection(holder as unknown as WEl).text) }
}

describe('text walk', () => {
  it('gives the reader the offsets the upload chunked against', () => {
    // XHTML as foliate hands it over: self-closed elements, a note
    // reference, a citation cleanup deletes, a line break, a formula.
    const { html, text } = upload(`<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
      <body class="calibre"><h1 id="c1">Chapter   One</h1><div/>
      <p>He said<a href="#n1" epub:type="noteref">1</a> the  thing [12] and
         left.<br/>Then <i>this</i> &amp; that.</p>
      <p><math alttext="x squared"><mi>x</mi></math> is a formula.</p>
      <aside epub:type="footnote" id="n1"><p>A note.</p></aside></body></html>`)

    expect(text).toBe('Chapter One\n\nHe said the thing and left. Then this & that.\n\nx squared is a formula.')

    // The reader's half: the stored markup set into the page, walked again.
    const column = document.createElement('div')
    column.innerHTML = html
    const index = indexChapter(column)
    expect(index.text).toBe(text)

    for (const word of ['Chapter One', 'thing', 'left.', 'this', '& that.', 'is a formula.']) {
      const at = text.indexOf(word)
      expect(index.rangeFor(at, at + word.length)?.toString().replace(/\s+/g, ' ')).toBe(word)
    }
    // A point in the page (a tap) answers the offset of the word under it.
    const italic = column.querySelector('i')!.firstChild!
    expect(index.offsetAt(italic, 0)).toBe(text.indexOf('this'))
  })

  it('answers the offset of a click on a link inside a table', () => {
    // A contents page set as a table: the walk read the table as one block,
    // so the text node under a click on "CHAPTER II." had no offset, the
    // link lookup found nothing, and the click did nothing.
    const column = document.createElement('div')
    column.innerHTML =
      '<h1>Contents</h1><table><tr><td><a href="book:c1">CHAPTER I.</a></td><td>Down</td></tr>' +
      '<tr><td><a href="book:c2">CHAPTER II.</a></td><td>Pool</td></tr></table>'
    const index = indexChapter(column)
    const link = column.querySelectorAll('a')[1].firstChild!
    expect(index.offsetAt(link, 3)).toBe(index.text.indexOf('CHAPTER II.') + 3)
  })

  it('stores what a formula says on the formula, so the reader walks the words the upload chunked', () => {
    // Read from its symbols the quadratic formula was narrated "x equals b
    // plus or minus b two four a c two a". The reading now comes from the
    // MathML's structure, once, at upload; the walk only reads the stored
    // attribute, which is what keeps a book stored before this on the words
    // its audio was made from.
    const quadratic =
      '<math xmlns="http://www.w3.org/1998/Math/MathML" display="block"><mrow><mi>x</mi><mo>=</mo><mfrac>' +
      '<mrow><mo>-</mo><mi>b</mi><mo>&#177;</mo><msqrt><mrow><msup><mi>b</mi><mn>2</mn></msup><mo>-</mo><mn>4</mn><mi>a</mi><mi>c</mi></mrow></msqrt></mrow>' +
      '<mrow><mn>2</mn><mi>a</mi></mrow></mfrac></mrow></math>'
    const { html, text } = upload(
      `<html xmlns="http://www.w3.org/1999/xhtml"><body><p>The solutions are:</p>${quadratic}<p>Then <math xmlns="http://www.w3.org/1998/Math/MathML" alttext="x squared"><msup><mi>x</mi><mn>2</mn></msup></math> and <math xmlns="http://www.w3.org/1998/Math/MathML" alttext="x^{3}"><msup><mi>x</mi><mn>3</mn></msup></math>.</p></body></html>`,
    )
    expect(text.replaceAll('\u2060', '')).toContain('x equals the fraction with numerator negative b plus or minus the square root of b squared minus 4 a c, and denominator 2 a')
    // The book's own words win; TeX left in alttext by a converter is not words.
    expect(text).toContain('Then x squared and x cubed')

    const reader = document.createElement('div')
    reader.innerHTML = html
    expect(indexChapter(reader).text).toBe(text)

    const before = document.createElement('div')
    before.innerHTML = html.replace(/ alttext="[^"]*"/g, '')
    expect(cleanupText(walkSection(before as unknown as WEl).text)).toContain('x = - b ± b 2 - 4 a c 2 a')
  })
})
