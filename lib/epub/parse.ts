import JSZip from 'jszip'
import { findOpfPath, parseOpf, resolveHref } from './opf'
import { parseNavDocument, parseNcx, type NavEntry } from './nav'
import { htmlToText, type Block } from './html-to-text'
import { alignClassesFromCss, headingClassesFromCss, markClassesFromCss } from './css'
import { collectNotes } from './notes'
import type { ChapterMatter, LinkRange } from '@/lib/db/schema'
import { cleanupTextWithMap } from '@/lib/text/cleanup'

export type ParsedChapter = {
  index: number
  title: string
  text: string
  /** The chapter's structure, as ranges over `text`. */
  blocks: Block[]
  /** Nesting level from the book's own contents list; 0 is top level. */
  depth: number
  /** Where this sits relative to the book: its text, or apparatus. */
  matter: ChapterMatter
  /**
   * The chapter's own markup, cleaned, for the reader to show as the book
   * set it. Absent for a chapter read without it (this file's EPUB path).
   * Walking it gives `text` before cleanup - see lib/book/text-walk.ts.
   */
  html?: string
}

export type ParsedImage = {
  /** The manifest path, which is also how chapter markup refers to it. */
  href: string
  mediaType: string
  bytes: Uint8Array
}

export type ParsedBook = {
  title: string
  author: string | null
  chapters: ParsedChapter[]
  /** Null when the EPUB declares no cover, or declares one that is not an image. */
  cover: ParsedImage | null
  /** Every picture the text refers to, deduplicated by href. */
  images: ParsedImage[]
  /** The book's stylesheets, cleaned and scoped (lib/book/css-clean.ts); absent without markup. */
  css?: string
}

/**
 * Ceiling on a single picture. Covers are typically 100-400KB; anything past
 * this is a scan nobody needs at full size on a shelf, and it would be
 * carried in a request body and then held in Postgres forever. Skipped rather
 * than downscaled: resizing in the browser is a different feature, and a
 * missing cover degrades to the typographic card the shelf already draws.
 */
/**
 * The title given to a leading spine document the contents list never names.
 *
 * Exported because it is not merely a label: it is the signal that a run of
 * documents sits in front of everything the contents list knows about, which
 * is what a cover, a title page and a copyright page all have in common.
 */
export const FRONT_MATTER_TITLE = 'Front Matter'

/**
 * A PDF's page starts are targets named `page-<label>` (lib/pdf/open.ts); a
 * label has none of the characters a document path or an id carries, so an
 * EPUB's `page-1.xhtml` is never one.
 */
export const PAGE_TARGET = /^page-([^./#:\s]{1,16})$/

/** The title given to closing pages a PDF's outline does not name (lib/pdf/open.ts). */
export const BACK_MATTER_TITLE = 'Back Matter'

/**
 * A title reduced to the words that carry meaning.
 *
 * Publishers decorate: "Copyright Page", "Copyright Notice", "Half Title
 * page", "Dedication Page". Matching the raw string meant each of those
 * missed, and a miss at the front of a book is not a near-miss - the front
 * run stops at the first chapter that is not apparatus, so one unmatched
 * page hides every page behind it. Measured across ten books, this was the
 * single largest cause of front matter reaching the reader.
 */
function apparatusKey(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+(page|pages|notice)$/, '')
    .trim()
}

/**
 * Titles that name a piece of apparatus rather than a piece of the book.
 *
 * Matched against apparatusKey, so "Copyright Page" and "Copyright Notice"
 * both arrive here as "copyright". Every entry was taken from a real book;
 * none is speculative.
 */
const FRONT_MATTER_TITLES =
  /^(cover|title|half title|full title|copyright|imprint|colophon|contents|table of contents|toc|frontispiece|series page|dedication|epigraph|acknowledge?ments?|about the authors?|about this ebook|about the ebook|epub information|list of (illustrations|figures|tables|abbreviations)|illustrations|figures|tables|disclaimer|legal|legal notice|permissions|credits|www packtpub com|support files ebooks discount offers and more|why subscribe|free access for packt account holders|about the reviewers?|reader feedback|customer support|downloading the example code|downloading the colou?r images of this book|errata|piracy|praise for\b.*|advance praise\b.*|also by\b.*|other books\b.*|books? by\b.*|a note (on|to)\b.*|note to the reader|fmatter|front ?matter|support files\b.*|why subscribe\b.*|about this (study )?guide|about this book)$/

/**
 * Titles that name the apparatus a book closes with.
 *
 * Not the same list as the front, and not the same treatment: an index or
 * a licence agreement is unreadable aloud, but acknowledgments and an
 * author note are real pages somebody may want to read. These stay in the
 * contents list and in the running text; they are only kept off the
 * timeline.
 *
 * Appendices are deliberately absent. They are as often a chapter of the
 * book as they are apparatus, and silently refusing to narrate one would
 * be the worse mistake.
 */
const BACK_MATTER_TITLES =
  /^(index(es|ices)?|about the authors?|about the book|acknowledge?ments?\b.*|sources?|bibliography|references\b.*|works cited|further reading|reading list|glossary|end ?notes?|foot ?notes?|notes?|annexures?|annexes?|addendum|colophon|back ?matter|abbreviations|image sources|picture credits|photo credits|illustration credits|index of\b.*|imprint|copyright|credits?|permissions?|(end user )?licen[sc]e agreement|eula|also by\b.*|books? by\b.*|other books\b.*|advertisements?|ads?|buy the book|connect with\b.*|newsletter sign ?up|join\b.*|discover more\b.*|more from\b.*|about the publisher|(the )?(full )?project gutenberg\b.*)$/

/** A title the front of a book uses for apparatus: for lib/pdf/matter.ts, which judges single pages. */
export const isFrontTitle = (title: string): boolean => FRONT_MATTER_TITLES.test(apparatusKey(title))

/** A title the back of a book uses for apparatus. */
export const isBackTitle = (title: string): boolean => BACK_MATTER_TITLES.test(apparatusKey(title))

/**
 * A copyright page announces itself, whatever the contents list calls it.
 *
 * The title rules only work when the book names its apparatus. One book
 * names its copyright page after the book - "How to Day Trade for a
 * Living" - which matches nothing, so the page went into the running text
 * with its three copyright lines and its disclaimer. The notice itself is
 * the reliable signal: no chapter of a book carries one.
 */
const COPYRIGHT_NOTICE = /\u00a9|\(c\)\s*\d{4}|all rights reserved|\bisbn\b/i

/**
 * How long a run of apparatus can be before it is simply a chapter.
 *
 * A title page, a copyright page and a contents list are all short. A
 * chapter is not. This is what stops the sweep below from reaching past
 * the start of the book on the strength of one stray word.
 */
/** Title text reduced to the letters, so punctuation and case cannot matter. */
function titleKey(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

/**
 * Whether a chapter is named after the book itself.
 *
 * A prefix rather than an equality: the contents list routinely carries
 * the title without its subtitle, and the OPF carries both. Bounded below
 * so a one-word book title cannot make every chapter a title page.
 */
function looksLikeTitleOf(chapterTitle: string, bookTitle: string): boolean {
  const a = titleKey(chapterTitle)
  const b = titleKey(bookTitle)
  if (a.length < 8 || b.length < 8) return false
  return a === b || b.startsWith(a) || a.startsWith(b)
}

const MAX_APPARATUS_CHARS = 6000

/**
 * How short a final page has to be to read as a sign-off rather than a
 * chapter. Measured: a publisher's end page runs a few hundred
 * characters, while the shortest real closing chapter in ten books is
 * several thousand.
 */
const MAX_SIGNOFF_CHARS = 1500

/**
 * Sections that are the book beginning, whatever else they look like.
 *
 * A preface is front matter to a typesetter and the first page to a reader,
 * and a reader is who this is for. Checked before everything else so no
 * other rule can reach them.
 */
const BODY_TITLES = /^(preface|foreword|forward|prologue|introduction)\b/i

export const MAX_IMAGE_BYTES = 3_000_000

export class EpubParseError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'EpubParseError'
  }
}

const MIN_TOTAL_CHARS = 200

function dirOf(p: string): string {
  return p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : ''
}

/**
 * A manifest path from an href in markup.
 *
 * Fragments and queries are not part of the file's name, and percent-encoding
 * has to come off or "my%20cover.jpg" will not match the zip entry that is
 * actually called "my cover.jpg".
 */
/** Marks a link into the book while it is still a `path#id`, before it is resolved. */
const IN_BOOK = 'book:'
const WEB_LINK = /^(https?:\/\/|mailto:)/i

/**
 * A link as the extractor found it, resolved against its document: a web
 * address kept as it is, a place in the book as `book:path#id`, and any
 * other scheme (javascript:, data:, a local file) dropped.
 */
function linkFrom(link: LinkRange, docHref: string, docDir: string): LinkRange[] {
  const href = link.href ?? ''
  if (WEB_LINK.test(href)) return [link]
  if (/^[a-z][a-z0-9+.-]*:/i.test(href)) return []
  const hash = href.indexOf('#')
  const path = hash < 0 ? href : href.slice(0, hash)
  const id = hash < 0 ? '' : href.slice(hash + 1)
  const file = path ? resolveHref(docDir, stripFragment(path)) : docHref
  return [{ start: link.start, end: link.end, href: `${IN_BOOK}${id ? `${file}#${id}` : file}` }]
}

function stripFragment(src: string): string {
  const withoutHash = src.split('#')[0].split('?')[0]
  try {
    return decodeURIComponent(withoutHash)
  } catch {
    return withoutHash
  }
}

async function readText(zip: JSZip, path: string): Promise<string> {
  const file = zip.file(path)
  if (!file) throw new EpubParseError(`EPUB is missing a declared file: ${path}`)
  return file.async('string')
}

/**
 * Bytes for a declared image, or null.
 *
 * Never throws. A book with a broken cover reference is still a perfectly
 * good book, and refusing the whole upload over a picture would be a poor
 * trade - the shelf falls back to the typographic card it already draws.
 */
async function readImage(
  zip: JSZip,
  item: { href: string; mediaType: string },
): Promise<ParsedImage | null> {
  const file = zip.file(item.href)
  if (!file) return null
  try {
    const bytes = await file.async('uint8array')
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_IMAGE_BYTES) return null
    return { href: item.href, mediaType: item.mediaType, bytes }
  } catch {
    return null
  }
}

export async function parseEpub(
  data: ArrayBuffer | Uint8Array,
  onProgress?: (done: number, total: number) => void,
): Promise<ParsedBook> {
  let zip: JSZip
  try {
    zip = await JSZip.loadAsync(data)
  } catch {
    throw new EpubParseError('This file is not a valid EPUB archive.')
  }

  const containerXml = zip.file('META-INF/container.xml')
  if (!containerXml) {
    throw new EpubParseError(
      'This file is not a valid EPUB: META-INF/container.xml is missing.',
    )
  }

  const opfPath = findOpfPath(await containerXml.async('string'))
  const pkg = parseOpf(await readText(zip, opfPath), opfPath)

  let nav: NavEntry[] = []
  if (pkg.navItem) {
    nav = parseNavDocument(
      await readText(zip, pkg.navItem.href),
      dirOf(pkg.navItem.href),
    )
  } else if (pkg.ncxItem) {
    nav = parseNcx(await readText(zip, pkg.ncxItem.href), dirOf(pkg.ncxItem.href))
  }

  const navByHref = new Map<string, NavEntry[]>()
  for (const entry of nav) {
    const list = navByHref.get(entry.href) ?? []
    list.push(entry)
    navByHref.set(entry.href, list)
  }

  const { chapters, pushPart } = chapterCollector()

  /**
   * The slice of a document between two offsets, with its pictures carried
   * across and rebased onto it.
   *
   * Rebasing twice is not an accident: once for where the slice starts, and
   * once for the leading whitespace `trim` removes. Skipping the second would
   * push every picture in a nav-split chapter a few characters late, which is
   * enough to land it after the wrong paragraph.
   */
  const slicePart = (
    text: string,
    blocks: Block[],
    docDir: string,
    from: number,
    to: number,
    doc: { href: string; anchors: Record<string, number> },
  ): Part => {
    const raw = text.slice(from, to)
    const lead = raw.length - raw.trimStart().length
    const trimmed = raw.trim()
    const shift = from + lead
    const clamp = (n: number) => Math.max(0, Math.min(n - shift, trimmed.length))
    // An anchor on a cut belongs to the part that starts there.
    const inside = (at: number) => at >= from && (at < to || to === text.length)
    const targets = Object.entries(doc.anchors)
      .filter(([, at]) => inside(at))
      .map(([id, at]) => ({ key: `${doc.href}#${id}`, at: clamp(at) }))
    if (from === 0) targets.push({ key: doc.href, at: 0 })
    return {
      text: trimmed,
      targets,
      blocks: blocks
        // A zero-width block (a rule, a picture) has start === end, so the
        // range test has to admit it at the slice's own end.
        .filter((b) => b.start >= from && b.start <= to && b.end <= to)
        .map((b) => ({
          ...b,
          start: clamp(b.start),
          end: clamp(b.end),
          // Resolved against the document that referred to it, the same as
          // every other href in this file.
          ...(b.href ? { href: resolveHref(docDir, stripFragment(b.href)) } : {}),
          ...(b.links ? { links: b.links.flatMap((l) => linkFrom(l, doc.href, docDir)) } : {}),
        })),
    }
  }

  /**
   * The book's own stylesheets, read once for the heading sizes in them.
   *
   * A stylesheet that cannot be read costs the size signal and nothing
   * else - the extractor still has real heading tags, bold whole
   * paragraphs and the spine to go on - so a missing or broken one must
   * never fail the upload.
   */
  const stylesheets: string[] = []
  for (const item of pkg.manifest.values()) {
    if (item.mediaType !== 'text/css') continue
    try {
      stylesheets.push(await readText(zip, item.href))
    } catch {
      // Not fatal. See above.
    }
  }
  const headingClasses = headingClassesFromCss(stylesheets)
  const markClasses = markClassesFromCss(stylesheets)
  const alignClasses = alignClassesFromCss(stylesheets)

  const total = pkg.spine.length
  // Read once, up front: a note reference in one document routinely points
  // at a notes file at the back, so notes are collected from the whole book
  // before any document is extracted.
  const spineHtml: string[] = []
  for (const doc of pkg.spine) spineHtml.push(await readText(zip, doc.href).catch(() => ''))
  const notes = collectNotes(pkg.spine.map((doc, i) => ({ href: doc.href, html: spineHtml[i] })))
  for (let i = 0; i < total; i += 1) {
    const doc = pkg.spine[i]
    const { text, anchors, blocks } = htmlToText(spineHtml[i], {
      headingClasses,
      markClasses,
      alignClasses,
      notes,
      docHref: doc.href,
    })
    const docDir = dirOf(doc.href)
    const entries = navByHref.get(doc.href) ?? []

    if (entries.length === 0) {
      pushPart(null, slicePart(text, blocks, docDir, 0, text.length, { href: doc.href, anchors }), 0, doc.linear)
    } else if (entries.length === 1 || entries.every((e) => !e.fragment)) {
      pushPart(
        entries[0].title,
        slicePart(text, blocks, docDir, 0, text.length, { href: doc.href, anchors }),
        entries[0].depth,
        doc.linear,
      )
    } else {
      // NOTE: htmlToText's anchor offsets can, for an empty inline element
      // carrying an id positioned last in its block, report an offset one
      // past the end of `text`. Clamp before using it so a slice never lands
      // past the string and silently produces an empty chapter.
      const cuts = entries
        .map((e) => ({
          title: e.title,
          depth: e.depth,
          at:
            e.fragment != null
              ? e.fragment in anchors
                ? Math.min(anchors[e.fragment], text.length)
                : null
              : 0,
        }))
        .filter((c): c is { title: string; depth: number; at: number } => c.at !== null)
        .sort((a, b) => a.at - b.at)

      if (cuts.length === 0 || cuts[0].at > 0) {
        pushPart(
          cuts.length === 0 ? entries[0].title : null,
          slicePart(text, blocks, docDir, 0, cuts[0]?.at ?? text.length, { href: doc.href, anchors }),
          entries[0].depth,
          doc.linear,
        )
      }
      for (let c = 0; c < cuts.length; c += 1) {
        const end = c + 1 < cuts.length ? cuts[c + 1].at : text.length
        pushPart(
          cuts[c].title,
          slicePart(text, blocks, docDir, cuts[c].at, end, { href: doc.href, anchors }),
          cuts[c].depth,
          doc.linear,
        )
      }
    }

    onProgress?.(i + 1, total)
  }

  const mediaTypeOf = new Map([...pkg.manifest.values()].map((item) => [item.href, item.mediaType]))
  return assembleBook({
    title: pkg.title,
    author: pkg.author,
    chapters,
    loadCover: async () => (pkg.coverItem ? readImage(zip, pkg.coverItem) : null),
    loadImage: async (href) => {
      const mediaType = mediaTypeOf.get(href)
      return mediaType?.startsWith('image/') ? readImage(zip, { href, mediaType }) : null
    },
  })
}

/**
 * `targets` are the places in this part a link can lead to: every id the
 * document set, by `path#id`, and the document itself, by `path`, where
 * the part opens it.
 */
export type Part = {
  text: string
  blocks: Block[]
  targets: { key: string; at: number }[]
  /**
   * The part's own cleaned markup (lib/book/clean.ts), when it was opened
   * through foliate. Its walk (lib/book/text-walk.ts) is `text` exactly.
   */
  html?: string
}
export type DraftChapter = {
  title: string
  depth: number
  parts: Part[]
  /** True when the contents list never named this document. */
  unnamed: boolean
  /** False when the spine marks it `linear="no"`. */
  linear: boolean
}

/**
 * Chapters as the contents list cuts them, built one part at a time. An
 * unnamed part joins the chapter above it; the first one, with nothing
 * above, becomes the front matter.
 */
export function chapterCollector(): {
  chapters: DraftChapter[]
  pushPart: (title: string | null, part: Part, depth?: number, linear?: boolean) => void
} {
  const chapters: DraftChapter[] = []
  const pushPart = (title: string | null, part: Part, depth = 0, linear = true): void => {
    if (!part.text) return
    if (title === null && chapters.length > 0) {
      // Absorbed into the chapter above; a trailing unnamed fragment does
      // not change what that chapter is.
      chapters[chapters.length - 1].parts.push(part)
      return
    }
    chapters.push({
      title: title ?? FRONT_MATTER_TITLE,
      depth,
      parts: [part],
      unnamed: title === null,
      linear,
    })
  }
  return { chapters, pushPart }
}

/**
 * Everything after the contents list has cut a book into chapters, shared by
 * every way of opening one (this file's own EPUB reader, and lib/book/open.ts
 * through foliate): cleanup and offsets, matter, heading levels, pictures,
 * links and note labels.
 */
export async function assembleBook(book: {
  title: string
  author: string | null
  chapters: DraftChapter[]
  loadCover: () => Promise<ParsedImage | null>
  /** A picture by the href chapter markup uses for it, or null. */
  loadImage: (href: string) => Promise<ParsedImage | null>
  /**
   * A book of pictures (a comic): read, never narrated, so a chapter with
   * no words is kept and a book with none is not refused.
   */
  imageOnly?: boolean
}): Promise<ParsedBook> {
  const { chapters } = book


  /**
   * Apparatus rather than the book: a cover, a title page, a copyright
   * page, a contents list.
   *
   * Three signals, and a book only has to trip one. `unnamed` is the
   * strongest in practice - a document the contents list never mentions,
   * sitting before everything it does mention, is almost always apparatus,
   * and it is how the plain "Front Matter" lump arises in the first place.
   */
  /**
   * A chapter that is apparatus rather than a piece of the book.
   *
   * `text` is optional because this is asked twice: once from the titles
   * alone while chapters are still being built, and again afterwards when
   * the prose exists and a copyright notice can be seen.
   */
  const isApparatus = (c: {
    title: string
    unnamed: boolean
    linear: boolean
    text?: string
  }): boolean => {
    const title = c.title.trim()
    // A preface is front matter to a typesetter and page one to a reader.
    if (BODY_TITLES.test(title)) return false
    if (c.unnamed || !c.linear || FRONT_MATTER_TITLES.test(apparatusKey(title))) return true
    // A chapter named after the book is the title page. Compared loosely
    // because the contents list usually carries the title without its
    // subtitle: "How to Day Trade for a Living" against "How to Day Trade
    // for a Living: Tools, Tactics, Money Management...".
    if (title && looksLikeTitleOf(title, book.title)) return true
    return c.text !== undefined && c.text.length <= MAX_APPARATUS_CHARS && COPYRIGHT_NOTICE.test(c.text)
  }

  /** Apparatus a book closes with: an index, sources, a licence. */
  /**
   * Apparatus a book closes with.
   *
   * The FRONT list counts here too. A contents list or a copyright page is
   * apparatus wherever it sits, and several books put one at the back -
   * one ends on "Table of Contents" then "Copyright". Position is what
   * decides the label; the lists only decide that it is not prose.
   */
  const isClosing = (c: { title: string }): boolean => {
    if (BODY_TITLES.test(c.title.trim())) return false
    const key = apparatusKey(c.title)
    return BACK_MATTER_TITLES.test(key) || FRONT_MATTER_TITLES.test(key)
  }


  /** Where each link target landed, once chapters and their cleanup exist. */
  const targetsByKey = new Map<string, { chapter: number; at: number }>()
  /** Each chapter's page starts, by offset into its cleaned text. */
  const pageStarts = new Map<number, { label: string; at: number }[]>()
  const assembled = chapters
    .map((c, index) => {
      // Parts are joined with a blank line, so each one's pictures shift by
      // everything already written plus that separator. Done here rather than
      // in pushPart because a part does not know its own position until the
      // chapter is complete.
      const texts: string[] = []
      const chapterBlocks: Block[] = []
      const chapterTargets: { key: string; at: number }[] = []
      let at = 0
      for (const part of c.parts) {
        if (texts.length > 0) at += 2
        for (const b of part.blocks) {
          chapterBlocks.push({ ...b, start: b.start + at, end: b.end + at })
        }
        for (const t of part.targets) chapterTargets.push({ key: t.key, at: t.at + at })
        texts.push(part.text)
        at += part.text.length
      }
      // Cleaned HERE, in the browser, and the blocks remapped through it.
      //
      // The server cleans too, and cleanupText CHANGES LENGTHS - it deletes
      // citations and URLs and collapses whitespace. Sending uncleaned text
      // with offsets measured against it meant every block and every
      // emphasis span after the first citation pointed a few characters
      // early, which surfaced as words split mid-syllable and characters
      // vanishing between them. Cleaning once here makes the server's own
      // pass the identity, so both sides index the same string.
      const { text, map } = cleanupTextWithMap(texts.join('\n\n'))
      const mapped = (offset: number) => map[Math.max(0, Math.min(offset, map.length - 1))] ?? 0
      for (const t of chapterTargets) {
        if (!targetsByKey.has(t.key)) targetsByKey.set(t.key, { chapter: index, at: mapped(t.at) })
        const label = PAGE_TARGET.exec(t.key)?.[1]
        if (label) pageStarts.set(index, [...(pageStarts.get(index) ?? []), { label, at: mapped(t.at) }])
      }

      return {
        index,
        title: c.title,
        depth: c.depth,
        ...(c.parts.every((part) => part.html !== undefined) ? { html: c.parts.map((part) => part.html).join('') } : {}),
        // Provisional. Narrowed to a run at each END once every chapter
        // exists, because only position can tell apparatus from a chapter
        // that merely shares its name.
        matter: (isClosing(c) ? 'back' : 'body') as ChapterMatter,
        // Carried through so the run pass below can ask isApparatus again
        // with the prose in hand - a copyright notice is only visible once
        // the chapter's text has been assembled.
        unnamed: c.unnamed,
        linear: c.linear,
        text,
        blocks: chapterBlocks
          .map((b) => ({
            ...b,
            start: mapped(b.start),
            end: mapped(b.end),
            marks: b.marks
              .map((m) => ({
                ...m,
                // Marks are relative to their block, so they travel through
                // the map in the block's coordinate space, not their own.
                start: mapped(b.start + m.start) - mapped(b.start),
                end: mapped(b.start + m.end) - mapped(b.start),
              }))
              .filter((m) => m.end > m.start),
            // Formulas likewise: cleanup can delete inside a formula's words
            // (a "[ 1 ]" reads as a citation), which left ranges running
            // past the end of their block.
            ...(b.links
              ? {
                  links: b.links
                    .map((l) => ({
                      ...l,
                      start: mapped(b.start + l.start) - mapped(b.start),
                      end: mapped(b.start + l.end) - mapped(b.start),
                    }))
                    .filter((l) => l.end > l.start),
                }
              : {}),
            ...(b.notes
              ? {
                  notes: b.notes.map((n) => ({ ...n, at: mapped(b.start + n.at) - mapped(b.start) })),
                }
              : {}),
            ...(b.maths
              ? {
                  maths: b.maths
                    .map((m) => ({
                      ...m,
                      start: mapped(b.start + m.start) - mapped(b.start),
                      end: mapped(b.start + m.end) - mapped(b.start),
                    }))
                    .filter((m) => m.end > m.start),
                }
              : {}),
          }))
          .filter((b) => b.start >= 0 && b.end <= text.length && b.end >= b.start),
      }
    })
    .filter((c) => c.text.length > 0 || (book.imageOnly && c.html !== undefined))
    .map((c) => {
      // A page begins in the block that holds its first words: the reader
      // takes a reader there by the block's offset.
      const starts = pageStarts.get(c.index)
      if (!starts) return c
      const blocks = c.blocks.map((b) => ({ ...b }))
      for (const { label, at } of starts) {
        const block = blocks.find((b) => b.end > at) ?? blocks[blocks.length - 1]
        if (block) block.pages = [...(block.pages ?? []), label]
      }
      return { ...c, blocks }
    })
    .map((c, index) => ({ ...c, index }))

  /**
   * Apparatus is a run at each END, never a property a chapter carries on
   * its own.
   *
   * The book runs from the first chapter that is not apparatus to the last
   * one that is not, and everything between them is the book whatever it
   * is called. This is the whole safety of the thing: this book has "Notes"
   * sections sitting between chapters, and a title rule alone would lift
   * them out of the middle of someone's reading.
   */
  const isBody = (c: { matter: ChapterMatter }) => c.matter === 'body'

  /**
   * The leading run, asked again now that the prose exists.
   *
   * Deliberately still "stop at the first chapter that is not apparatus".
   * Sweeping forward to the last apparatus near the top would have fixed
   * one book by breaking the rule that protects every other: a "Contents"
   * or "Copyright" sitting BETWEEN two chapters would take the chapters
   * before it along with it. The fix belongs in recognising the page, not
   * in loosening the run.
   */
  let frontEnd = -1
  for (let i = 0; i < assembled.length; i += 1) {
    if (!isApparatus(assembled[i])) break
    frontEnd = i
  }

  const bodyStart = frontEnd + 1

  /**
   * The closing run, walked back from the end.
   *
   * A book may sign off with a page no list can know - a publisher's
   * colophon, "FT Press". Left unrecognised it does not merely stay in the
   * book, it stops the walk before it starts, and the index and the
   * references behind it are narrated too. So exactly one short
   * unrecognised page at the very end may begin the run, and only if real
   * apparatus is found behind it. One, because it cannot then chain
   * through a run of short closing chapters that are actually prose.
   */
  let cursor = assembled.length - 1
  const last = assembled[cursor]
  if (
    last &&
    !isClosing(last) &&
    !BODY_TITLES.test(last.title.trim()) &&
    last.text.length <= MAX_SIGNOFF_CHARS
  ) {
    cursor -= 1
  }

  let backStart = assembled.length
  while (cursor >= bodyStart && isClosing(assembled[cursor])) {
    backStart = cursor
    cursor -= 1
  }
  // Nothing recognised behind it means the sign-off was just the last
  // chapter of the book.
  const bodyEnd = backStart - 1

  // Nothing left between the two runs: every chapter looked like
  // apparatus, which means the detection is wrong rather than the book
  // being empty. Showing a reader a copyright page is a far smaller
  // failure than showing them nothing, so the whole thing stays readable
  // and narratable.
  const noBody = bodyStart > bodyEnd

  for (const c of assembled) {
    if (noBody) {
      c.matter = 'body'
    } else if (c.index < bodyStart) {
      c.matter = 'front'
    } else if (c.index > bodyEnd) {
      c.matter = 'back'
    } else {
      c.matter = 'body'
    }
  }

  /**
   * A chapter's first heading is that chapter's title, and outranks the
   * headings under it.
   *
   * Books that mark headings only by size routinely give the chapter title
   * and the sections beneath it the SAME size - this one sets both at
   * 1.29em - so the size ladder alone renders a chapter opening no larger
   * than the first section inside it. Position supplies what the
   * stylesheet does not.
   *
   * Only ever a promotion, and only from below: a title the book already
   * set larger than its sections keeps the level it earned.
   */
  for (const c of assembled) {
    const first = c.blocks.find((b) => b.end > b.start)
    if (first && (first.kind === 'h2' || first.kind === 'h3')) first.kind = 'h1'
  }

  const totalChars = assembled.reduce((sum, c) => sum + c.text.length, 0)
  if (totalChars < MIN_TOTAL_CHARS && !book.imageOnly) {
    throw new EpubParseError(
      'This EPUB contains no readable text. Image-only books (such as comics or scanned pages) cannot be narrated.',
    )
  }

  // Last, and only once the book is known to be readable: there is no point
  // carrying pictures for an upload that is about to be refused.
  const cover = await book.loadCover()

  // Deduplicated by href, because a single decorative rule can be referenced
  // from every chapter in the book, and storing it per reference would
  // multiply the one cost this whole design was chosen to keep small.
  const byHref = new Map<string, ParsedImage>()
  for (const chapter of assembled) {
    for (const ref of chapter.blocks) {
      if (ref.kind !== 'figure' || !ref.href) continue
      if (byHref.has(ref.href)) continue
      // Null for a file the book never declared, or one that is not a
      // picture: that is the book's bug, not the reader's, and there is no
      // media type to serve it with, so its <img> simply does not appear.
      const image = await book.loadImage(ref.href)
      if (image) byHref.set(ref.href, image)
    }
  }

  // A link into the book leads to where its target landed; one whose
  // target was never extracted (a page in the nav, a skipped note) leads
  // nowhere, so it is no longer a link.
  for (const chapter of assembled) {
    for (const b of chapter.blocks) {
      if (!b.links) continue
      const links = b.links.flatMap((l) => {
        if (!l.href?.startsWith(IN_BOOK)) return [l]
        const to = targetsByKey.get(l.href.slice(IN_BOOK.length))
        return to ? [{ start: l.start, end: l.end, chapter: to.chapter, at: to.at }] : []
      })
      if (links.length > 0) b.links = links
      else delete b.links
    }
  }

  // A note's marker is always a number. Where a chapter's references use
  // the book's own numbers they stay, since the notes section prints them
  // too; where any is a symbol ("*", "†"), the chapter's notes are numbered
  // in order, so no two read the same.
  for (const chapter of assembled) {
    const notes = chapter.blocks.flatMap((b) => b.notes ?? [])
    if (notes.every((n) => /^\d+$/.test(n.label))) continue
    notes.forEach((n, i) => (n.label = String(i + 1)))
  }

  return {
    title: book.title,
    author: book.author,
    chapters: assembled,
    cover,
    images: [...byHref.values()],
  }
}
