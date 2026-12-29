import {
  assembleBook,
  chapterCollector,
  EpubParseError,
  MAX_IMAGE_BYTES,
  type ParsedBook,
  type ParsedImage,
  type Part,
} from '@/lib/epub/parse'
import { alignClassesFromCss, headingClassesFromCss, markClassesFromCss } from '@/lib/epub/css'
import { collectNotes, noteKey } from '@/lib/epub/notes'
import type { WEl } from '@/lib/epub/html-to-text'
import { cleanSection, cutAt, htmlBodyOf, partHtml, stylesOf } from './clean'
import { cleanBookCss } from './css-clean'
import { walkSection } from './text-walk'
import { bookFormat } from './formats'
import { isRar, rarComicLoader, type ComicLoader } from './rar'

/**
 * Opening a book through foliate, at upload, in the browser.
 *
 * foliate-js reads every format this app takes (EPUB, MOBI/AZW3, FB2/FBZ,
 * CBZ, PDF) into one shape: metadata, a contents tree and sections that
 * each give a DOM. This walks those sections the way lib/epub/parse.ts
 * walks an EPUB's spine - cut at the contents list's anchors, apparatus
 * found by the same rules - but keeps each part's cleaned markup beside
 * its text, so the reader can show the book as it was set.
 *
 * foliate is served from /vendor/foliate/ as native modules (see
 * scripts/vendor-foliate.mjs) and imported at run time, never bundled.
 */

type FoliateTocItem = { label?: string; href?: string; subitems?: FoliateTocItem[] | null }
type FoliateSection = {
  id: string | number
  linear?: string
  load?: () => Promise<string>
  createDocument?: () => Promise<Document>
  resolveHref?: (href: string) => string
}
type FoliateBook = {
  metadata?: { title?: unknown; author?: unknown; creator?: unknown }
  toc?: FoliateTocItem[] | null
  landmarks?: { type?: string[]; href?: string }[] | null
  sections: FoliateSection[]
  splitTOCHref?: (href: string) => [string | number, string | null | undefined]
  getCover?: () => Promise<Blob | null | undefined> | Blob | null | undefined
  // EPUB only: the package's own files, by manifest path.
  resources?: { manifest?: { href: string; mediaType: string }[]; cover?: { href: string } | null }
  loadText?: (href: string) => Promise<string | null>
  loadBlob?: (href: string) => Promise<Blob | null>
  destroy?: () => void
}

/** The extensions the upload takes, PDF aside (lib/pdf). */
export const FOLIATE_FORMATS = /\.(epub|mobi|azw3|azw|fb2|fbz|fb2\.zip|cbz|cbr)$/i

/** A comic by its name: CBZ (ZIP) or CBR (RAR), though either may be packed as the other. */
const COMIC = /\.(cbz|cbr)$/i

async function loadFoliate(): Promise<{ makeBook: (file: File) => Promise<FoliateBook> }> {
  // A runtime URL, not a module either bundler (Next's, or vitest's) should follow.
  const url = '/vendor/foliate/view.js'
  return import(/* webpackIgnore: true */ /* @vite-ignore */ url)
}

async function loadComicBook(): Promise<{ makeComicBook: (loader: ComicLoader, file: File) => FoliateBook }> {
  const url = '/vendor/foliate/comic-book.js'
  return import(/* webpackIgnore: true */ /* @vite-ignore */ url)
}

/**
 * The book foliate makes of a file. A RAR comic is unpacked here (lib/book/rar.ts);
 * a ZIP comic is named .cbz for foliate, which knows a comic only by that
 * lower-case extension and would read a .cbr or .CBZ as an EPUB.
 */
async function makeAnyBook(file: File, comic: boolean): Promise<FoliateBook> {
  if (comic && (await isRar(file))) {
    const [loader, { makeComicBook }] = await Promise.all([rarComicLoader(file), loadComicBook()])
    return makeComicBook(loader, file)
  }
  const { makeBook } = await loadFoliate()
  return makeBook(comic ? new File([file], `${file.name.replace(COMIC, '')}.cbz`, { type: file.type }) : file)
}

/** A language map ({ en: 'Title' }) or a contributor ({ name }) reduced to its words. */
function wordsOf(value: unknown): string {
  if (!value) return ''
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return value.map(wordsOf).filter(Boolean).join(', ')
  if (typeof value === 'object') {
    const v = value as Record<string, unknown>
    if ('name' in v) return wordsOf(v.name)
    const first = Object.values(v).find((x) => typeof x === 'string')
    return typeof first === 'string' ? first : ''
  }
  return String(value)
}

/** The picture formats the image route serves, recognised by their first bytes. */
function sniffImage(bytes: Uint8Array): string | null {
  const b = bytes
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg'
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png'
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'image/gif'
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45) return 'image/webp'
  const head = new TextDecoder().decode(b.subarray(0, 256)).trimStart()
  if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) return 'image/svg+xml'
  return null
}

async function imageFrom(href: string, blob: Blob | null | undefined, declared?: string): Promise<ParsedImage | null> {
  if (!blob || blob.size === 0 || blob.size > MAX_IMAGE_BYTES) return null
  const bytes = new Uint8Array(await blob.arrayBuffer())
  const mediaType = declared?.startsWith('image/') ? declared : blob.type.startsWith('image/') ? blob.type : sniffImage(bytes)
  return mediaType ? { href, mediaType, bytes } : null
}

/** foliate's contents tree, flattened with depth: what parse.ts calls the nav. */
function flatToc(items: FoliateTocItem[] | null | undefined, depth = 0, out: { title: string; href: string; depth: number }[] = []) {
  for (const item of items ?? []) {
    if (item.href) out.push({ title: (item.label ?? '').replace(/\s+/g, ' ').trim(), href: item.href, depth: Math.min(depth, 5) })
    flatToc(item.subitems, depth + 1, out)
  }
  return out
}

export async function openBook(
  file: File,
  onProgress?: (done: number, total: number) => void,
): Promise<ParsedBook> {
  // A comic is pictures: read, not narrated (no Generate).
  const comic = bookFormat(file) === 'cbz'
  let book: FoliateBook
  try {
    book = await makeAnyBook(file, comic)
  } catch {
    throw new EpubParseError('This file could not be opened as a book.')
  }
  try {
    return await readBook(book, onProgress, comic ? file.name.replace(COMIC, '').replace(/[_-]+/g, ' ') : null)
  } finally {
    book.destroy?.()
  }
}

async function readBook(
  book: FoliateBook,
  onProgress?: (done: number, total: number) => void,
  /** A comic's title (from its file name): its pages become one chapter of pictures. */
  comic: string | null = null,
): Promise<ParsedBook> {
  const comicParts: Part[] = []
  const isEpub = Boolean(book.resources?.manifest)
  const manifestType = new Map((book.resources?.manifest ?? []).map((item) => [item.href, item.mediaType]))
  const sections = book.sections
  const keyOf = (s: FoliateSection) => String(s.id)

  // Pictures by key. An EPUB's are its manifest paths, as everywhere else in
  // this app; other formats hand over blob: addresses, which are given a
  // name of their own and fetched later, once the book is known readable.
  const blobKeys = new Map<string, string>()
  const imageSource = new Map<string, () => Promise<ParsedImage | null>>()

  // Section documents, read once. A section that will not load is skipped:
  // one broken file must not cost the reader the rest of the book.
  const docs: { section: FoliateSection; key: string; body: HTMLElement; linear: boolean }[] = []
  const sheetHrefs: { href: string; section: FoliateSection }[] = []
  const inlineSheets: string[] = []
  for (const [i, section] of sections.entries()) {
    try {
      let doc: Document | null = null
      if (isEpub && section.createDocument) doc = await section.createDocument()
      else if (section.load) {
        const url = await section.load()
        const response = await fetch(url)
        const type = (response.headers.get('content-type') ?? '').split(';')[0] || 'text/html'
        const markup = await response.text()
        doc = new DOMParser().parseFromString(markup, /xml/.test(type) ? (type as DOMParserSupportedType) : 'text/html')
        if (doc.querySelector('parsererror')) doc = new DOMParser().parseFromString(markup, 'text/html')
      }
      if (!doc) continue
      const styles = stylesOf(doc)
      inlineSheets.push(...styles.inline)
      for (const href of styles.hrefs) sheetHrefs.push({ href, section })
      docs.push({ section, key: keyOf(section), body: htmlBodyOf(doc), linear: section.linear !== 'no' })
    } catch {
      // Not fatal. See above.
    }
    onProgress?.(i + 0.5, sections.length + 1)
  }

  // The book's stylesheets, by the href each section names them with.
  const stylesheets: string[] = []
  const seenSheets = new Set<string>()
  for (const { href, section } of sheetHrefs) {
    try {
      if (isEpub) {
        const path = decodeURI(section.resolveHref?.(href) ?? href).split('#')[0]
        if (seenSheets.has(path)) continue
        seenSheets.add(path)
        const text = await book.loadText?.(path)
        if (text) stylesheets.push(text)
      } else {
        if (seenSheets.has(href)) continue
        seenSheets.add(href)
        stylesheets.push(await (await fetch(href)).text())
      }
    } catch {
      // A sheet that cannot be read costs formatting, nothing else.
    }
  }
  stylesheets.push(...inlineSheets)
  const headingClasses = headingClassesFromCss(stylesheets)
  const markClasses = markClassesFromCss(stylesheets)
  const alignClasses = alignClassesFromCss(stylesheets)

  // Notes are collected from the whole book before any section is cleaned:
  // a reference in one routinely points at a notes file at the back.
  const notes = collectNotes(docs.map((d) => ({ href: d.key, html: d.body.innerHTML })))

  // Contents entries by section, each with the anchor it starts at.
  const sectionOf = (key: string | number) => {
    const k = String(key)
    return docs.find((d) => d.key === k || (isEpub && decodeURI(d.key) === decodeURI(k)))
  }
  const toc = flatToc(book.toc)
  const entriesBy = new Map<string, { title: string; fragment: string | null; depth: number }[]>()
  for (const entry of toc) {
    let target: string | number = entry.href
    let fragment: string | null = null
    try {
      const split = book.splitTOCHref?.(entry.href) ?? entry.href.split('#')
      target = split[0]
      fragment = split[1] ? String(split[1]) : null
    } catch {
      continue
    }
    const doc = sectionOf(target)
    if (!doc || !entry.title) continue
    const list = entriesBy.get(doc.key) ?? []
    list.push({ title: entry.title, fragment, depth: entry.depth })
    entriesBy.set(doc.key, list)
  }

  // Where the book says its body begins. Everything before it is a
  // candidate for front matter - only a candidate: the same rules as ever
  // decide, this is one more signal beside "the contents never named it".
  const bodyHref = book.landmarks?.find((l) => l.type?.includes('bodymatter'))?.href
  let bodyIndex = -1
  if (bodyHref) {
    try {
      const target = book.splitTOCHref?.(bodyHref)?.[0] ?? bodyHref.split('#')[0]
      const doc = sectionOf(target)
      bodyIndex = doc ? docs.indexOf(doc) : -1
    } catch {
      bodyIndex = -1
    }
  }
  const frontCandidate = (i: number) => bodyIndex > 0 && bodyIndex <= 10 && bodyIndex < docs.length / 2 && i < bodyIndex

  const { chapters, pushPart } = chapterCollector()
  for (const [i, d] of docs.entries()) {
    const resolve = (href: string): { path: string; id: string } | null => {
      const hash = href.indexOf('#')
      const path = hash < 0 ? href : href.slice(0, hash)
      const id = hash < 0 ? '' : href.slice(hash + 1)
      if (!path) return { path: d.key, id }
      if (!isEpub) return null
      try {
        return { path: decodeURI(d.section.resolveHref?.(path) ?? path).split('#')[0], id }
      } catch {
        return null
      }
    }
    const { html, bodyClass } = cleanSection(d.body, {
      docKey: d.key,
      imageKey: (src) => {
        if (src.startsWith('blob:')) {
          let key = blobKeys.get(src)
          if (!key) {
            key = `image-${blobKeys.size + 1}`
            blobKeys.set(src, key)
            const k = key
            imageSource.set(k, async () => imageFrom(k, await (await fetch(src)).blob()))
          }
          return key
        }
        if (!isEpub || /^[a-z][a-z0-9+.-]*:/i.test(src)) return null
        const target = resolve(src)
        if (!target) return null
        const key = target.path
        if (!imageSource.has(key)) {
          imageSource.set(key, async () =>
            manifestType.get(key)?.startsWith('image/') ? imageFrom(key, await book.loadBlob?.(key), manifestType.get(key)) : null,
          )
        }
        return key
      },
      linkTarget: (href) => {
        if (/^(https?:\/\/|mailto:)/i.test(href)) return href
        // A Kindle book's own way of pointing into itself (filepos:, kindle:pos:).
        if (!isEpub && /^(filepos|kindle):/i.test(href)) {
          try {
            const [index, id] = book.splitTOCHref?.(href) ?? []
            return index === undefined ? null : `book:${index}${id ? `#${id}` : ''}`
          } catch {
            return null
          }
        }
        if (/^[a-z][a-z0-9+.-]*:/i.test(href)) return null
        const target = resolve(href)
        return target ? `book:${target.id ? `${target.path}#${target.id}` : target.path}` : null
      },
      noteFor: (href) => {
        const key = noteKey(d.key, href)
        return key ? notes.get(key) : undefined
      },
    })

    const entries = entriesBy.get(d.key) ?? []
    const cuts = entries.filter((e) => e.fragment).map((e) => e.fragment as string)
    const pieces = entries.length > 1 && cuts.length > 0 ? cutAt(html, cuts) : [{ from: null, html }]
    // An anchor the cleaned section no longer has (one set on <body>) opens it.
    const found = new Set(pieces.map((piece) => piece.from))
    const linear = d.linear && !frontCandidate(i)
    for (const [p, piece] of pieces.entries()) {
      const stored = partHtml(piece.html, bodyClass)
      // Walked exactly as the reader will walk it: parsed from the string it
      // will be served as, so both see the same nodes.
      const holder = document.createElement('div')
      holder.innerHTML = stored
      const { text, blocks, anchors } = walkSection(holder as unknown as WEl, {
        headingClasses,
        markClasses,
        alignClasses,
        docHref: d.key,
      })
      const part: Part = {
        text,
        blocks,
        html: stored,
        targets: [
          ...Object.entries(anchors).map(([id, at]) => ({ key: `${d.key}#${id}`, at })),
          ...(p === 0 ? [{ key: d.key, at: 0 }] : []),
        ],
      }
      // Which contents entry this piece opens: the one at its anchor, or for
      // the first piece of a section, its only (or unanchored) entry.
      const entry =
        piece.from !== null
          ? entries.find((e) => e.fragment === piece.from)
          : entries.length === 1 || entries.every((e) => !e.fragment)
            ? entries[0]
            : entries.find((e) => !e.fragment || !found.has(e.fragment))
      if (comic) comicParts.push(part)
      else pushPart(entry ? entry.title : null, part, entry?.depth ?? 0, linear)
    }
    onProgress?.(sections.length / 2 + (i + 1) / 2, sections.length + 1)
  }

  if (comic && comicParts.length > 0) {
    chapters.push({ title: comic, depth: 0, parts: comicParts, unnamed: false, linear: true })
  }

  const coverHref = book.resources?.cover?.href ?? 'cover'
  const parsed = await assembleBook({
    // A comic's metadata title is its file name; the name without the extension reads better.
    title: comic ?? (wordsOf(book.metadata?.title).trim() || 'Untitled'),
    imageOnly: comic !== null,
    author: wordsOf(book.metadata?.author ?? book.metadata?.creator).trim() || null,
    chapters,
    loadCover: async () => {
      try {
        return await imageFrom(coverHref, (await book.getCover?.()) ?? null, manifestType.get(coverHref))
      } catch {
        return null
      }
    },
    loadImage: async (href) => {
      try {
        return (await imageSource.get(href)?.()) ?? null
      } catch {
        return null
      }
    },
  })
  onProgress?.(sections.length + 1, sections.length + 1)
  return { ...parsed, css: cleanBookCss(stylesheets) }
}

