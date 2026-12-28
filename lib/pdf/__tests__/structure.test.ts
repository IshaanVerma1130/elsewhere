import { describe, expect, it } from 'vitest'
import { styleOfFont } from '../fonts'
import { joinParagraphs, paragraphsOf, withMeaningfulMono, type PageModel, type Paragraph, type Run } from '../layout'
import { elementsOf, levelsOf } from '../structure'
import { htmlOf } from '../html'
import { imageBoxes } from '../figures'

const run = (str: string, x: number, y: number, extra: Partial<Run> = {}): Run => ({ str, x, y, w: str.length * 5, h: 10, ...extra })
const page = (runs: Run[]): PageModel => ({ width: 600, height: 800, runs })
/** A page through the whole of it: layout, structure, markup. */
const markup = (pages: PageModel[]) => {
  const paragraphs = pages.map(paragraphsOf)
  // Pictures are keyed as the extractor keys them: by page, counted through the book.
  let figures = 0
  paragraphs.forEach((list, i) => list.forEach((p) => p.figure && (p.figure.key = `pdf-p${i + 1}-f${(figures += 1)}`)))
  const levels = levelsOf(paragraphs.flat())
  return htmlOf(elementsOf(joinParagraphs(paragraphs.flat()), levels))
}
const prose = (n: number, y: number) => run(`Line ${n} of the body runs on at the size of the prose.`, 50, y)

describe('PDF structure', () => {
  it('reads weight and slant from a font name, and takes neither from a maths face or a symbol font', () => {
    expect(styleOfFont('ABCDEF+Arial-BoldItalicMT')).toEqual({ bold: true, italic: true })
    expect(styleOfFont('MSUTHQ+WarnockPro-LightIt')).toEqual({ italic: true })
    expect(styleOfFont('ZGXUOU+NimbusRomNo9L-Medi')).toEqual({ bold: true })
    // Maths italic: every variable in a paper is not being emphasised.
    expect(styleOfFont('NDUYBM+CMMI10')).toEqual({ math: true })
    expect(styleOfFont('QWERTY+LMMathItalic10-Regular')).toEqual({ math: true })
    // A font of arrows has glyphs of one width; it is not code. A font with no name is believed.
    expect(styleOfFont('VBHNBI+TnQ', 'monospace')).toEqual({})
    expect(styleOfFont(undefined, 'monospace')).toEqual({ mono: true })
  })

  it('makes headings of larger type by rank and of a short bold line, and leaves a bold sentence as prose', () => {
    const html = markup([
      page([
        run('The Title', 50, 60, { h: 24, w: 200 }),
        run('A Section', 50, 110, { h: 14, w: 120 }),
        prose(1, 140),
        prose(2, 152),
        run('A bold head', 50, 190, { bold: true }),
        prose(3, 214),
        prose(4, 226),
        run('A whole sentence in bold is still a sentence.', 50, 260, { bold: true }),
        prose(5, 284),
      ]),
    ])
    expect(html).toContain('<h1>The Title</h1><h2>A Section</h2>')
    expect(html).toContain('<h3>A bold head</h3>')
    expect(html).toContain('<p><strong>A whole sentence in bold is still a sentence.</strong></p>')
  })

  it('makes a list of bullets, and of numbers only when they count from one', () => {
    const html = markup([
      page([
        run('•', 50, 100),
        run('first of the bullets', 70, 100),
        run('•', 50, 112),
        run('second of the bullets', 70, 112),
        // At the pitch of the lines around them: no space sets one item from the next.
        run('1. the first step is taken', 50, 150),
        run('and runs to a second line', 62, 162),
        run('2. the second follows it', 50, 174),
        run('A paragraph of prose comes after the list and ends it.', 50, 210),
        run('3. Results of the year 2019 were poor.', 50, 246),
      ]),
    ])
    expect(html).toContain('<ul><li>first of the bullets</li><li>second of the bullets</li></ul>')
    expect(html).toContain('<ol><li>the first step is taken and runs to a second line</li><li>the second follows it</li></ol>')
    expect(html).toContain('<p>3. Results of the year 2019 were poor.</p>')
  })

  it('sets a subscript and a superscript beside their line, and writes only web links, with every word escaped', () => {
    const html = markup([
      page([
        run('Let r', 50, 100),
        run('i', 76, 102.5, { h: 7, w: 3 }),
        run(' rise to x', 80, 100),
        run('2', 131, 96, { h: 7, w: 4 }),
        run(' where a < b & c, see', 136, 100),
        run(' the site', 245, 100, { href: 'https://example.org/a?b=1&c=2' }),
        run(' or the script.', 292, 100, { href: 'javascript:alert(1)' }),
      ]),
    ])
    expect(html).toBe(
      '<p>Let r<sub>i</sub> rise to x<sup>2</sup> where a &lt; b &amp; c, see <a href="https://example.org/a?b=1&amp;c=2">the site</a> or the script.</p>',
    )
  })

  it('keeps a listing line for line with its indents, apart from the prose around it', () => {
    const code = (s: string, x: number, y: number) => run(s, x, y, { mono: true })
    const html = markup([page([prose(1, 100), code('for word in arr', 50, 124), code('println(word)', 70, 136), code('end', 50, 148), prose(2, 172)])])
    expect(html).toContain('<pre><code>for word in arr\n    println(word)\nend</code></pre>')
    expect(html).toContain('<p>Line 2 of the body')
  })

  it('gives a footnote to the marker that cites it, and joins the sentence the page broke over it', () => {
    const html = markup([
      page([
        run('The claim is made here', 50, 100),
        run('1', 161, 96, { h: 7, w: 4 }),
        run('and then the page breaks the sen-', 50, 112),
        run('1', 50, 700, { h: 6, w: 3 }),
        run('A note of some words that explains the point.', 56, 702, { h: 8, w: 180 }),
      ]),
      page([run('tence in two, which is mended.', 50, 100)]),
    ])
    expect(html).toBe(
      '<p>The claim is made here<a data-ew-note="A note of some words that explains the point."><sup>1</sup></a> and then the page breaks the sentence in two, which is mended.</p>',
    )
  })

  it('leaves the numbers under a chart as text: small type at a column’s foot is a footnote only if cited, and only if it is words', () => {
    // Two textbooks had sixty "footnotes" each that were the scales of their
    // charts. Here the scale even opens with a number the text raises (m²).
    const html = markup([
      page([
        run('The area is given in m', 50, 100),
        run('2', 161, 96, { h: 7, w: 4 }),
        run('and plotted against the hours below.', 50, 112),
        run('2', 50, 700, { h: 7, w: 4 }),
        run('4 6 8 Time in hours', 70, 700, { h: 7, w: 80 }),
      ]),
    ])
    expect(html).not.toContain('data-ew-note')
    expect(html).toContain('2 4 6 8 Time in hours')
  })

  it('keeps a numbered line set in the size of the prose: a footnote is in smaller type', () => {
    // The page raises a "1" and its last line opens with one, but that line
    // is the text's own size: an item of the text, not a note to it.
    const html = markup([
      page([
        run('Two steps are needed', 50, 100),
        run('1', 151, 96, { h: 7, w: 4 }),
        run('and both are set out below in full.', 50, 112),
        run('1', 50, 700),
        run('First weigh the sample on the balance.', 62, 700),
      ]),
    ])
    expect(html).not.toContain('data-ew-note')
    expect(html).toContain('First weigh the sample on the balance.</')
  })

  it('finds a picture where the page’s drawing puts it: strips made one, a page-wide scan and an ornament left out', () => {
    const OPS = { save: 1, restore: 2, transform: 3, paintImageXObject: 4, paintFormXObjectBegin: 5, paintFormXObjectEnd: 6 }
    const paint = (matrix: number[]) => [
      [OPS.save, null],
      [OPS.transform, matrix],
      [OPS.paintImageXObject, ['img', 1, 1]],
      [OPS.restore, null],
    ]
    // A page 600 by 800, y up as a PDF has it. One picture in two strips at
    // x 50-250, y 500-600; a scan across the whole page; a 10-point ornament.
    const list = [...paint([200, 0, 0, 50, 50, 550]), ...paint([200, 0, 0, 50, 50, 500]), ...paint([600, 0, 0, 800, 0, 0]), ...paint([10, 0, 0, 10, 300, 300])]
    const ops = { fnArray: list.map(([fn]) => fn as number), argsArray: list.map(([, args]) => args) }
    expect(imageBoxes(ops, OPS, [1, 0, 0, -1, 0, 800], { width: 600, height: 800 })).toEqual({
      boxes: [{ x0: 50, y0: 200, x1: 250, y1: 300 }],
      backdrop: true,
      shapes: [],
    })
  })

  it('sets a picture with its caption, drops the labels drawn on it, and joins the sentence it interrupted', () => {
    // A two-column paper lost a sentence here: the right column opened with
    // a chart, and the chart's labels came between "The" and "highest".
    const left = ['The left column sets out the results in', 'four lines of ordinary prose, and then', 'it stops in the middle of a sentence at', 'the foot of the column. The']
    const right = ['highest rates occur for the panels at', 'the shorter windows, as the chart that', 'heads this column has already shown.']
    const html = markup([
      {
        width: 600,
        height: 800,
        images: [{ x0: 310, y0: 90, x1: 550, y1: 200 }],
        runs: [
          ...left.map((s, i) => run(s, 50, 100 + i * 12)),
          run('Hedge ratio', 400, 150, { h: 6, w: 40 }),
          run('Fig. 2. A caption for the picture.', 310, 215, { h: 8, w: 150 }),
          ...right.map((s, i) => run(s, 310, 240 + i * 12)),
        ],
      },
    ])
    expect(html).toBe(
      `<p>${left.join(' ')} ${right.join(' ')}</p>` +
        '<figure><img data-ew-img="pdf-p1-f1" alt=""><figcaption>Fig. 2. A caption for the picture.</figcaption></figure>',
    )
  })

  it('reads a scan’s text layer as prose: one fixed-width font throughout is no listing, and its sizes no subscripts', () => {
    // The scanned physics book came out as 378 listings and 18,000 raised or
    // lowered words: its hidden text is all Courier, each word at a guessed size.
    const word = (s: string, x: number, y: number, h: number) => run(s, x, y, { mono: true, h })
    const scan = page([
      word('The calculation of the', 50, 100, 10),
      word('thermodynamic', 170, 101, 7),
      word('quantities requires more', 245, 100, 10),
      word('and runs on to a second line of it.', 50, 112, 10),
    ])
    const paragraphs: Paragraph[] = withMeaningfulMono([scan]).flatMap(paragraphsOf)
    expect(paragraphs.every((p) => p.code === undefined)).toBe(true)
    expect(paragraphs.flatMap((p) => p.spans).every((s) => !s.shift && !s.mono)).toBe(true)
  })
})
