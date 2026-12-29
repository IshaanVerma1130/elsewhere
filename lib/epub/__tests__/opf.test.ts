import { describe, it, expect } from 'vitest'
import { findOpfPath, parseOpf, resolveHref, toArray, textOf } from '../opf'

const CONTAINER = `<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`

const OPF3 = `<?xml version="1.0"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title id="t">A Tale</dc:title>
    <dc:creator>Ada Lovelace</dc:creator>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="c1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="c2" href="text/ch2.xhtml" media-type="application/xhtml+xml"/>
    <item id="css" href="style.css" media-type="text/css"/>
  </manifest>
  <spine>
    <itemref idref="c1"/>
    <itemref idref="c2"/>
  </spine>
</package>`

const OPF2 = `<?xml version="1.0"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>Old Book</dc:title>
  </metadata>
  <manifest>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="c1" href="ch1.html" media-type="application/xhtml+xml"/>
  </manifest>
  <spine toc="ncx">
    <itemref idref="c1"/>
  </spine>
</package>`

const OPF_MULTI_AUTHOR = `<?xml version="1.0"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>Collaborative Tale</dc:title>
    <dc:creator>Ada Lovelace</dc:creator>
    <dc:creator>Charles Babbage</dc:creator>
  </metadata>
  <manifest>
    <item id="c1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="c1"/>
  </spine>
</package>`

const CONTAINER_MULTI_RENDITION = `<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/audio-rendition.smil" media-type="application/smil+xml"/>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`

const CONTAINER_NO_MEDIA_TYPE = `<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf"/>
  </rootfiles>
</container>`

describe('helpers', () => {
  it('wraps a single value as an array', () => {
    expect(toArray(1)).toEqual([1])
    expect(toArray([1, 2])).toEqual([1, 2])
    expect(toArray(undefined)).toEqual([])
  })

  it('extracts text from a plain value or an attributed node', () => {
    expect(textOf('A Tale')).toBe('A Tale')
    expect(textOf({ '#text': 'A Tale', '@_id': 't' })).toBe('A Tale')
    expect(textOf(undefined)).toBe('')
  })

  it('resolves hrefs relative to the OPF directory', () => {
    expect(resolveHref('OEBPS', 'text/ch1.xhtml')).toBe('OEBPS/text/ch1.xhtml')
    expect(resolveHref('OEBPS/text', '../images/a.png')).toBe('OEBPS/images/a.png')
    expect(resolveHref('', 'ch1.xhtml')).toBe('ch1.xhtml')
  })

  it('decodes percent-encoded hrefs', () => {
    expect(resolveHref('OEBPS', 'text/ch%201.xhtml')).toBe('OEBPS/text/ch 1.xhtml')
  })

  it('falls back to the raw string when percent-decoding fails', () => {
    expect(() => resolveHref('OEBPS', 'text/ch%zz.xhtml')).not.toThrow()
    expect(resolveHref('OEBPS', 'text/ch%zz.xhtml')).toBe('OEBPS/text/ch%zz.xhtml')
  })
})

describe('findOpfPath', () => {
  it('reads the rootfile path', () => {
    expect(findOpfPath(CONTAINER)).toBe('OEBPS/content.opf')
  })

  it('throws on a container without a rootfile', () => {
    expect(() => findOpfPath('<container/>')).toThrow(/rootfile/i)
  })

  it('prefers the OEBPS package rootfile in a multi-rendition container', () => {
    expect(findOpfPath(CONTAINER_MULTI_RENDITION)).toBe('OEBPS/content.opf')
  })

  it('falls back to the only rootfile when it has no media-type', () => {
    expect(findOpfPath(CONTAINER_NO_MEDIA_TYPE)).toBe('OEBPS/content.opf')
  })
})

describe('parseOpf', () => {
  it('extracts title and author', () => {
    const pkg = parseOpf(OPF3, 'OEBPS/content.opf')
    expect(pkg.title).toBe('A Tale')
    expect(pkg.author).toBe('Ada Lovelace')
  })

  it('returns null author when absent', () => {
    expect(parseOpf(OPF2, 'content.opf').author).toBeNull()
  })

  it('joins multiple creators into a single author string', () => {
    const pkg = parseOpf(OPF_MULTI_AUTHOR, 'OEBPS/content.opf')
    expect(pkg.author).toBe('Ada Lovelace, Charles Babbage')
  })

  it('resolves spine items in reading order with absolute hrefs', () => {
    const pkg = parseOpf(OPF3, 'OEBPS/content.opf')
    expect(pkg.spine.map((i) => i.href)).toEqual([
      'OEBPS/text/ch1.xhtml',
      'OEBPS/text/ch2.xhtml',
    ])
  })

  it('finds the EPUB3 nav document by its nav property', () => {
    expect(parseOpf(OPF3, 'OEBPS/content.opf').navItem?.href).toBe(
      'OEBPS/nav.xhtml',
    )
  })

  it('finds the EPUB2 ncx by media type', () => {
    const pkg = parseOpf(OPF2, 'content.opf')
    expect(pkg.ncxItem?.href).toBe('toc.ncx')
    expect(pkg.navItem).toBeNull()
  })

  it('throws when the spine is empty', () => {
    const empty = OPF3.replace(/<spine>[\s\S]*<\/spine>/, '<spine></spine>')
    expect(() => parseOpf(empty, 'OEBPS/content.opf')).toThrow(/spine/i)
  })
})

describe('metadata a publisher typesets with real punctuation', () => {
  it('decodes character references in the title and the author', () => {
    // The same parser reads the OPF, so the shelf carried the raw
    // reference in the book's own name.
    const opf = `<?xml version="1.0"?>
      <package xmlns="http://www.idpf.org/2007/opf" version="3.0">
        <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
          <dc:title>The Trader&#x2019;s &#x201C;Edge&#x201D;</dc:title>
          <dc:creator>O&#x2019;Neil, William</dc:creator>
        </metadata>
        <manifest><item id="c0" href="c0.xhtml" media-type="application/xhtml+xml"/></manifest>
        <spine><itemref idref="c0"/></spine>
      </package>`
    const pkg = parseOpf(opf, 'OEBPS/content.opf')
    expect(pkg.title).toBe('The Trader’s “Edge”')
    expect(pkg.author).toBe('O’Neil, William')
  })
})
