import { describe, it, expect } from 'vitest'
import { parseNavDocument, parseNcx } from '../nav'

const NAV = `<?xml version="1.0"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
  <body>
    <nav epub:type="toc">
      <ol>
        <li><a href="text/ch1.xhtml">One</a></li>
        <li><a href="text/ch2.xhtml#part2">Two</a>
          <ol><li><a href="text/ch2.xhtml#sub">Two point one</a></li></ol>
        </li>
      </ol>
    </nav>
    <nav epub:type="landmarks">
      <ol><li><a href="text/ch1.xhtml">Start</a></li></ol>
    </nav>
  </body>
</html>`

const NCX = `<?xml version="1.0"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/">
  <navMap>
    <navPoint playOrder="2">
      <navLabel><text>Second</text></navLabel>
      <content src="ch2.html"/>
    </navPoint>
    <navPoint playOrder="1">
      <navLabel><text>First</text></navLabel>
      <content src="ch1.html"/>
      <navPoint playOrder="3">
        <navLabel><text>Nested</text></navLabel>
        <content src="ch1.html#mid"/>
      </navPoint>
    </navPoint>
  </navMap>
</ncx>`

describe('parseNavDocument', () => {
  it('reads the toc nav and ignores other nav elements', () => {
    const entries = parseNavDocument(NAV, 'OEBPS')
    expect(entries.map((e) => e.title)).toEqual([
      'One',
      'Two',
      'Two point one',
    ])
  })

  it('resolves hrefs and separates fragments', () => {
    const entries = parseNavDocument(NAV, 'OEBPS')
    expect(entries[0]).toEqual({
      title: 'One',
      href: 'OEBPS/text/ch1.xhtml',
      fragment: null,
      depth: 0,
    })
    expect(entries[1]).toEqual({
      title: 'Two',
      href: 'OEBPS/text/ch2.xhtml',
      fragment: 'part2',
      depth: 0,
    })
  })

  it('returns an empty list when there is no toc nav', () => {
    expect(parseNavDocument('<html><body/></html>', 'OEBPS')).toEqual([])
  })

  it('does not throw on a malformed fragment and still includes the entry', () => {
    const badFragmentNav = `<html><body><nav epub:type="toc"><ol><li><a href="a.html#bad%">Bad</a></li></ol></nav></body></html>`
    expect(() => parseNavDocument(badFragmentNav, '')).not.toThrow()
    const entries = parseNavDocument(badFragmentNav, '')
    expect(entries).toEqual([{ title: 'Bad', href: 'a.html', fragment: 'bad%', depth: 0 }])
  })
})

describe('parseNcx', () => {
  it('reads nav points in playOrder', () => {
    expect(parseNcx(NCX, '').map((e) => e.title)).toEqual([
      'First',
      'Second',
      'Nested',
    ])
  })

  it('resolves src and separates fragments', () => {
    const nested = parseNcx(NCX, '').find((e) => e.title === 'Nested')
    expect(nested).toEqual({
      title: 'Nested',
      href: 'ch1.html',
      fragment: 'mid',
      depth: 1,
    })
  })

  it('returns an empty list for an empty navMap', () => {
    expect(parseNcx('<ncx><navMap/></ncx>', '')).toEqual([])
  })

  it('uses the first navLabel when a navPoint carries several (e.g. per xml:lang)', () => {
    const multiLabelNcx = `<ncx><navMap>
      <navPoint playOrder="1">
        <navLabel><text>First Label</text></navLabel>
        <navLabel><text>Second Label</text></navLabel>
        <content src="ch1.html"/>
      </navPoint>
    </navMap></ncx>`
    const entries = parseNcx(multiLabelNcx, '')
    expect(entries.map((e) => e.title)).toEqual(['First Label'])
  })

  it('falls back to document order when playOrder is only partially present', () => {
    const mixedOrderNcx = `<ncx><navMap>
      <navPoint playOrder="5"><navLabel><text>A</text></navLabel><content src="a.html"/></navPoint>
      <navPoint><navLabel><text>B</text></navLabel><content src="b.html"/></navPoint>
      <navPoint playOrder="1"><navLabel><text>C</text></navLabel><content src="c.html"/></navPoint>
    </navMap></ncx>`
    expect(parseNcx(mixedOrderNcx, '').map((e) => e.title)).toEqual(['A', 'B', 'C'])
  })

  it('sorts by playOrder when every navPoint has a valid one, even against document order', () => {
    const reversedOrderNcx = `<ncx><navMap>
      <navPoint playOrder="2"><navLabel><text>X</text></navLabel><content src="x.html"/></navPoint>
      <navPoint playOrder="1"><navLabel><text>Y</text></navLabel><content src="y.html"/></navPoint>
    </navMap></ncx>`
    expect(parseNcx(reversedOrderNcx, '').map((e) => e.title)).toEqual(['Y', 'X'])
  })

  it('does not throw on a non-numeric playOrder and falls back to document order', () => {
    const nonNumericOrderNcx = `<ncx><navMap>
      <navPoint playOrder="abc"><navLabel><text>P</text></navLabel><content src="p.html"/></navPoint>
      <navPoint playOrder="1"><navLabel><text>Q</text></navLabel><content src="q.html"/></navPoint>
    </navMap></ncx>`
    expect(() => parseNcx(nonNumericOrderNcx, '')).not.toThrow()
    expect(parseNcx(nonNumericOrderNcx, '').map((e) => e.title)).toEqual(['P', 'Q'])
  })
})


describe('contents hierarchy', () => {
  it('records how deep a nav entry is nested', () => {
    // A contents list is a tree in the book, and reading it flat is what made
    // "PART 1" and the chapters under it arrive indistinguishable.
    const byTitle = new Map(parseNavDocument(NAV, 'OEBPS').map((e) => [e.title, e.depth]))
    expect(byTitle.get('One')).toBe(0)
    expect(byTitle.get('Two')).toBe(0)
    expect(byTitle.get('Two point one')).toBe(1)
  })

  it('counts an entry once, at its own level only', () => {
    // A flat query over anchors would find the nested one twice over - once
    // inside its parent <li> and once in its own list.
    const entries = parseNavDocument(NAV, 'OEBPS')
    expect(entries.filter((e) => e.title === 'Two point one')).toHaveLength(1)
    expect(entries.filter((e) => e.title === 'Two')).toHaveLength(1)
  })

  it('keeps the reading order of a nested list', () => {
    expect(parseNavDocument(NAV, 'OEBPS').map((e) => e.title)).toEqual([
      'One',
      'Two',
      'Two point one',
    ])
  })

  it('records depth through NCX navPoint nesting too', () => {
    const byTitle = new Map(parseNcx(NCX, '').map((e) => [e.title, e.depth]))
    expect(byTitle.get('First')).toBe(0)
    expect(byTitle.get('Second')).toBe(0)
    expect(byTitle.get('Nested')).toBe(1)
  })

  it('treats a contents list with no list markup as flat', () => {
    // Flat is then the truth rather than something lost.
    const bare = `<html xmlns:epub="http://www.idpf.org/2007/ops"><body>
      <nav epub:type="toc"><a href="a.html">A</a><a href="b.html">B</a></nav>
    </body></html>`
    expect(parseNavDocument(bare, '').map((e) => e.depth)).toEqual([0, 0])
  })

  it('handles three levels, which a book with parts and sections really has', () => {
    const deep = `<html xmlns:epub="http://www.idpf.org/2007/ops"><body>
      <nav epub:type="toc"><ol>
        <li><a href="p1.html">Part</a>
          <ol><li><a href="c1.html">Chapter</a>
            <ol><li><a href="s1.html">Section</a></li></ol>
          </li></ol>
        </li>
      </ol></nav>
    </body></html>`
    expect(parseNavDocument(deep, '').map((e) => [e.title, e.depth])).toEqual([
      ['Part', 0],
      ['Chapter', 1],
      ['Section', 2],
    ])
  })
})

describe('titles a book typesets with real punctuation', () => {
  it('decodes character references in an NCX contents list', () => {
    // The contents list read "The Editor&#x2019;s Foreword" while the
    // chapter's own prose, two inches away, read correctly - because the
    // prose is parsed as HTML, which decodes, and the NCX as XML, which
    // did not. Books set with curly quotes are the common case.
    const ncx = `<?xml version="1.0"?><ncx><navMap>
      <navPoint><navLabel><text>The Editor&#x2019;s Foreword</text></navLabel>
        <content src="a.xhtml"/></navPoint>
      <navPoint><navLabel><text>MINDPOWER: The Man Who &#x201C;Thought&#x201D; His Way</text></navLabel>
        <content src="b.xhtml"/></navPoint>
      <navPoint><navLabel><text>Risk &amp; Reward&#8212;A Note</text></navLabel>
        <content src="c.xhtml"/></navPoint>
    </navMap></ncx>`

    expect(parseNcx(ncx, '').map((e) => e.title)).toEqual([
      'The Editor’s Foreword',
      'MINDPOWER: The Man Who “Thought” His Way',
      'Risk & Reward—A Note',
    ])
  })

  it('decodes them in a nav document too', () => {
    // This path already worked; pinned so the two cannot drift apart
    // again - a book has one contents list and it should not matter which
    // of the two formats carried it.
    const nav = `<html><body><nav epub:type="toc"><ol>
      <li><a href="a.xhtml">The Editor&#x2019;s Foreword</a></li>
    </ol></nav></body></html>`
    expect(parseNavDocument(nav, '').map((e) => e.title)).toEqual(['The Editor’s Foreword'])
  })
})
