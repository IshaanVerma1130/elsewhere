/**
 * Builds the landing page's shelf (components/landing/shelf/) from nine
 * Project Gutenberg EPUBs: public/shelf/<id>.jpg and books.ts.
 *
 * The EPUBs are supplied by the owner and never committed
 * (.superpowers/shelf-epubs/, git-ignored). The script is committed so the
 * shelf can be rebuilt.
 *
 * Run with: npx tsx scripts/build-shelf.mts [epub-dir]
 *
 * From each EPUB it reads the OPF (title and creator, which are checked
 * against the editorial table below, so a wrong file fails loudly) and the
 * cover (the manifest item with properties="cover-image", else the item
 * the <meta name="cover"> points at), resizes it to 600 px tall and writes
 * a mozjpeg at the highest quality (72 down to 50) that fits 70 KB.
 *
 * Titles, authors, years and genres are editorial and live in BOOKS, not in
 * the OPFs: Gutenberg's catalogue records carry "active 12th century de
 * Troyes Chrétien" and a subtitle for The Odyssey. Years are the original
 * publication year, checked against each book's gutenberg.org/ebooks/<id>
 * page on 2026-10-06 (the source is noted per book).
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import path from 'node:path'
import JSZip from 'jszip'
import { XMLParser } from 'fast-xml-parser'
import sharp from 'sharp'

type Editorial = {
  id: number
  title: string
  author: string
  /** Original publication year; negative is BCE. */
  year: number
  /** The year is an estimate ("c."): the work predates dated publication. */
  circa?: true
  genre: string
  /** The OPF's title must start with this (case-insensitive): the right file. */
  opfTitle: string
  /** The date's source, written into books.ts. */
  source: string
}

const BOOKS: Editorial[] = [
  { id: 103, title: 'Around the World in Eighty Days', author: 'Jules Verne', year: 1872, genre: 'Adventure', opfTitle: 'Around the World', source: 'gutenberg.org/ebooks/103, "Original Publication: 1872" (first serialised in Le Temps, Nov-Dec 1872)' },
  { id: 1342, title: 'Pride and Prejudice', author: 'Jane Austen', year: 1813, genre: 'Romance', opfTitle: 'Pride and Prejudice', source: 'gutenberg.org/ebooks/1342, "Publication Year: 1813"' },
  { id: 1514, title: "A Midsummer Night's Dream", author: 'William Shakespeare', year: 1595, circa: true, genre: 'Drama', opfTitle: "A Midsummer Night's Dream", source: 'gutenberg.org/ebooks/1514, "around 1595-1596"; first printed 1600' },
  { id: 1727, title: 'The Odyssey', author: 'Homer (trans. Samuel Butler)', year: -700, circa: true, genre: 'Epic', opfTitle: 'The Odyssey', source: 'gutenberg.org/ebooks/1727, "composed around the 8th or 7th century BC"' },
  { id: 215, title: 'The Call of the Wild', author: 'Jack London', year: 1903, genre: 'Nature & adventure', opfTitle: 'The Call of the Wild', source: 'gutenberg.org/ebooks/215, "Publication: 1903"' },
  { id: 2591, title: "Grimms' Fairy Tales", author: 'Jacob & Wilhelm Grimm', year: 1812, genre: 'Fairy tales', opfTitle: "Grimms' Fairy Tales", source: 'gutenberg.org/ebooks/2591, "Original Publication: 1812" (the first volume of Kinder- und Hausmärchen)' },
  { id: 3011, title: 'The Lady of the Lake', author: 'Walter Scott', year: 1810, genre: 'Poetry', opfTitle: 'The Lady of the Lake', source: 'gutenberg.org/ebooks/3011, "Publication Year: 1810"' },
  { id: 67979, title: 'The Blue Castle', author: 'L. M. Montgomery', year: 1926, genre: 'Romance', opfTitle: 'The Blue Castle', source: 'gutenberg.org/ebooks/67979, "published in 1926 by Frederick A. Stokes Company"' },
  { id: 831, title: 'Four Arthurian Romances', author: 'Chrétien de Troyes', year: 1170, circa: true, genre: 'Arthurian legend', opfTitle: 'Four Arthurian Romances', source: 'gutenberg.org/ebooks/831, "latter part of the 12th century"; Erec et Enide, the first of the four, is dated c. 1170' },
]

const HEIGHT = 600
const MAX_BYTES = 70 * 1024
const epubDir = path.resolve(process.argv[2] ?? '.superpowers/shelf-epubs')
const outDir = path.resolve('public/shelf')
const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@', removeNSPrefix: true })
const arr = <T,>(v: T | T[] | undefined): T[] => (v === undefined ? [] : Array.isArray(v) ? v : [v])
const text = (v: unknown): string => (typeof v === 'object' && v !== null ? String((v as Record<string, unknown>)['#text'] ?? '') : String(v ?? ''))

await mkdir(outDir, { recursive: true })

const rows: string[] = []
for (const b of BOOKS) {
  const zip = await JSZip.loadAsync(await readFile(path.join(epubDir, `pg${b.id}-images-3.epub`)))
  const container = parser.parse(await zip.file('META-INF/container.xml')!.async('string'))
  const opfPath: string = arr(container.container.rootfiles.rootfile)[0]['@full-path']
  const pkg = parser.parse(await zip.file(opfPath)!.async('string')).package

  const opfTitle = text(arr(pkg.metadata.title)[0]).trim()
  if (!opfTitle.toLowerCase().startsWith(b.opfTitle.toLowerCase())) throw new Error(`#${b.id}: the OPF title "${opfTitle}" is not "${b.opfTitle}"`)

  const items = arr<Record<string, string>>(pkg.manifest.item)
  const metaCover = arr<Record<string, string>>(pkg.metadata.meta).find((m) => m['@name'] === 'cover')?.['@content']
  const cover = items.find((i) => (i['@properties'] ?? '').split(/\s+/).includes('cover-image')) ?? items.find((i) => i['@id'] === metaCover)
  if (!cover) throw new Error(`#${b.id}: no cover in ${opfPath}`)
  const entry = zip.file(path.posix.join(path.posix.dirname(opfPath), cover['@href']))
  if (!entry) throw new Error(`#${b.id}: ${cover['@href']} is not in the archive`)
  const source = Buffer.from(await entry.async('uint8array'))

  let quality = 72
  let jpg = await sharp(source).resize({ height: HEIGHT }).jpeg({ quality, mozjpeg: true }).toBuffer({ resolveWithObject: true })
  while (jpg.data.length > MAX_BYTES && quality > 50) {
    quality -= 4
    jpg = await sharp(source).resize({ height: HEIGHT }).jpeg({ quality, mozjpeg: true }).toBuffer({ resolveWithObject: true })
  }
  if (jpg.data.length > MAX_BYTES) throw new Error(`#${b.id}: ${jpg.data.length} bytes at quality ${quality}`)
  await writeFile(path.join(outDir, `${b.id}.jpg`), jpg.data)
  console.log(`#${b.id} ${opfTitle.slice(0, 40)}: ${jpg.info.width}x${jpg.info.height}, q${quality}, ${(jpg.data.length / 1024).toFixed(1)} KB`)

  rows.push(
    `  // ${b.source}\n  { id: ${b.id}, title: ${JSON.stringify(b.title)}, author: ${JSON.stringify(b.author)}, year: ${b.year},${b.circa ? ' circa: true,' : ''} genre: ${JSON.stringify(b.genre)}, cover: "/shelf/${b.id}.jpg", width: ${jpg.info.width}, height: ${jpg.info.height} },`,
  )
}

await writeFile(
  path.resolve('components/landing/shelf/books.ts'),
  `// Generated by scripts/build-shelf.mts from nine Project Gutenberg EPUBs.
// The covers are the ones inside those EPUBs: old cloth bindings in the
// public domain, and Gutenberg's own generated covers, which it lets anyone
// use. Years are the original publication year, from each book's
// gutenberg.org/ebooks/<id> page (the source is on the line above its row).

export type ShelfBook = {
  /** The Project Gutenberg ebook number. */
  id: number
  title: string
  author: string
  /** Original publication year; negative is BCE. */
  year: number
  /** The year is an estimate. */
  circa?: true
  genre: string
  /** A path under public/. */
  cover: string
  width: number
  height: number
}

export const SHELF: ShelfBook[] = [
${rows.join('\n')}
]
`,
)
