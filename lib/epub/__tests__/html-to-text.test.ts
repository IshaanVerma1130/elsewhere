import { describe, it, expect } from 'vitest'
import { htmlToText } from '../html-to-text'

describe('htmlToText', () => {
  it('separates block elements into paragraphs', () => {
    const { text } = htmlToText('<body><p>One.</p><p>Two.</p></body>')
    expect(text).toBe('One.\n\nTwo.')
  })

  it('keeps a program listing as printed beside the collapsed spine, and marks code inside a sentence', () => {
    // Collapsed into prose, a listing lost the line breaks and indentation
    // that are its meaning, and the reader set it as a block quote.
    const { text, blocks } = htmlToText(
      '<p>Call <code>main()</code> first.</p><pre><code class="language-python">def main():\n    print("hi")\n</code></pre>',
    )
    expect(text).toBe('Call main() first.\n\ndef main(): print("hi")')
    expect(blocks[0].marks).toEqual([{ start: 5, end: 11, kind: 'code' }])
    expect(blocks[1]).toMatchObject({ kind: 'code', code: 'def main():\n    print("hi")', lang: 'python' })
  })

  it('keeps raised, lowered, small, underlined, struck and small-caps text, by tag, class or style', () => {
    // Collapsed to plain text, a footnote number ran on into its word
    // ("wealth1") and a book's small-caps headings read as ordinary text.
    const { blocks } = htmlToText(
      '<p>W<sup>1</sup> H<sub>2</sub>O <small>s</small> <u>u</u> <del>d</del> <span class="sc">Caps</span> <span style="text-decoration: underline">x</span></p>',
      { markClasses: new Map([['sc', 'smallcaps' as const]]) },
    )
    expect(blocks[0].marks.map((m) => m.kind)).toEqual(['sup', 'sub', 'small', 'underline', 'strike', 'smallcaps', 'underline'])
  })

  it('keeps a poem\'s lines in one stanza, and two breaks still split paragraphs', () => {
    // Every <br> used to end the paragraph, so each line of verse became a
    // paragraph of its own.
    const { text, blocks } = htmlToText('<p>April is<br/>the cruellest<br/><br/>month</p>')
    expect(text).toBe('April is the cruellest\n\nmonth')
    expect(blocks.map((b) => b.marks.filter((m) => m.kind === 'br').map((m) => text.slice(b.start + m.start, b.start + m.end)))).toEqual([[' '], []])
    expect(blocks[0].marks.find((m) => m.kind === 'br')?.start).toBe(8)
    // Standard Ebooks' verse: each line a span, the markup's own newline
    // and tabs before every <br/>. The break used to land past the space.
    const se = htmlToText('<p>\n\t<span>Now Morning came,</span>\n\t<br/>\n\t<span>And her footsteps</span>\n</p>')
    expect(se.blocks[0].marks).toEqual([{ start: 17, end: 18, kind: 'br' }])
    expect(se.text[17]).toBe(' ')
  })

  it('turns an empty scene-break paragraph into a rule, and keeps centred and right-set lines', () => {
    const { blocks } = htmlToText(
      '<p>One.</p><p class="spaceBreak"> </p><div style="text-align:center"><p>Big Brother</p></div><p class="src">from Burmese Days</p><h2 style="text-align:center">Title</h2>',
      { alignClasses: new Map([['src', 'right' as const]]) },
    )
    expect(blocks.map((b) => [b.kind, b.align ?? null])).toEqual([
      ['p', null],
      ['hr', null],
      ['p', 'center'],
      ['p', 'right'],
      // A heading keeps the reader's own setting.
      ['h2', null],
    ])
  })

  it('keeps the links in a table\'s cells, as ranges of the block\'s text', () => {
    // A contents page set as a table (Alice in Wonderland) lost every link:
    // cells kept only their text, so a click on "CHAPTER II." found no link
    // under it and did nothing.
    const { text, blocks } = htmlToText(
      '<body><table><tr><td><a href="c1.xhtml#a">CHAPTER I.</a></td><td>Down</td></tr><tr><td><a href="c2.xhtml">CHAPTER II.</a></td><td>Pool</td></tr></table></body>',
    )
    const links = blocks[0].links ?? []
    expect(links.map((l) => [text.slice(l.start, l.end), l.href])).toEqual([
      ['CHAPTER I.', 'c1.xhtml#a'],
      ['CHAPTER II.', 'c2.xhtml'],
    ])
  })

  it('keeps a data table\'s rows, header and caption, and reads a one-column box as paragraphs', () => {
    // Flattened, a table's cells became one paragraph per cell, its columns
    // lost: "Buyer Seller Open Interest" down the page.
    const { text, blocks } = htmlToText(
      '<table><caption>Open interest</caption><thead><tr><th>Buyer</th><th>Seller</th></tr></thead><tbody><tr><td colspan="2">New</td></tr><tr><td>A</td><td>B</td></tr></tbody></table>' +
        '<table><tr><td><p>Boxed one.</p><p>Boxed two.</p></td></tr></table>',
    )
    expect(blocks[0]).toMatchObject({
      kind: 'table',
      table: {
        caption: 'Open interest',
        rows: [
          { cells: [{ text: 'Buyer', header: true }, { text: 'Seller', header: true }] },
          { cells: [{ text: 'New', colspan: 2 }] },
          { cells: [{ text: 'A' }, { text: 'B' }] },
        ],
      },
    })
    expect(text.split('\n\n')).toEqual(['Open interest Buyer Seller New A B', 'Boxed one.', 'Boxed two.'])
    expect(blocks.slice(1).map((b) => b.kind)).toEqual(['p', 'p'])
  })

  it('sets sidebars, notes and tips apart, and hangs definitions from their terms', () => {
    // Read flat, a sidebar ran on into the chapter around it as if the
    // author had said it in the middle of their argument.
    const { blocks } = htmlToText(
      '<p>Body.</p><aside epub:type="notice"><p>A note.</p></aside><div class="sidebar"><p>A sidebar.</p></div>' +
        '<dl><dt>Spine</dt><dd><p>The reading order.</p></dd></dl>',
    )
    // A term is not a heading: a glossary would otherwise be a page of them.
    expect(blocks.map((b) => [b.kind, b.boxed ?? false, b.indent ?? false, b.term ?? false])).toEqual([
      ['p', false, false, false],
      ['p', true, false, false],
      ['p', true, false, false],
      ['p', false, false, true],
      ['p', false, true, false],
    ])
  })

  it('keeps a formula\'s words in the text and its MathML, cleaned, beside them', () => {
    // Walked as text, a matrix came out as a run of loose numbers.
    const { text, blocks } = htmlToText(
      '<p>Let <math alttext="x squared"><semantics><msup><mi onclick="x()">x</mi><mn>2</mn></msup><annotation>x^2</annotation></semantics></math> and ' +
        '<math><mfenced open="[" close="]" separators=""><mn>1</mn><mn>2</mn></mfenced></math>.</p>',
    )
    expect(text).toBe('Let x squared and 1 2 .')
    const maths = blocks[0].maths!
    expect(maths.map((m) => text.slice(m.start, m.end))).toEqual(['x squared', '1 2'])
    expect(maths[0].mathml).toBe('<math><msup><mi>x</mi><mn>2</mn></msup></math>')
    expect(maths[1].mathml).toBe('<math><mrow><mo fence="true">[</mo><mn>1</mn><mn>2</mn><mo fence="true">]</mo></mrow></math>')
  })

  it('sets an end-of-example mark at the margin rather than reading it as a formula', () => {
    // Regression: a linear algebra text closes 138 examples with a lone
    // <math><mo>⊠</mo></math>, which showed as an unexplained box mid-text
    // and was narrated. Inline, or on a line of its own after the block.
    const { text, blocks } = htmlToText(
      '<p>So x = 2. <math><mo>∎</mo></math></p><p>An example.</p><p><math><mo>⊠</mo></math></p>',
    )
    expect(text).toBe('So x = 2.\n\nAn example.')
    expect(blocks.map((b) => b.endMark)).toEqual(['∎', '⊠'])
    expect(blocks.every((b) => !b.maths)).toBe(true)
  })

  it('collapses whitespace inside a paragraph', () => {
    const { text } = htmlToText('<p>One\n   two\t three</p>')
    expect(text).toBe('One two three')
  })

  it('keeps inline elements inline', () => {
    const { text } = htmlToText('<p>A <em>bold</em> claim.</p>')
    expect(text).toBe('A bold claim.')
  })

  it('decodes HTML entities', () => {
    const { text } = htmlToText('<p>Tom &amp; Jerry &#8212; friends</p>')
    expect(text).toBe('Tom & Jerry — friends')
  })

  it('drops script, style and pagebreak content', () => {
    const { text } = htmlToText(
      '<body><script>var a=1</script><style>p{}</style>' +
        '<span epub:type="pagebreak">12</span><p>Real.</p></body>',
    )
    expect(text).toBe('Real.')
  })

  it('drops footnote reference markers', () => {
    const { text } = htmlToText(
      '<p>A claim<a epub:type="noteref" href="#n1">1</a> follows.</p>',
    )
    expect(text).toBe('A claim follows.')
  })

  it('records anchor offsets for elements with ids', () => {
    const { text, anchors } = htmlToText(
      '<body><p id="a">First.</p><p id="b">Second.</p></body>',
    )
    expect(anchors.a).toBe(0)
    expect(anchors.b).toBe(text.indexOf('Second.'))
  })

  it('ignores empty blocks', () => {
    const { text } = htmlToText('<body><p></p><p>  </p><p>Real.</p></body>')
    expect(text).toBe('Real.')
  })

  it('returns empty text for an image-only document', () => {
    const { text } = htmlToText('<body><img src="page1.png"/></body>')
    expect(text).toBe('')
  })

  it('anchors an inline id mid-paragraph to its own text, not the paragraph start', () => {
    const { text, anchors } = htmlToText(
      '<p>Before <span id="mark">middle</span> after.</p>',
    )
    expect(text).toBe('Before middle after.')
    expect(text.slice(anchors.mark)).toMatch(/^middle/)
  })

  it('satisfies the anchor invariant for every id in a mixed fixture', () => {
    const html =
      '<body>' +
      '<p id="block1">Block one.</p>' +
      '<p>Lead in <span id="inline1">inline span</span> trailing text.</p>' +
      '<div id="outer"><p id="nested">Nested paragraph text.</p></div>' +
      '<p>Extra   spaced <b id="inline2">bold run</b> more.</p>' +
      '<p id="last">Final paragraph.</p>' +
      '</body>'
    const { text, anchors } = htmlToText(html)

    // Independently compute each id's own collapsed text by parsing the same
    // fixture's per-element expectations, without relying on hardcoded offsets.
    const ownText: Record<string, string> = {
      block1: 'Block one.',
      inline1: 'inline span',
      outer: 'Nested paragraph text.',
      nested: 'Nested paragraph text.',
      inline2: 'bold run',
      last: 'Final paragraph.',
    }

    const ids = Object.keys(anchors)
    expect(ids.length).toBeGreaterThan(0)
    for (const id of ids) {
      const offset = anchors[id]
      const slice = text.slice(offset)
      expect(slice.startsWith(ownText[id])).toBe(true)
    }
  })

  it('resolves duplicate ids to the first occurrence', () => {
    const { text, anchors } = htmlToText(
      '<body><p id="dup">First one.</p><p id="dup">Second one.</p></body>',
    )
    expect(anchors.dup).toBe(0)
    expect(text.slice(anchors.dup)).toMatch(/^First one\./)
  })

  it('excludes a full XML declaration and DOCTYPE prolog from the extracted text', () => {
    const { text } = htmlToText(
      '<?xml version="1.0" encoding="utf-8"?>\n' +
        '<!DOCTYPE html>\n' +
        '<html xmlns="http://www.w3.org/1999/xhtml">' +
        '<body><p>Real.</p></body></html>',
    )
    expect(text).toBe('Real.')
  })

  it('excludes a DOCTYPE with no XML declaration from the extracted text', () => {
    const { text } = htmlToText(
      '<!DOCTYPE html>\n<html><body><p>Real.</p></body></html>',
    )
    expect(text).toBe('Real.')
  })

  it('excludes a prolog whose attribute value contains "?>" from the extracted text', () => {
    // A naive regex-based prolog strip stops at the first literal "?>",
    // which can occur inside an attribute value before the prolog actually
    // ends — leaking the remainder of the declaration into the text. Body
    // scoping sidesteps the prolog entirely regardless of its contents.
    const { text } = htmlToText(
      '<?xml version="1.0" foo="a?>b"?>\n<html><body><p>Real.</p></body></html>',
    )
    expect(text).toBe('Real.')
  })

  it('still extracts text from bare markup with no <body>', () => {
    const { text } = htmlToText('<p>Real.</p>')
    expect(text).toBe('Real.')
  })
})


describe('htmlToText structure', () => {
  const kinds = (html: string) => htmlToText(html).blocks.map((b) => b.kind)
  const textOf = (html: string) => {
    const { text, blocks } = htmlToText(html)
    return blocks.map((b) => [b.kind, text.slice(b.start, b.end)] as const)
  }

  it('keeps a heading a heading instead of flattening it into prose', () => {
    // This is the duplication bug at its source: the book already contains
    // its headings, and turning them into paragraphs is what forced a second
    // synthesised title above them.
    expect(textOf('<body><h1>Part One</h1><p>Body.</p></body>')).toEqual([
      ['h1', 'Part One'],
      ['p', 'Body.'],
    ])
  })

  it('distinguishes the heading levels a reader navigates by', () => {
    expect(kinds('<body><h1>A</h1><h2>B</h2><h3>C</h3></body>')).toEqual(['h1', 'h2', 'h3'])
  })

  it('folds deeper headings into the smallest rather than inventing levels', () => {
    expect(kinds('<body><h4>A</h4><h5>B</h5><h6>C</h6></body>')).toEqual(['h3', 'h3', 'h3'])
  })

  it('keeps list items as items, and remembers whether the list was numbered', () => {
    const { blocks } = htmlToText('<body><ul><li>One</li></ul><ol><li>Two</li></ol></body>')
    expect(blocks.map((b) => [b.kind, b.ordered])).toEqual([
      ['li', undefined],
      ['li', true],
    ])
  })

  it('keeps a rule, which is a real division in the text', () => {
    expect(kinds('<body><p>A</p><hr/><p>B</p></body>')).toEqual(['p', 'hr', 'p'])
  })

  it('keeps a blockquote', () => {
    expect(kinds('<body><blockquote>Quoted.</blockquote></body>')).toEqual(['blockquote'])
  })

  it('records emphasis as offsets into its own block', () => {
    const { text, blocks } = htmlToText('<body><p>A <em>middle</em> z.</p></body>')
    expect(text).toBe('A middle z.')
    const [mark] = blocks[0].marks
    expect(text.slice(blocks[0].start + mark.start, blocks[0].start + mark.end)).toBe('middle')
    expect(mark.kind).toBe('em')
  })

  it('treats bold and italic as the two distinctions a reader sees', () => {
    const { blocks } = htmlToText(
      '<body><p><b>bold</b> and <i>ital</i> and <strong>s</strong> and <cite>c</cite></p></body>',
    )
    expect(blocks[0].marks.map((m) => m.kind)).toEqual(['strong', 'em', 'strong', 'em'])
  })

  it('survives whitespace collapsing, which shifts every offset', () => {
    // The raw buffer and the collapsed text do not share an index space, so
    // a mark recorded during the walk has to be mapped, not copied.
    const { text, blocks } = htmlToText('<body><p>A\n\n   <em>x  y</em>   z.</p></body>')
    expect(text).toBe('A x y z.')
    const [mark] = blocks[0].marks
    expect(text.slice(mark.start, mark.end)).toBe('x y')
  })

  it('drops emphasis that collapsed away to nothing', () => {
    const { blocks } = htmlToText('<body><p>A<em>   </em>B</p></body>')
    expect(blocks[0].marks).toEqual([])
  })

  it('places a picture as a block of its own, at the position it appeared', () => {
    const { text, blocks } = htmlToText(
      '<body><p>Before.</p><p><img src="fig1.png"/></p><p>After.</p></body>',
    )
    expect(text).toBe('Before.\n\nAfter.')
    const figure = blocks.find((b) => b.kind === 'figure')
    expect(figure).toMatchObject({ href: 'fig1.png', start: 9, end: 9 })
  })

  it('finds a picture wrapped in svg, as full-page illustrations usually are', () => {
    const { blocks } = htmlToText(
      '<body><svg viewBox="0 0 1 1"><image xlink:href="plate.jpg"/></svg></body>',
    )
    expect(blocks).toEqual([{ kind: 'figure', href: 'plate.jpg', start: 0, end: 0, marks: [] }])
  })

  it('ignores a picture with no source rather than recording a broken one', () => {
    expect(htmlToText('<body><p><img alt="nothing"/></p></body>').blocks).toEqual([])
  })

  it('still refuses to narrate the labels inside a diagram', () => {
    const { text } = htmlToText(
      '<body><p>Plot.</p><svg><text>Axis label</text><image href="p.png"/></svg></body>',
    )
    expect(text).toBe('Plot.')
  })

  it('covers the whole text with blocks, leaving no prose unaccounted for', () => {
    // A block that does not line up with its text would render the wrong
    // words in the wrong style, silently.
    const { text, blocks } = htmlToText(
      '<body><h1>Title</h1><p>One.</p><ul><li>Two</li><li>Three</li></ul></body>',
    )
    const covered = blocks
      .filter((b) => b.end > b.start)
      .map((b) => text.slice(b.start, b.end))
      .join('\n\n')
    expect(covered).toBe(text)
  })
})


describe('htmlToText emphasis as books actually write it', () => {
  const marksOf = (html: string) => {
    const { text, blocks } = htmlToText(html)
    return blocks.flatMap((b) =>
      b.marks.map((m) => [text.slice(b.start + m.start, b.start + m.end), m.kind] as const),
    )
  }

  it('reads a classed span as emphasis', () => {
    // Plenty of EPUBs never use <b> or <em>: they ship a stylesheet and
    // write <span class="bold">, and a reader that only looks at tag names
    // sees a book with no emphasis anywhere in it.
    expect(marksOf('<body><p><span class="bold">Support</span> is a level.</p></body>')).toEqual([
      ['Support', 'strong'],
    ])
    expect(marksOf('<body><p><span class="italic">Maybe</span> so.</p></body>')).toEqual([
      ['Maybe', 'em'],
    ])
  })

  it('reads an inline font-weight or font-style', () => {
    expect(
      marksOf('<body><p><span style="font-weight: 700">Resistance</span> is a level.</p></body>'),
    ).toEqual([['Resistance', 'strong']])
    expect(
      marksOf('<body><p><span style="font-style:italic">Maybe</span> so.</p></body>'),
    ).toEqual([['Maybe', 'em']])
  })

  it('matches class names as whole words', () => {
    // "table" contains a "b" and "i"; treating classes as substrings would
    // bold half a book.
    expect(marksOf('<body><p><span class="table-cell">Plain</span> text.</p></body>')).toEqual([])
    expect(marksOf('<body><p><span class="sidebar">Plain</span> text.</p></body>')).toEqual([])
  })

  it('emphasises a whole paragraph styled as one', () => {
    // A run-in heading or a pull quote, marked on the block rather than a
    // span inside it.
    expect(marksOf('<body><p class="bold">All of this.</p></body>')).toEqual([
      ['All of this.', 'strong'],
    ])
  })

  it('still prefers the tag when a book uses both', () => {
    expect(marksOf('<body><p><strong class="ital">Both</strong> ways.</p></body>')).toEqual([
      ['Both', 'strong'],
    ])
  })
})

describe('headings a book does not tag as headings', () => {
  const kinds = (html: string) => htmlToText(html).blocks.map((b) => b.kind)
  const textOf = (html: string) => {
    const r = htmlToText(html)
    return r.blocks.map((b) => [b.kind, r.text.slice(b.start, b.end)] as const)
  }

  it('reads a heading level off a class when the tag says nothing', () => {
    expect(kinds('<p class="h2">Why Trade?</p>')).toEqual(['h2'])
    expect(kinds('<p class="head1">Part One</p>')).toEqual(['h1'])
    expect(kinds('<div class="subhead">Trading Rules</div>')).toEqual(['h3'])
    expect(kinds('<p class="crosshead">False Breakouts</p>')).toEqual(['h3'])
  })

  it('does not let a class outrank a real heading tag', () => {
    expect(kinds('<h1 class="subhead">Part One</h1>')).toEqual(['h1'])
  })

  it('leaves ordinary classes alone', () => {
    // These collide with the abbreviations publishers use for heads, which
    // is exactly why those abbreviations are not matched.
    expect(kinds('<p class="chapter">Once upon a time.</p>')).toEqual(['p'])
    expect(kinds('<p class="ct">Once upon a time.</p>')).toEqual(['p'])
    expect(kinds('<p class="ahead">Once upon a time.</p>')).toEqual(['p'])
    expect(kinds('<p class="overhead-costs">Once upon a time.</p>')).toEqual(['p'])
  })

  it('promotes a paragraph that is entirely bold', () => {
    // Measured from a real book: its section heads are <p> with the whole
    // line inside a bold span, and rendered faithfully they were semibold
    // body text - indistinguishable from the paragraph beneath.
    expect(textOf('<p><b>Resistance Turns into Support</b></p>')).toEqual([
      ['h3', 'Resistance Turns into Support'],
    ])
    expect(kinds('<p><span class="bold">Trading Rules</span></p>')).toEqual(['h3'])
  })

  it('drops the now-redundant bold when it promotes', () => {
    expect(htmlToText('<p><b>False Breakouts</b></p>').blocks[0].marks).toEqual([])
  })

  it('refuses the things that merely start bold or read as prose', () => {
    // A caption leads with a bold label.
    expect(kinds('<p><b>Figure 18.1</b> NFLX weekly.</p>')).toEqual(['p'])
    // A fully bold caption is still a caption.
    expect(kinds('<p><b>Figure 18.1 NFLX weekly</b></p>')).toEqual(['p'])
    // A bold lead-in covers only part of its paragraph.
    expect(kinds('<p><b>Support</b> is where buyers step in and stop a decline.</p>')).toEqual(['p'])
    // A bold sentence is a sentence.
    expect(kinds('<p><b>Never risk more than two percent.</b></p>')).toEqual(['p'])
    // A bold pull quote is too long to be a head.
    expect(
      kinds(`<p><b>${'Markets rise and fall on the fear and greed of the crowd'} and nothing else</b></p>`),
    ).toEqual(['p'])
  })

  it('still marks bold that is not a heading', () => {
    const r = htmlToText('<p><b>Support</b> is where buyers step in.</p>')
    expect(r.blocks[0].marks).toEqual([{ start: 0, end: 7, kind: 'strong' }])
  })
})

describe('decorative glyphs', () => {
  const only = (html: string) => htmlToText(html).text

  it('drops the ornament a book prints before a chapter heading', () => {
    // Real: this book sets every chapter title as "\u25a0 18. Support and
    // Resistance". Left in, the narrator says "black square" aloud.
    expect(only('<p>\u25a0 18. Support and Resistance</p>')).toBe('18. Support and Resistance')
    expect(only('<p>\u2022 Trading Rules</p>')).toBe('Trading Rules')
    expect(only('<p>\u2605\u2605 Warning</p>')).toBe('Warning')
    // No space after it, and a non-breaking space, are the same ornament.
    expect(only('<p>\u25a0Support</p>')).toBe('Support')
    expect(only('<p>\u25a0\u00a0Support</p>')).toBe('Support')
  })

  it('keeps the same characters when they are content', () => {
    // Mid-sentence these are a chart legend or a worked example, not decoration.
    expect(only('<p>The \u25a0 marks a long entry.</p>')).toBe('The \u25a0 marks a long entry.')
    expect(only('<p>He held the \u2665 ace.</p>')).toBe('He held the \u2665 ace.')
  })

  it('drops a block that is nothing but an ornament', () => {
    expect(htmlToText('<p>\u25a0</p>').blocks).toEqual([])
    expect(only('<p>Before</p><p>\u25c6\u25c6\u25c6</p><p>After</p>')).toBe('Before\n\nAfter')
  })

  it('shifts emphasis with the text it sits in', () => {
    // The offsets are the whole risk here: strip a glyph without moving the
    // marks and every emphasis in the paragraph slides one character right.
    const r = htmlToText('<p>\u25a0 Support and <b>Resistance</b></p>')
    expect(r.text).toBe('Support and Resistance')
    const [mark] = r.blocks[0].marks
    expect(r.text.slice(mark.start, mark.end)).toBe('Resistance')
  })

  it('still promotes an ornamented bold heading, without the ornament', () => {
    const r = htmlToText('<p><b>\u25a0 False Breakouts</b></p>')
    expect(r.text).toBe('False Breakouts')
    expect(r.blocks[0].kind).toBe('h3')
  })

  it('keeps anchors after a stripped ornament pointing at the right text', () => {
    const r = htmlToText('<p>\u25a0 One</p><p id="two">Two</p>')
    expect(r.text).toBe('One\n\nTwo')
    expect(r.text.slice(r.anchors.two)).toBe('Two')
  })
})

describe('headings a book marks only by size', () => {
  // Exactly this book's ladder: chapter titles and section heads at
  // 1.29em, an inline flourish at 1.2em, body text at 1em.
  const classes = new Map<string, 'h1' | 'h2' | 'h3'>([
    ['big', 'h1'],
    ['mid', 'h2'],
    ['small', 'h3'],
  ])
  const kinds = (html: string) =>
    htmlToText(html, { headingClasses: classes }).blocks.map((b) => b.kind)

  it('promotes a paragraph set entirely in a heading size', () => {
    expect(kinds('<p><span class="mid">Memories, Pain, and Regret</span></p>')).toEqual(['h2'])
  })

  it('joins sibling spans before deciding', () => {
    // A chapter title arrives as two spans - the ornament and the words -
    // and neither covers the paragraph on its own.
    const r = htmlToText(
      '<p><span class="mid"><span class="oth">\u25a0</span></span><span class="mid"> 18. Support</span></p>',
      { headingClasses: classes },
    )
    expect(r.blocks.map((b) => b.kind)).toEqual(['h2'])
    expect(r.text).toBe('18. Support')
  })

  it('refuses a size used on part of a paragraph', () => {
    // The real false positive this guards: 32 spans of this class in the
    // book, one of them inside the word "today".
    expect(kinds('<p>It happened <span class="small">tod</span>ay at noon.</p>')).toEqual(['p'])
    expect(kinds('<p><span class="big">Support</span> is where buyers step in.</p>')).toEqual(['p'])
  })

  it('reads through a nested inline span', () => {
    // The colour span inside the size span is how this book writes it.
    expect(kinds('<p><span class="mid"><span class="teal">Trading Rules</span></span></p>')).toEqual(
      ['h2'],
    )
  })

  it('records emphasis and size on the same element', () => {
    // One element can be both; whichever branch ran first used to swallow
    // the other, losing either the heading or the bold.
    const r = htmlToText('<p><b class="mid">Trading Rules</b></p>', { headingClasses: classes })
    expect(r.blocks[0].kind).toBe('h2')
    expect(r.blocks[0].marks).toEqual([{ start: 0, end: 13, kind: 'strong' }])
  })

  it('never restyles a block that already knows what it is', () => {
    // A stylesheet that happens to set a list item or a quotation large
    // must not be able to turn it into a heading.
    expect(kinds('<h1><span class="mid">Part One</span></h1>')).toEqual(['h1'])
    expect(kinds('<ul><li><span class="mid">An item</span></li></ul>')).toEqual(['li'])
    expect(kinds('<blockquote><span class="mid">A quotation</span></blockquote>')).toEqual([
      'blockquote',
    ])
  })

  it('changes nothing for a book whose stylesheet said nothing', () => {
    expect(htmlToText('<p><span class="mid">Plain</span></p>').blocks.map((b) => b.kind)).toEqual([
      'p',
    ])
  })
})

describe('a heading size used on something that is not a heading', () => {
  const classes = new Map<string, 'h1' | 'h2' | 'h3'>([['big', 'h1']])
  const kinds = (html: string) =>
    htmlToText(html, { headingClasses: classes }).blocks.map((b) => b.kind)

  it('refuses a paragraph set large for its drop cap', () => {
    // 1984 opens its first paragraph at a display size. Read as a heading,
    // the first 1,028 characters of the novel became an <h1>. Across ten
    // books almost every real heading sits under 100 characters.
    const opening = `IT WAS A BRIGHT cold day in April, and the clocks were striking thirteen. ${'Winston Smith slipped quickly through the glass doors. '.repeat(6)}`
    expect(opening.length).toBeGreaterThan(160)
    expect(kinds(`<p class="big">${opening}</p>`)).toEqual(['p'])
  })

  it('keeps a heading of ordinary length', () => {
    expect(kinds('<p class="big">Chapter Four: Volume Price Analysis</p>')).toEqual(['h1'])
  })

  it('never second-guesses a real heading tag, at any length', () => {
    // A book that writes <h1> has said what it means. Only headings
    // INFERRED from a stylesheet are capped.
    const long = `A Heading That Runs On: ${'and on and on and on '.repeat(20)}`
    expect(long.length).toBeGreaterThan(160)
    expect(kinds(`<h1>${long}</h1>`)).toEqual(['h1'])
  })

  it('reads a heading class on the block itself, not only on a span inside', () => {
    // Calibre nests the size on an inner <span>; another book puts it
    // straight on a <div>. The inline path is guarded against block tags,
    // so those headings were read as paragraphs - 11 found in a book with
    // 76 chapters.
    expect(kinds('<div class="big">Chapter 1: Introduction</div>')).toEqual(['h1'])
  })
})
