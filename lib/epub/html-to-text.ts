import { parse as parseHtml } from 'node-html-parser'
import type { TableData, MathRange } from '@/lib/db/schema'
import { MATH_ATTRIBUTES, MATH_ELEMENTS } from '@/lib/reader/mathml'
import { NOTE_MARKER, isNoteRef, noteKey } from './notes'
import type { LinkRange, NoteRange } from '@/lib/db/schema'

/**
 * A node from either parser this walks: node-html-parser (the server and
 * most tests) or the browser's own DOM (upload through foliate, and the
 * reader, which walks the very nodes it shows). Only what both share is
 * used, so one walk defines a character offset in both places.
 */
export type WNode = {
  nodeType: number
  textContent: string | null
  childNodes: ArrayLike<WNode> & Iterable<WNode>
  parentNode: WNode | null
}
export type WEl = WNode & {
  localName?: string
  getAttribute(name: string): string | null | undefined
  querySelector(selector: string): WEl | null
  querySelectorAll(selector: string): ArrayLike<WEl> & Iterable<WEl>
  nextElementSibling: WEl | null
  attributes: unknown
}

const ELEMENT = 1
const TEXT = 3

/** The lower-case tag name, the same from either parser (`m:math` stays prefixed in both). */
export function tagOf(node: WNode | null | undefined): string {
  return ((node as WEl | null)?.localName ?? '').toLowerCase()
}

/** Attributes as name/value pairs: an object in node-html-parser, a NamedNodeMap in the DOM. */
function attrEntries(el: WEl): [string, string][] {
  const attrs = el.attributes as Record<string, string> | ArrayLike<{ name: string; value: string }>
  if (attrs && typeof (attrs as ArrayLike<unknown>).length === 'number') {
    return Array.from(attrs as ArrayLike<{ name: string; value: string }>, (a) => [a.name, a.value])
  }
  return Object.entries((attrs ?? {}) as Record<string, string>)
}

const BLOCK_TAGS = new Set([
  'p', 'div', 'section', 'article', 'aside', 'blockquote', 'pre',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'li', 'tr', 'td', 'th', 'figcaption', 'header', 'footer', 'main', 'hr', 'center',
  'dl', 'dt', 'dd',
])

// `img` is handled explicitly in visit(): it contributes no text, but its
// POSITION is what lets the reader put the picture back where the author put
// it. `svg` stays skipped for text - <text> inside one is an axis label, not
// prose - while its nested <image> is still collected.
const SKIP_TAGS = new Set(['script', 'style', 'head', 'title', 'svg', 'audio', 'video'])

/**
 * The marks that close a proof, an example or a definition (∎ □ ■ ⊠ △ ♦):
 * a formula holding only one of these is a tombstone, not mathematics.
 */
const TOMBSTONE = /^\s*[∎□■⊠▢◻◼△▲▴◇◆♦◊⧫]\s*$/

// Notes themselves are shown beside their references (lib/epub/notes.ts),
// not where the book parked them.
const SKIP_EPUB_TYPES = new Set(['pagebreak', 'footnote', 'rearnote', 'endnote'])

/**
 * A decorative glyph a book prints before a heading, and the space after it.
 *
 * Geometric shapes, bullets, stars, card suits and dingbats - the little
 * square in "\u25a0 18. Support and Resistance". On the page it is an ornament
 * the eye skips. In this app it is neither: it survives into the text spine,
 * so it renders as a character in the heading AND gets handed to the TTS,
 * which reads it out as "black square" in the middle of the audiobook.
 *
 * Leading only. Mid-sentence these characters are content - a chart legend
 * naming a symbol, a card suit in a worked example - and the thing that
 * makes a leading one safe to drop is exactly that nothing reads it.
 */
const ORNAMENT_LEAD =
  /^(?:[\u2022\u2023\u2043\u25A0-\u25FF\u2605\u2606\u2660-\u2667\u2700-\u27BF\uFFFD][\s\u00A0]*)+/u

/** The block kinds worth keeping. Everything else reads as a paragraph. */
const BLOCK_KIND: Record<string, BlockKind> = {
  h1: 'h1',
  h2: 'h2',
  h3: 'h3',
  // Deeper headings exist but stop being structure a reader navigates by;
  // rendered as the smallest heading rather than invented levels nobody
  // scans for.
  h4: 'h3',
  h5: 'h3',
  h6: 'h3',
  li: 'li',
  blockquote: 'blockquote',
}

/** Inline emphasis, mapped onto the two distinctions a reader actually sees. */
const MARK_KIND: Record<string, MarkKind> = {
  em: 'em',
  i: 'em',
  cite: 'em',
  strong: 'strong',
  b: 'strong',
  // Inside a sentence, code is still part of the sentence: set in
  // monospace, and read like any other word.
  code: 'code',
  kbd: 'code',
  samp: 'code',
  tt: 'code',
  // Set as the book set them: a footnote number raised, a chemical
  // formula's index lowered, a struck-out word struck out.
  sup: 'sup',
  sub: 'sub',
  small: 'small',
  u: 'underline',
  ins: 'underline',
  s: 'strike',
  strike: 'strike',
  del: 'strike',
}

/**
 * Classes that NAME a heading level, and nothing else.
 *
 * Many books never use <h1>-<h6>. They style a <p> instead, and a reader
 * that only looks at tag names sees a chapter with no structure in it at
 * all - every section head rendered as one more paragraph of prose.
 *
 * Deliberately narrow. Publishers also use `ah`/`bh`/`ct`/`cn` for A-head,
 * B-head, chapter title and chapter number, but those collide with ordinary
 * words and with each other, and a false positive here does not add a stray
 * bold word - it tears a paragraph out of the prose and sets it as a
 * heading. Only classes that say "heading" in so many words are matched.
 */
const HEADING_CLASS: [RegExp, BlockKind][] = [
  [/(^|[\s_-])(h1|head1|heading1)([\s_-]|$)/i, 'h1'],
  [/(^|[\s_-])(h2|head2|heading2|sectionhead|sect-head)([\s_-]|$)/i, 'h2'],
  [
    /(^|[\s_-])(h[3-6]|head[3-6]|heading[3-6]|head|heading|subhead(ing)?|crosshead|sidehead)([\s_-]|$)/i,
    'h3',
  ],
]

/** A heading level this element declares through its class, if any. */
function inferredHeading(el: WEl): BlockKind | null {
  const className = el.getAttribute('class') ?? ''
  if (!className) return null
  for (const [pattern, kind] of HEADING_CLASS) if (pattern.test(className)) return kind
  return null
}

/** "Figure 18.1 ...", "Table 3 ..." - bold-led, but a caption, not a heading. */
const CAPTION_LEAD = /^(figure|fig|table|plate|exhibit|chart|box|listing)\b[\s.]*\d/i

/** Prose ends in punctuation; headings do not. */
const SENTENCE_END = /[.!?,;:]["'\u2019\u201d]?$/

/** Past this, a fully bold paragraph is a pull quote or a lead-in, not a head. */
const MAX_HEADING_CHARS = 64

/**
 * Past this, a block set in a heading SIZE is a styled paragraph.
 *
 * More generous than the bold rule, because an explicit larger font is a
 * stronger claim than bold, and chapter titles run long. But a cap there
 * must be: a novel opens its first paragraph at a display size for the
 * drop cap, and without this the first 1,028 characters of 1984 were a
 * heading. Measured across ten books, every real heading but a handful
 * sits under 100 characters.
 *
 * Applies only to headings INFERRED from a stylesheet. A book that writes
 * <h1> has said what it means, at any length.
 */
const MAX_SIZED_HEADING_CHARS = 160

/**
 * Paragraphs that are entirely bold, promoted to headings.
 *
 * The other half of the same problem: a book that styles its section heads
 * as <p class="something-we-cannot-read"> still, almost always, sets them
 * in bold. Rendered faithfully that produces a heading in semibold at body
 * size, in the body colour - which is to say, indistinguishable from the
 * paragraph under it.
 *
 * Runs over finished blocks rather than during the walk because it needs
 * the collapsed text and the mapped marks, neither of which exists until
 * flush. Every condition is a guard against a different false positive:
 * captions lead with a bold "Figure 18.1"; a bold lead-in is only part of
 * its paragraph, so it fails the full-span test; a bold sentence ends in a
 * full stop; a bold pull quote is long.
 */
function promoteBoldHeadings(text: string, blocks: Block[]): void {
  for (const block of blocks) {
    if (block.kind !== 'p') continue
    const body = text.slice(block.start, block.end)
    if (!body || body.length > MAX_HEADING_CHARS) continue
    if (body.includes('\n')) continue
    if (CAPTION_LEAD.test(body) || SENTENCE_END.test(body)) continue

    const length = block.end - block.start
    const wholly = block.marks.some(
      (m) => m.kind === 'strong' && m.start <= 0 && m.end >= length,
    )
    if (!wholly) continue

    block.kind = 'h3'
    // The size and colour carry it now. Leaving the mark on would render a
    // heading bold inside a heading that is already bold.
    block.marks = block.marks.filter((m) => !(m.start <= 0 && m.end >= length))
  }
}

const BOLD_CLASS = /(^|[\s_-])(bold|strong|b)([\s_-]|$)/i
const ITALIC_CLASS = /(^|[\s_-])(italic|italics|ital|em|i)([\s_-]|$)/i
const BOLD_STYLE = /font-weight\s*:\s*(bold|[6-9]00)/i
const ITALIC_STYLE = /font-style\s*:\s*italic/i

/**
 * Emphasis as the book actually expresses it.
 *
 * Plenty of EPUBs never use <b> or <em>: they ship a stylesheet and write
 * <span class="bold"> or an inline font-weight, and a reader that only looks
 * at tag names sees a page with no emphasis anywhere in it.
 *
 * Class names are matched on whole words so "table" does not read as bold
 * for containing a "b", and this only ever ADDS a mark - the cost of being
 * wrong is one emphasised word, against the cost of being right being every
 * emphasis in the book.
 */
/** The heading level this element's class earns from the stylesheet, if any. */
function headingLevelFor(
  el: WEl,
  headingClasses: Map<string, BlockKind>,
): BlockKind | null {
  if (headingClasses.size === 0) return null
  const className = el.getAttribute('class')
  if (!className) return null
  let best: BlockKind | null = null
  for (const cls of className.split(/\s+/)) {
    const level = headingClasses.get(cls)
    if (level && (best === null || level < best)) best = level
  }
  return best
}

/** The largest table a chapter may carry; the same numbers lib/api/validation.ts checks. */
export const TABLE_CAPS = { rows: 2000, cells: 60, cellChars: 4000 }

/** The rows of this table and no nested one's: a cell can hold a whole table of its own. */
function ownRows(table: WEl): WEl[] {
  const rows: WEl[] = []
  for (const child of table.childNodes) {
    if (child.nodeType !== ELEMENT) continue
    const el = child as WEl
    const tag = tagOf(el)
    if (tag === 'tr') rows.push(el)
    else if (tag === 'thead' || tag === 'tbody' || tag === 'tfoot') rows.push(...ownRows(el))
  }
  return rows
}

const cellText = (el: WEl) => (el.textContent ?? '').replace(/\s+/g, ' ').trim()

/**
 * A table worth drawing as one, or null for a layout table (one column, or
 * empty), with the element of each cell it kept, row for row, so the links
 * inside them can be found.
 */
function readTable(el: WEl): { table: TableData; cellEls: WEl[][] } | null {
  const rows = ownRows(el)
    .map((tr) => {
      const inHead = tagOf(tr.parentNode) === 'thead'
      const els = Array.from(tr.childNodes).filter((n): n is WEl => n.nodeType === ELEMENT && /^(td|th)$/.test(tagOf(n)))
      const cells = els.map((cell) => {
        const span = Number(cell.getAttribute('colspan') ?? 1)
        return {
          text: cellText(cell),
          ...(inHead || tagOf(cell) === 'th' ? { header: true } : {}),
          ...(Number.isInteger(span) && span > 1 ? { colspan: Math.min(span, 60) } : {}),
        }
      })
      return { cells, els }
    })
    // A row with nothing in it is a converter's spacer, drawn as a double rule.
    .filter((r) => r.cells.some((c) => c.text))
  const columns = Math.max(0, ...rows.map((r) => r.cells.reduce((n, c) => n + (c.colspan ?? 1), 0)))
  if (rows.length === 0 || columns < 2 || rows.every((r) => r.cells.every((c) => !c.text))) return null
  const caption = el.querySelector('caption')
  const captionText = caption ? cellText(caption).slice(0, TABLE_CAPS.cellChars) : ''
  // Trimmed to what the server accepts (lib/api/validation.ts), so one
  // outsized table never costs the reader the whole book's upload.
  const kept = rows.slice(0, TABLE_CAPS.rows)
  const fitted = kept.map((r) => ({
    cells: r.cells.slice(0, TABLE_CAPS.cells).map((c) => ({ ...c, text: c.text.slice(0, TABLE_CAPS.cellChars) })),
  }))
  return {
    table: { rows: fitted, ...(captionText ? { caption: captionText } : {}) },
    cellEls: kept.map((r) => r.els.slice(0, TABLE_CAPS.cells)),
  }
}

export function tableOf(el: WEl): TableData | null {
  return readTable(el)?.table ?? null
}

/**
 * A table's words as they go into the spine (caption, then cell after cell,
 * a space between), and the links inside its cells as ranges of that string.
 * The reader draws the cells from the block's `table`, which keeps plain
 * text, so these ranges are the only way a link in a contents table leads
 * anywhere.
 */
function tableWords(
  table: TableData,
  cellEls: WEl[][],
): { text: string; links: { start: number; end: number; href: string; node?: WNode }[] } {
  const pieces: string[] = []
  const links: { start: number; end: number; href: string; node?: WNode }[] = []
  let pos = 0
  const place = (text: string): number => {
    if (!text) return -1
    if (pieces.length > 0) pos += 1
    const at = pos
    pieces.push(text)
    pos += text.length
    return at
  }
  place(table.caption ?? '')
  table.rows.forEach((row, i) =>
    row.cells.forEach((cell, j) => {
      const at = place(cell.text)
      if (at < 0) return
      for (const a of cellEls[i][j].querySelectorAll('a[href]')) {
        const href = a.getAttribute('href')?.trim()
        const words = cellText(a)
        const within = words ? cell.text.indexOf(words) : -1
        if (!href || within < 0) continue
        // Its words as one text node, when that is all it holds.
        const only = a.childNodes.length === 1 && a.childNodes[0].nodeType === TEXT ? a.childNodes[0] : undefined
        links.push({
          start: at + within,
          end: at + within + words.length,
          href,
          ...(only && only.textContent === words ? { node: only } : {}),
        })
      }
    }),
  )
  return { text: pieces.join(' '), links }
}

/** The semantics books give a sidebar, note or tip (`<aside epub:type="notice">`). */
const BOX_TYPES = new Set(['sidebar', 'notice', 'tip', 'warning', 'caution', 'important', 'help', 'practice'])
/** Class names converters give one (`<div class="sidebar">`, `admonition`). */
const BOX_CLASS = /(^|[\s_-])(sidebar|admonition|callout|box|boxed)([\s_-]|$)/i

/** A sidebar, note or tip: set apart from the running text on a panel. */
function isBox(el: WEl): boolean {
  if (tagOf(el) === 'aside') return true
  if ((el.getAttribute('epub:type') ?? '').split(/\s+/).some((t) => BOX_TYPES.has(t))) return true
  return BOX_CLASS.test(el.getAttribute('class') ?? '')
}

/** MathML kept per document. Past it, a formula is its words only: one dense chapter must not balloon the upload. */
const MAX_MATH_BYTES = 400_000

/** What a formula says: its alt text when the book wrote a real one, else its symbols in order. */
function mathWords(el: WEl): string {
  const alt = (el.getAttribute('alttext') ?? '').trim()
  if (alt && !/not available/i.test(alt)) return alt
  // Token by token: the text of the whole tree ran "1" and "2" into "12".
  const words = Array.from(el.querySelectorAll('mi, mn, mo, mtext, ms'))
    .map((t) => (t.textContent ?? '').trim())
    .filter(Boolean)
    .join(' ')
  return words || (el.textContent ?? '').replace(/\s+/g, ' ').trim() || 'formula'
}

/**
 * The formula as MathML Core: only allowed elements and attributes (see
 * lib/reader/mathml.ts), `semantics` reduced to what it presents, and
 * `mfenced`, which Chromium no longer draws, spelled out as brackets.
 */
export function serialiseMath(el: WEl): string | null {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  const walk = (node: WEl): string => {
    const tag = tagOf(node).replace(/^m:/, '')
    const kids = () =>
      Array.from(node.childNodes)
        .map((c) => (c.nodeType === TEXT ? esc(c.textContent ?? '') : c.nodeType === ELEMENT ? walk(c as WEl) : ''))
        .join('')
    if (tag === 'semantics') {
      const first = Array.from(node.childNodes).find((c) => c.nodeType === ELEMENT) as WEl | undefined
      return first ? walk(first) : ''
    }
    if (tag === 'annotation' || tag === 'annotation-xml') return ''
    if (tag === 'mfenced') {
      const open = node.getAttribute('open') ?? '('
      const close = node.getAttribute('close') ?? ')'
      const seps = (node.getAttribute('separators') ?? ',').replace(/\s+/g, '')
      const items = Array.from(node.childNodes).filter((c) => c.nodeType === ELEMENT).map((c) => walk(c as WEl))
      const joined = items
        .map((item, i) => (i > 0 && seps ? `<mo separator="true">${esc(seps[Math.min(i - 1, seps.length - 1)])}</mo>` : '') + item)
        .join('')
      return `<mrow><mo fence="true">${esc(open)}</mo>${joined}<mo fence="true">${esc(close)}</mo></mrow>`
    }
    if (!MATH_ELEMENTS.has(tag)) return kids()
    const attrs = attrEntries(node)
      .filter(([k]) => MATH_ATTRIBUTES.has(k.toLowerCase()))
      .map(([k, v]) => ` ${k.toLowerCase()}="${esc(v)}"`)
      .join('')
    return `<${tag}${attrs}>${kids()}</${tag}>`
  }
  const out = walk(el).replace(/>\s+</g, '><')
  return out.startsWith('<math') ? out : null
}

/** Class names converters give an empty paragraph that stands for a scene break. */
const SCENE_BREAK_CLASS = /(^|\s)[\w-]*(space|scene|section)[-_]?break[\w-]*(\s|$)|(^|\s)(asterism|sectionbreak|break)(\s|$)/i

/**
 * `text-align` in a declaration list. Centred and right are what a reader
 * notices; left and justified are body text, and say 'start' so they undo
 * a centred container around them.
 */
export function declaredAlign(declarations: string): 'center' | 'right' | 'start' | null {
  const m = /text-align\s*:\s*(center|right|left|justify|start)\b/i.exec(declarations)
  if (!m) return null
  const v = m[1].toLowerCase()
  return v === 'center' || v === 'right' ? v : 'start'
}

/** How the book aligned this element: the tag, its align attribute, its style, or its class. */
function alignOf(el: WEl, alignClasses: Map<string, 'center' | 'right' | 'start'>): 'center' | 'right' | 'start' | null {
  if (tagOf(el) === 'center') return 'center'
  const attr = (el.getAttribute('align') ?? '').toLowerCase()
  if (attr === 'center' || attr === 'right') return attr
  const styled = declaredAlign(el.getAttribute('style') ?? '')
  if (styled) return styled
  for (const c of (el.getAttribute('class') ?? '').split(/\s+/)) {
    const a = alignClasses.get(c)
    if (a) return a
  }
  return null
}

/** The inline formatting a `style` attribute (or a stylesheet rule) declares, beyond bold and italic. */
export function styledMark(declarations: string): MarkKind | null {
  if (/font-variant(-caps)?\s*:\s*(all-)?small-caps/i.test(declarations)) return 'smallcaps'
  if (/vertical-align\s*:\s*super/i.test(declarations)) return 'sup'
  if (/vertical-align\s*:\s*sub\b/i.test(declarations)) return 'sub'
  if (/text-decoration(-line)?\s*:[^;]*line-through/i.test(declarations)) return 'strike'
  if (/text-decoration(-line)?\s*:[^;]*underline/i.test(declarations)) return 'underline'
  return null
}

function inferredMark(el: WEl, markClasses: Map<string, MarkKind> = new Map()): MarkKind | null {
  const className = el.getAttribute('class') ?? ''
  const style = el.getAttribute('style') ?? ''
  if (BOLD_STYLE.test(style) || BOLD_CLASS.test(className)) return 'strong'
  if (ITALIC_STYLE.test(style) || ITALIC_CLASS.test(className)) return 'em'
  const styled = styledMark(style)
  if (styled) return styled
  // A class the stylesheet sets in small caps, underlined, raised...: the
  // name means nothing (`text_3`), the rule it points at does.
  for (const c of className.split(/\s+/)) {
    const kind = markClasses.get(c)
    if (kind) return kind
  }
  return null
}

/**
 * Where each character of the extracted text was read from: `nodes[i]` is
 * the text node (or, for words the walk wrote itself - a formula's alt
 * text, a table's cells, a line break - the element) and `offsets[i]` the
 * index inside that text node, or -1 for the element as a whole. Null for
 * the blank line between paragraphs, which no node holds.
 */
export type TextSources = { nodes: (WNode | null)[]; offsets: number[] }

export type BlockKind = 'h1' | 'h2' | 'h3' | 'p' | 'li' | 'blockquote' | 'hr' | 'figure' | 'code' | 'table'
export type MarkKind = 'em' | 'strong' | 'code' | 'sup' | 'sub' | 'smallcaps' | 'underline' | 'strike' | 'small' | 'br'

/** Inline emphasis, as offsets into its own block's text. */
export type Mark = { start: number; end: number; kind: MarkKind }

/**
 * A run of the document, as a range over the extracted text.
 *
 * Ranges rather than nested nodes, because the text itself remains the
 * single spine everything else indexes into: chunks, sentence offsets and
 * the narration highlight all address the same string. A block says "this
 * stretch of it is a heading", which is additive - nothing downstream has to
 * learn a new shape.
 */
/**
 * Whether these ranges account for every visible character of the text.
 *
 * A heading is only a heading when the oversized type covers the WHOLE
 * line. The same class used on a few words inside a paragraph is a drop cap
 * or an inline flourish - this book has 32 such spans, one of them sitting
 * inside the word "today" - and every one would otherwise tear a piece of
 * prose out of a paragraph and set it as a heading.
 *
 * Whitespace is ignored rather than required: a chapter title routinely
 * arrives as two sibling spans, one holding the ornament and one the words,
 * with the space between them belonging to neither.
 */
function coversVisibleText(text: string, ranges: { start: number; end: number }[]): boolean {
  for (let i = 0; i < text.length; i += 1) {
    if (/\s/.test(text[i])) continue
    if (!ranges.some((r) => i >= r.start && i < r.end)) return false
  }
  return true
}

export type Block = {
  kind: BlockKind
  start: number
  end: number
  marks: Mark[]
  /** For `li`: part of an <ol> rather than a <ul>. */
  ordered?: boolean
  /** For `figure`: the manifest path of the picture. */
  href?: string
  /** For `code`: the listing exactly as printed. See the <pre> branch in htmlToText. */
  code?: string
  lang?: string
  /** Centred or right-set, as the book set it. Paragraphs and quotes only. */
  align?: 'center' | 'right'
  /** Inside a sidebar, note or tip: set on a panel, apart from the running text. */
  boxed?: boolean
  /** A definition (`<dd>`): set in from the term above it. */
  indent?: boolean
  /**
   * A defined term (`<dt>`), set bold. A flag rather than a bold mark: a
   * short bold line is otherwise promoted to a heading, which made every
   * entry of a glossary a heading of its own.
   */
  term?: boolean
  /** Formulas in this block: where their words sit in the text, and the MathML to draw there. */
  maths?: MathRange[]
  /** Note references in this block: the marker's range, and the note it opens. */
  notes?: NoteRange[]
  /**
   * Links in this block. From the extractor, `href` is as the book wrote
   * it; parseEpub resolves it to a place in the book or keeps a web
   * address, and drops anything else.
   */
  links?: LinkRange[]
  /** An end-of-proof or end-of-example mark (∎ □ ⊠) closing this block. */
  endMark?: string
  /** A PDF's printed pages that begin in this block, by label: what "go to page" looks for. */
  pages?: string[]
  /** For `table`: rows and caption, as the book laid them out. See the <table> branch in htmlToText. */
  table?: TableData
}

/**
 * Collapses whitespace the way the extractor always has, while keeping a map
 * back to where every character came from.
 *
 * The map is what lets an emphasis span survive collapsing. Marks are
 * recorded against the raw buffer as the walk happens, and the raw and
 * collapsed strings do not share an index space once runs of spaces and
 * newlines have been squeezed out.
 */
function collapse(raw: string): { text: string; map: number[]; inv: number[] } {
  const out: string[] = []
  /** For each collapsed character, the raw index it came from: the first of a whitespace run. */
  const inv: number[] = []
  // One entry per raw index, plus a final entry so an exclusive end offset
  // at the very end of the buffer still maps.
  const map = new Array<number>(raw.length + 1)
  let inWhitespace = false

  for (let i = 0; i < raw.length; i += 1) {
    map[i] = out.length
    const char = raw[i]
    if (/\s/.test(char)) {
      if (!inWhitespace && out.length > 0) {
        out.push(' ')
        inv.push(i)
      }
      inWhitespace = true
      continue
    }
    inWhitespace = false
    out.push(char)
    inv.push(i)
  }
  map[raw.length] = out.length

  // A trailing space is deliberately KEPT here. Mid-paragraph it is a real
  // position - the offset of an id sitting just after it - and trimming it
  // in this function put every such anchor one character early, onto the
  // space instead of the word. flush() trims it once, when the paragraph is
  // actually finished.
  return { text: out.join(''), map, inv }
}

/** Block elements: a link holding one is not followed (see visit). */
const LINK_BREAKERS = [...BLOCK_TAGS, 'table', 'ul', 'ol', 'pre', 'img', 'math'].join(', ')

/**
 * What this extractor does something with, for the corpus survey
 * (lib/epub/survey.ts), which reports everything else in a book as
 * formatting the reader loses. Built from the sets the extractor itself
 * uses, so the survey cannot claim support the code does not have.
 */
export const RECOGNISED = {
  /** Given their own presentation: a block kind, a mark, a table, a list. */
  rendered: new Set([
    ...Object.keys(BLOCK_KIND),
    ...Object.keys(MARK_KIND),
    'a', 'br', 'hr', 'img', 'image', 'math', 'pre', 'table', 'ul', 'ol', 'dl', 'dt', 'dd', 'aside', 'figcaption', 'center',
  ]),
  /** Containers whose words flow on as text, which is all they ask for. */
  structural: new Set([
    ...BLOCK_TAGS,
    'html', 'body', 'span', 'figure', 'nav', 'thead', 'tbody', 'tfoot', 'caption', 'colgroup', 'col', 'link', 'meta', 'base',
  ]),
  /** Dropped with everything in them. */
  skippedTags: SKIP_TAGS,
  skippedTypes: SKIP_EPUB_TYPES,
  /** epub:types that change how a block is set. */
  types: new Set([...SKIP_EPUB_TYPES, ...BOX_TYPES, 'noteref', 'note']),
}

/**
 * The language a listing names, from the convention most converters follow:
 * `class="language-python"` (or `lang-`) on the <pre> or the <code> in it.
 */
function languageOf(pre: WEl): string | undefined {
  const classes = [pre.getAttribute('class') ?? '', pre.querySelector('code')?.getAttribute('class') ?? ''].join(' ')
  return /(?:^|\s)(?:language|lang)-([\w+#.-]{1,32})/i.exec(classes)?.[1].toLowerCase()
}

export function htmlToText(
  html: string | WEl,
  opts: {
    /**
     * Class names the book's stylesheet sizes above body text, and the
     * heading level each earns. See headingClassesFromCss: many books mark
     * headings only by size, under class names that mean nothing.
     */
    headingClasses?: Map<string, BlockKind>
    /** Classes the stylesheet sets in small caps, underlined, struck or raised. See markClassesFromCss. */
    markClasses?: Map<string, MarkKind>
    /** The book's notes by `path#id` (collectNotes), and this document's own path to resolve links against. */
    notes?: Map<string, string>
    docHref?: string
    /** Classes the stylesheet centres or sets right. See alignClassesFromCss. */
    alignClasses?: Map<string, 'center' | 'right' | 'start'>
    /**
     * Record, for every character of `text`, the node it was read from.
     * Off by default: only the reader (and the test that holds the reader
     * and the upload to the same offsets) needs it.
     */
    trackSources?: boolean
  } = {},
): {
  text: string
  anchors: Record<string, number>
  blocks: Block[]
  /** With trackSources: per character of `text`, its node and offset in it (see TextSources). */
  sources?: TextSources
} {
  // <pre> parsed as elements, not node-html-parser's default of raw text:
  // as raw text, the <code> and <span> markup inside a listing came through
  // as literal tags in the book's words.
  const root: WEl =
    typeof html === 'string'
      ? (parseHtml(html, { blockTextElements: { script: true, noscript: true, style: true } }) as unknown as WEl)
      : html
  const track = opts.trackSources === true
  /** Parallel to `buffer`: which node each raw character came from, and where in it (-1: the whole element). */
  let bufNodes: (WNode | null)[] = []
  let bufOffsets: number[] = []
  const outNodes: (WNode | null)[] = []
  const outOffsets: number[] = []
  /** Every addition to the buffer goes through here, so the source map cannot fall out of step. */
  const append = (str: string, node: WNode, offset: number | null): void => {
    if (track) {
      for (let k = 0; k < str.length; k += 1) {
        bufNodes.push(node)
        bufOffsets.push(offset === null ? -1 : offset + k)
      }
    }
    buffer += str
  }
  const paragraphs: string[] = []
  const anchors: Record<string, number> = {}
  const blocks: Block[] = []

  let buffer = ''
  let committed = 0
  let pendingKind: BlockKind = 'p'
  /** True when pendingKind came from a stylesheet rather than the tag name. */
  let pendingKindInferred = false
  let pendingOrdered: boolean | undefined
  let pendingCode: { code: string; lang?: string } | undefined
  let pendingTable: TableData | undefined
  /** Formulas in the open paragraph, against the raw buffer. */
  let pendingMaths: { start: number; end: number; mathml: string }[] = []
  /** MathML kept so far in this document; past MAX_MATH_BYTES formulas keep only their words. */
  let mathBytes = 0
  let pendingNotes: { at: number; label: string; text: string }[] = []
  let pendingLinks: { start: number; end: number; href: string }[] = []
  /** The end-of-proof mark seen in this block, if any. See TOMBSTONE. */
  let pendingEnd: string | undefined
  let pendingMarks: { start: number; end: number; kind: MarkKind }[] = []
  /** Stretches of this block set in a size the stylesheet reserves for headings. */
  let pendingSized: { start: number; end: number; kind: BlockKind }[] = []
  const headingClasses = opts.headingClasses ?? new Map<string, BlockKind>()
  const markClasses = opts.markClasses ?? new Map<string, MarkKind>()
  const alignClasses = opts.alignClasses ?? new Map<string, 'center' | 'right' | 'start'>()
  /** The alignment each open block element gives what is inside it. */
  const alignStack: ('center' | 'right' | 'start' | null)[] = [null]
  /** Whether each open block element is (or sits in) a sidebar, and in a definition. */
  const boxStack: boolean[] = [false]
  const indentStack: boolean[] = [false]
  const termStack: boolean[] = [false]
  /** Where in the raw buffer each <br> of the open paragraph left its space. */
  let pendingBreaks: number[] = []

  const pendingLength = (): number => collapse(buffer).text.length

  const nextOffset = (): number =>
    (paragraphs.length === 0 ? 0 : committed + 2) + pendingLength()

  const flush = (): void => {
    const { text: collapsed, map, inv } = collapse(buffer)
    const rawNodes = bufNodes
    const rawOffsets = bufOffsets
    bufNodes = []
    bufOffsets = []
    // Only now, with the paragraph complete, is a trailing space meaningless.
    const trimmed = collapsed.endsWith(' ') ? collapsed.slice(0, -1) : collapsed
    // Dropping a leading ornament shifts every offset in the block after it,
    // so it happens HERE, before the marks are mapped, and `lead` is carried
    // into that mapping. Stripping it later would slide every emphasis span
    // in the paragraph one glyph to the right.
    const lead = ORNAMENT_LEAD.exec(trimmed)?.[0].length ?? 0
    const cleaned = trimmed.slice(lead)
    const rawMarks = [...pendingMarks, ...pendingBreaks.map((b) => ({ start: b, end: b + 1, kind: 'br' as const }))]
    const rawMaths = pendingMaths
    pendingMaths = []
    const rawNotes = pendingNotes
    pendingNotes = []
    const rawLinks = pendingLinks
    pendingLinks = []
    const endMark = pendingEnd
    pendingEnd = undefined
    const align = alignStack[alignStack.length - 1]
    const boxed = boxStack[boxStack.length - 1]
    const indent = indentStack[indentStack.length - 1]
    const term = termStack[termStack.length - 1]
    pendingBreaks = []
    const rawSized = pendingSized
    buffer = ''
    pendingMarks = []
    pendingSized = []
    let kind = pendingKind
    const kindInferred = pendingKindInferred
    const ordered = pendingOrdered
    const code = pendingCode
    pendingKind = 'p'
    pendingKindInferred = false
    pendingOrdered = undefined
    pendingCode = undefined

    // Nothing but an ornament is a printer's flourish with no text in it.
    // Keeping it would put a block in the spine whose whole content is a
    // character the narrator has to say out loud.
    if (!cleaned) {
      // A tombstone set on its own line closes the block before it.
      const last = blocks[blocks.length - 1]
      if (endMark && last && last.end > last.start) last.endMark = endMark
      return
    }
    if (paragraphs.length > 0) {
      committed += 2
      if (track) outNodes.push(null, null), outOffsets.push(-1, -1)
    }
    const start = committed
    paragraphs.push(cleaned)
    if (track) {
      for (let j = 0; j < cleaned.length; j += 1) {
        const raw = inv[lead + j]
        outNodes.push(rawNodes[raw] ?? null)
        outOffsets.push(rawOffsets[raw] ?? -1)
      }
    }
    committed += cleaned.length

    const clamp = (i: number) => Math.min(Math.max(i - lead, 0), cleaned.length)
    const marks = rawMarks
      .map((m) => {
        if (m.kind !== 'br') {
          return { start: clamp(map[m.start] ?? 0), end: clamp(map[m.end] ?? trimmed.length), kind: m.kind }
        }
        // A break's space usually lands inside the markup's own whitespace
        // (`</span>\n\t\t<br/>`), which collapses to one space before it:
        // the break belongs on that space, not on the character after it.
        let at = clamp(map[m.start] ?? 0)
        if (cleaned[at] !== ' ' && cleaned[at - 1] === ' ') at -= 1
        return { start: at, end: at + 1, kind: m.kind }
      })
      // Emphasis over nothing but whitespace is not emphasis. A span around
      // a line break collapses to a single space, which passes a length
      // check and would render an <em> wrapped around one blank character.
      .filter((m) => m.end > m.start && (m.kind === 'br' || cleaned.slice(m.start, m.end).trim() !== ''))

    // Oversized type, mapped through the same collapse and ornament strip
    // as the marks, then asked whether it accounts for the whole line.
    //
    // Only a paragraph is eligible. A real <h2>, a list item and a block
    // quote all already know what they are, and a stylesheet that happens
    // to set one of them large must not be able to restyle it into
    // something else.
    // A block the stylesheet sized like a heading, but as long as prose,
    // is prose that happens to be set large - a drop cap, an epigraph, a
    // display first line.
    if (kind !== 'p' && kindInferred && cleaned.length > MAX_SIZED_HEADING_CHARS) {
      kind = 'p'
    }

    if (kind === 'p' && rawSized.length > 0 && cleaned.length <= MAX_SIZED_HEADING_CHARS) {
      const sized = rawSized.map((r) => ({
        start: clamp(map[r.start] ?? 0),
        end: clamp(map[r.end] ?? trimmed.length),
        kind: r.kind,
      }))
      if (coversVisibleText(cleaned, sized)) {
        // The largest level present wins: a heading wrapped in a smaller
        // inline span is still the size of its outermost run.
        kind = sized.map((r) => r.kind).sort()[0]
      }
    }

    if (code) {
      blocks.push({ kind: 'code', start, end: start + cleaned.length, marks: [], ...code })
      return
    }
    const table = pendingTable
    pendingTable = undefined
    if (table) {
      const tableLinks = rawLinks
        .map((l) => ({ start: clamp(map[l.start] ?? 0), end: clamp(map[l.end] ?? trimmed.length), href: l.href }))
        .filter((l) => l.end > l.start)
      blocks.push({ kind: 'table', start, end: start + cleaned.length, marks: [], table, ...(tableLinks.length > 0 ? { links: tableLinks } : {}) })
      return
    }
    const maths = rawMaths
      .map((m) => ({ start: clamp(map[m.start] ?? 0), end: clamp(map[m.end] ?? trimmed.length), mathml: m.mathml }))
      .filter((m) => m.end > m.start)
    const notes = rawNotes
      .map((n) => ({ at: clamp(map[n.at] ?? trimmed.length), label: n.label, text: n.text }))
    const links = rawLinks
      .map((l) => ({ start: clamp(map[l.start] ?? 0), end: clamp(map[l.end] ?? trimmed.length), href: l.href }))
      .filter((l) => l.end > l.start)
    // A line break is a mark on the one space it left: kept in the spine so
    // offsets everywhere stay as they were, drawn as a break by the reader.
    // One that collapsed into a neighbouring space, or fell at an edge,
    // breaks nothing.
    const kept = marks.filter((m) => m.kind !== 'br' || (m.end - m.start === 1 && cleaned[m.start] === ' '))
    blocks.push({
      kind,
      start,
      end: start + cleaned.length,
      marks: kept,
      ...(ordered ? { ordered } : {}),
      ...((align === 'center' || align === 'right') && (kind === 'p' || kind === 'blockquote') ? { align } : {}),
      ...(boxed ? { boxed: true } : {}),
      ...(indent && kind === 'p' ? { indent: true } : {}),
      ...(term && kind === 'p' ? { term: true } : {}),
      ...(maths.length > 0 ? { maths } : {}),
      ...(notes.length > 0 ? { notes } : {}),
      ...(links.length > 0 ? { links } : {}),
      ...(endMark ? { endMark } : {}),
    })
  }

  /** A block with no text of its own: a rule, or a picture. */
  const pushVoid = (block: Omit<Block, 'start' | 'end' | 'marks'>): void => {
    const at = nextOffset()
    blocks.push({ ...block, start: at, end: at, marks: [] })
  }

  const visit = (node: WEl, listOrdered?: boolean): void => {
    for (const child of node.childNodes) {
      if (child.nodeType === TEXT) {
        append(child.textContent ?? '', child, 0)
        continue
      }
      if (child.nodeType !== ELEMENT) continue

      const el = child as WEl
      const tag = tagOf(el)

      // Collected before the skip: EPUBs routinely wrap a full-page
      // illustration in <svg><image xlink:href="..."/></svg>.
      if (tag === 'svg') {
        for (const nested of el.querySelectorAll('image')) {
          const href = nested.getAttribute('data-ew-img') || nested.getAttribute('xlink:href') || nested.getAttribute('href')
          if (href) pushVoid({ kind: 'figure', href })
        }
        continue
      }
      if (SKIP_TAGS.has(tag)) continue
      // Hidden from the page is hidden from the narration: the reader shows
      // the book's own markup now, so words it never displays must not be read.
      if (el.getAttribute('hidden') != null || /display\s*:\s*none/i.test(el.getAttribute('style') ?? '')) continue

      const epubType = (el.getAttribute('epub:type') ?? '').split(/\s+/)
      if (epubType.some((t) => SKIP_EPUB_TYPES.has(t))) continue

      if (tag === 'img') {
        const src = el.getAttribute('data-ew-img') || el.getAttribute('src')
        if (src) pushVoid({ kind: 'figure', href: src })
        continue
      }
      if (tag === 'hr') {
        flush()
        pushVoid({ kind: 'hr' })
        continue
      }
      // A line break inside a paragraph: verse, an address, a chapter title
      // set on two lines. It used to end the paragraph, so every line of a
      // poem became a paragraph of its own. Two in a row is how converters
      // write a paragraph break, and still is one.
      if (tag === 'br') {
        const since = pendingBreaks.length > 0 ? pendingBreaks[pendingBreaks.length - 1] + 1 : -1
        if (since >= 0 && buffer.slice(since).trim() === '') {
          pendingBreaks.pop()
          flush()
        } else if (buffer.trim() !== '') {
          pendingBreaks.push(buffer.length)
          append(' ', el, null)
        }
        continue
      }
      // A scene break drawn as an empty paragraph (`<p class="spaceBreak">`):
      // with no text it was dropped, and the two scenes ran together.
      if (BLOCK_TAGS.has(tag) && SCENE_BREAK_CLASS.test(el.getAttribute('class') ?? '') && (el.textContent ?? '').trim() === '') {
        flush()
        pushVoid({ kind: 'hr' })
        continue
      }
      // A program listing. The spine still gets its words, collapsed like
      // every other block, because chunks, offsets and search all index the
      // spine and every one of them assumes collapsed whitespace. The
      // listing as printed - line breaks and indentation, which ARE its
      // meaning - travels beside it on the block, and that is what the
      // reader shows.
      // A data table. Like a listing, its words go into the spine (collapsed,
      // row after row) and its shape rides on the block for the reader to
      // draw. A one-column "table" is a box a converter drew round some
      // paragraphs, not data, and is read as the paragraphs it holds.
      if (tag === 'table') {
        const read = readTable(el)
        if (read) {
          flush()
          const id = el.getAttribute('id')
          if (id && !(id in anchors)) anchors[id] = nextOffset()
          const words = tableWords(read.table, read.cellEls)
          const base = buffer.length
          append(words.text, el, null)
          for (const l of words.links) {
            pendingLinks.push({ start: base + l.start, end: base + l.end, href: l.href })
            // The table is read as a whole, so a click inside it has no
            // offset; a link's own words keep theirs, so a click on one does.
            if (track && l.node) {
              for (let k = 0; k < l.end - l.start; k += 1) {
                bufNodes[base + l.start + k] = l.node
                bufOffsets[base + l.start + k] = k
              }
            }
          }
          pendingTable = read.table
          flush()
          continue
        }
      }
      // A formula. Its words stay in the text (its alt text, or its symbols)
      // for search, narration and every offset; the MathML to draw in their
      // place rides on the block. Walked as text, a matrix came out as a
      // run of loose numbers.
      // A note reference becomes a point in the text, not words in it: the
      // marker is drawn by the reader, never narrated - "one", "asterisk"
      // read aloud mid-sentence - and the note opens beside it.
      if (tag === 'a' && isNoteRef(el)) {
        // Where a note's back-link returns to.
        const refId = el.getAttribute('id')
        if (refId && !(refId in anchors)) anchors[refId] = nextOffset()
        const key = opts.docHref ? noteKey(opts.docHref, el.getAttribute('href') ?? '') : null
        // A section stored for the reader carries its note on the reference
        // (lib/book/clean.ts), so the walk reads the same text without the
        // whole book's notes to hand.
        const note = el.getAttribute('data-ew-note') || (key ? opts.notes?.get(key) : undefined)
        // A reference set on words rather than a marker keeps its words.
        const marker = NOTE_MARKER.test(el.textContent ?? '') || !(el.textContent ?? '').trim()
        if (note) {
          if (!marker) visit(el, listOrdered)
          const label = (marker ? (el.textContent ?? '').replace(/\s+/g, '').replace(/^[[(]|[\])]$/g, '') : '').slice(0, 8) || '*'
          pendingNotes.push({ at: buffer.length, label, text: note })
          continue
        }
        // A typed reference to a note that cannot be found: its marker is
        // still not the book's words.
        if (marker && /\bnoteref\b/.test(el.getAttribute('epub:type') ?? '')) continue
      }
      // A link: its words, and where they lead. Not one wrapped round whole
      // paragraphs, whose words would be flushed out from under the range.
      const href = tag === 'a' ? el.getAttribute('href')?.trim() : undefined
      if (href && !el.querySelector(LINK_BREAKERS)) {
        const id = el.getAttribute('id')
        if (id && !(id in anchors)) anchors[id] = nextOffset()
        const from = buffer.length
        visit(el, listOrdered)
        if (buffer.length > from) pendingLinks.push({ start: from, end: buffer.length, href })
        continue
      }
      if (tag === 'math') {
        const spoken = mathWords(el)
        // A formula that is nothing but an end-of-proof mark is the
        // printer's, not the author's: drawn at the margin, never read.
        if (TOMBSTONE.test(spoken)) {
          pendingEnd = spoken.trim()
          continue
        }
        const markup = mathBytes < MAX_MATH_BYTES ? serialiseMath(el) : null
        const from = buffer.length
        append(` ${spoken} `, el, null)
        if (markup) {
          mathBytes += markup.length
          // Without the padding spaces, so the range is the formula's words.
          pendingMaths.push({ start: from + 1, end: from + 1 + spoken.length, mathml: markup })
        }
        continue
      }
      if (tag === 'pre') {
        flush()
        const id = el.getAttribute('id')
        if (id && !(id in anchors)) anchors[id] = nextOffset()
        const listing = (el.textContent ?? '').replace(/\r\n?/g, '\n').replace(/^\n+|\s+$/g, '')
        const lang = languageOf(el)
        append(listing, el, null)
        pendingCode = { code: listing, ...(lang ? { lang } : {}) }
        flush()
        continue
      }

      // Emphasis: recorded against the RAW buffer, and mapped into the
      // collapsed text at flush. Nested emphasis produces two overlapping
      // marks, which the renderer applies independently rather than trying
      // to nest.
      // A class the stylesheet sizes above body text. Recorded for every
      // element, not just spans, and BEFORE the emphasis branch returns -
      // the oversized run and an inline mark are routinely the same
      // element, and whichever branch ran first used to swallow the other.
      const sizedKind = headingLevelFor(el, headingClasses)
      const sizedFrom = buffer.length

      const markKind = MARK_KIND[tag] ?? (tag === 'span' ? inferredMark(el, markClasses) : null)
      if (markKind) {
        visit(el, listOrdered)
        pendingMarks.push({ start: sizedFrom, end: buffer.length, kind: markKind })
        if (sizedKind) pendingSized.push({ start: sizedFrom, end: buffer.length, kind: sizedKind })
        continue
      }
      if (sizedKind && !BLOCK_TAGS.has(tag)) {
        visit(el, listOrdered)
        pendingSized.push({ start: sizedFrom, end: buffer.length, kind: sizedKind })
        continue
      }

      const isBlock = BLOCK_TAGS.has(tag)
      if (isBlock) flush()
      if (isBlock) {
        alignStack.push(alignOf(el, alignClasses) ?? alignStack[alignStack.length - 1])
        boxStack.push(boxStack[boxStack.length - 1] || isBox(el))
        indentStack.push(indentStack[indentStack.length - 1] || tag === 'dd')
        termStack.push(tag === 'dt')
      }

      const id = el.getAttribute('id')
      if (id && !(id in anchors)) anchors[id] = nextOffset()

      // A real <h2> outranks a class; the class only speaks for elements
      // whose tag says nothing about structure.
      //
      // headingLevelFor is consulted HERE as well as on inline runs,
      // because a book may put the heading size on the block itself -
      // `<div class="s1A">Chapter One</div>` - rather than on a span
      // inside it. The inline path below is guarded against block tags, so
      // without this those headings were read as ordinary paragraphs: one
      // book produced 11 headings for 76 chapters.
      const tagKind = BLOCK_KIND[tag]
      const classKind = isBlock ? (inferredHeading(el) ?? headingLevelFor(el, headingClasses)) : null
      const kind = tagKind ?? classKind
      if (kind) {
        pendingKind = kind
        pendingKindInferred = tagKind === undefined
        if (kind === 'li') pendingOrdered = listOrdered
      }

      // A whole paragraph styled bold or italic - a run-in heading, a pull
      // quote - is emphasis over everything it contains.
      const wholeBlockMark = isBlock && !kind ? inferredMark(el) : null
      const blockMarkFrom = buffer.length

      visit(el, tag === 'ol' ? true : tag === 'ul' ? false : listOrdered)
      if (wholeBlockMark) {
        pendingMarks.push({ start: blockMarkFrom, end: buffer.length, kind: wholeBlockMark })
      }
      if (isBlock) {
        flush()
        alignStack.pop()
        boxStack.pop()
        indentStack.pop()
        termStack.pop()
      }
    }
  }

  // Scope the walk to <body> so a leading XML declaration, DOCTYPE, or BOM —
  // which node-html-parser parses as a stray text node sitting beside <html>
  // rather than discarding — never enters the buffer. Fall back to the root
  // for bare markup fragments with no <body>.
  const body = root.querySelector('body') ?? root
  // calibre puts a chapter's link target on <body> itself: the start.
  const bodyId = body.getAttribute?.('id')
  if (bodyId) anchors[bodyId] = 0
  visit(body)
  flush()

  const text = paragraphs.join('\n\n')
  promoteBoldHeadings(text, blocks)

  return { text, anchors, blocks, ...(track ? { sources: { nodes: outNodes, offsets: outOffsets } } : {}) }
}
