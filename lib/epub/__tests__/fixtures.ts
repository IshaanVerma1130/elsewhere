import JSZip from 'jszip'

export function chapterHtml(paragraphs: string[], ids: string[] = []): string {
  const body = paragraphs
    .map((p, i) => `<p${ids[i] ? ` id="${ids[i]}"` : ''}>${p}</p>`)
    .join('')
  return `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<body>${body}</body></html>`
}

export async function buildEpub3(files: {
  chapters: { href: string; html: string; linear?: boolean }[]
  nav: { title: string; target: string }[]
  title?: string
  author?: string
  css?: string
}): Promise<Uint8Array> {
  const zip = new JSZip()
  zip.file('mimetype', 'application/epub+zip')
  zip.file(
    'META-INF/container.xml',
    `<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`,
  )

  const manifest = files.chapters
    .map((c, i) => `<item id="c${i}" href="${c.href}" media-type="application/xhtml+xml"/>`)
    .join('')
  const spine = files.chapters
    .map((c, i) => `<itemref idref="c${i}"${c.linear === false ? ' linear="no"' : ''}/>`)
    .join('')
  const navList = files.nav
    .map((n) => `<li><a href="${n.target}">${n.title}</a></li>`)
    .join('')

  zip.file(
    'OEBPS/content.opf',
    `<?xml version="1.0"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:title>${files.title ?? 'Test Book'}</dc:title>
<dc:creator>${files.author ?? 'Test Author'}</dc:creator>
</metadata>
<manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>${
      files.css ? '<item id="css" href="style.css" media-type="text/css"/>' : ''
    }${manifest}</manifest>
<spine>${spine}</spine>
</package>`,
  )

  zip.file(
    'OEBPS/nav.xhtml',
    `<?xml version="1.0"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<body><nav epub:type="toc"><ol>${navList}</ol></nav></body></html>`,
  )

  if (files.css) zip.file('OEBPS/style.css', files.css)
  for (const c of files.chapters) zip.file(`OEBPS/${c.href}`, c.html)
  return zip.generateAsync({ type: 'uint8array' })
}
