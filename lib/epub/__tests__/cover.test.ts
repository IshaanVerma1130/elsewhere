import { describe, it, expect } from 'vitest'
import { parseOpf } from '../opf'

const opf = (manifest: string, metadata = '') => `<?xml version="1.0"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata>
    <dc:title xmlns:dc="http://purl.org/dc/elements/1.1/">A Book</dc:title>
    ${metadata}
  </metadata>
  <manifest>
    ${manifest}
    <item id="c1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine><itemref idref="c1"/></spine>
</package>`

describe('cover detection', () => {
  it('finds an EPUB 3 cover by its manifest property', () => {
    const pkg = parseOpf(
      opf('<item id="cov" href="images/cover.jpg" media-type="image/jpeg" properties="cover-image"/>'),
      'OEBPS/content.opf',
    )
    expect(pkg.coverItem?.href).toBe('OEBPS/images/cover.jpg')
    expect(pkg.coverItem?.mediaType).toBe('image/jpeg')
  })

  it('finds an EPUB 2 cover through the metadata pointer', () => {
    // EPUB 2 has no cover-image property, and plenty of EPUB 3 files still
    // carry this older form because that is what older readers understood.
    const pkg = parseOpf(
      opf(
        '<item id="cov" href="cover.png" media-type="image/png"/>',
        '<meta name="cover" content="cov"/>',
      ),
      'OEBPS/content.opf',
    )
    expect(pkg.coverItem?.href).toBe('OEBPS/cover.png')
  })

  it('prefers the modern declaration when a book carries both', () => {
    const pkg = parseOpf(
      opf(
        '<item id="new" href="a.jpg" media-type="image/jpeg" properties="cover-image"/>' +
          '<item id="old" href="b.jpg" media-type="image/jpeg"/>',
        '<meta name="cover" content="old"/>',
      ),
      'OEBPS/content.opf',
    )
    expect(pkg.coverItem?.href).toBe('OEBPS/a.jpg')
  })

  it('refuses a cover pointer aimed at the cover PAGE rather than the picture', () => {
    // A real and common shape: the meta names an XHTML document. Storing
    // markup as a picture puts a broken image on the shelf.
    const pkg = parseOpf(
      opf(
        '<item id="cov" href="cover.xhtml" media-type="application/xhtml+xml"/>',
        '<meta name="cover" content="cov"/>',
      ),
      'OEBPS/content.opf',
    )
    expect(pkg.coverItem).toBeNull()
  })

  it('reports no cover when the book declares none', () => {
    const pkg = parseOpf(opf(''), 'OEBPS/content.opf')
    expect(pkg.coverItem).toBeNull()
  })

  it('reports no cover when the pointer names a manifest id that is absent', () => {
    const pkg = parseOpf(opf('', '<meta name="cover" content="ghost"/>'), 'OEBPS/content.opf')
    expect(pkg.coverItem).toBeNull()
  })
})
