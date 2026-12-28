import type { ChapterMatter } from '@/lib/db/schema'
import type { LinkRange, MathRange, NoteRange, TableData } from '@/lib/db/schema'
import { TABLE_CAPS } from '@/lib/epub/html-to-text'
import { BOOK_FILE } from '@/lib/book/formats'
export class ValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ValidationError'
  }
}

// requireUserId()/requireUserIdOrRedirect() throw `new Error('UNAUTHORIZED')`
// when there is no signed-in session. Route handlers use this to distinguish
// that specific failure from any other error (e.g. a database outage), which
// should surface as a 500 rather than a misleading 401.
export function isUnauthorized(err: unknown): boolean {
  return err instanceof Error && err.message === 'UNAUTHORIZED'
}

const MAX_TITLE = 500
/** A book's cleaned stylesheet; the cleaner itself stops at 200k. */
const MAX_BOOK_CSS = 250_000
/** A chapter's cleaned markup. The upload sends at most ~1 MB per request anyway. */
const MAX_CHAPTER_HTML = 2_000_000

// Postgres `integer` columns (chapters.index, chunks.index) are 32-bit.
// Reject anything that would overflow int4 here, in validation, rather than
// letting it reach the database layer as an opaque 500.
const MAX_INDEX = 2147483647

/** Exported so routes that hand-roll their parsing get the same null check. */
export function asRecord(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new ValidationError('Request body must be a JSON object')
  }
  return body as Record<string, unknown>
}

function parseBookCss(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'string' || raw.length > MAX_BOOK_CSS) {
    throw new ValidationError(`css must be a string of at most ${MAX_BOOK_CSS} characters`)
  }
  return raw || null
}

export function parseCreateBookBody(body: unknown): {
  title: string
  author: string | null
  sourceFilename: string
  contentHash: string | null
  gutenbergId: number | null
  css: string | null
  format: 'pdf' | 'cbz' | null
  notice: string | null
} {
  const raw = asRecord(body)

  const title = raw.title
  if (typeof title !== 'string' || !title.trim() || title.length > MAX_TITLE) {
    throw new ValidationError('title must be a non-empty string under 500 characters')
  }

  const sourceFilename = raw.sourceFilename
  if (typeof sourceFilename !== 'string' || !BOOK_FILE.test(sourceFilename)) {
    throw new ValidationError('sourceFilename must be a book file (.epub, .mobi, .azw3, .fb2, .cbz, .cbr, .pdf)')
  }

  const author =
    typeof raw.author === 'string' && raw.author.trim() ? raw.author : null

  // Optional: a browser without crypto.subtle sends none, and that means
  // no duplicate check, not an error. Present-but-malformed is a client bug.
  let contentHash: string | null = null
  if (raw.contentHash !== undefined && raw.contentHash !== null) {
    if (typeof raw.contentHash !== 'string' || !/^[0-9a-f]{64}$/.test(raw.contentHash)) {
      throw new ValidationError('contentHash must be 64 lowercase hex characters')
    }
    contentHash = raw.contentHash
  }

  // Optional: set only by the Store's add. Not a security boundary - it
  // labels the reader's own book, so the Store can show "In your Library".
  let gutenbergId: number | null = null
  if (raw.gutenbergId !== undefined && raw.gutenbergId !== null) {
    if (typeof raw.gutenbergId !== 'number' || !Number.isInteger(raw.gutenbergId) || raw.gutenbergId <= 0) {
      throw new ValidationError('gutenbergId must be a positive integer')
    }
    gutenbergId = raw.gutenbergId
  }

  // Optional: the book's own stylesheet, cleaned by the browser
  // (lib/book/css-clean.ts). The reader cleans it again before using it,
  // so this only bounds its size.
  const css = parseBookCss(raw.css)

  // Optional: a PDF or a comic says so; anything else is an ordinary book.
  const format = raw.format === 'pdf' || raw.format === 'cbz' ? raw.format : null
  const notice = typeof raw.notice === 'string' && raw.notice.trim() ? raw.notice.trim().slice(0, 1000) : null

  return { title: title.trim(), author, sourceFilename, contentHash, gutenbergId, css, format, notice }
}

/**
 * Caps on the picture references a chapter may carry.
 *
 * A reference is a name and a number, so these are not about bytes; they are
 * about refusing a client that has gone wrong before it writes nonsense into
 * a jsonb column nothing later validates.
 */
const MAX_CHAPTER_BLOCKS = 5000
const MAX_BLOCK_MARKS = 500
/** Matches MAX_DEPTH in lib/epub/nav.ts; deeper stops being navigation. */
const MAX_CHAPTER_DEPTH = 5
const MAX_IMAGE_HREF = 512
/** A code listing longer than this is not one a reader reads on a page. */
const MAX_CODE_CHARS = 50_000
const LANG = /^[\w+#.-]{1,32}$/

const BLOCK_KINDS = new Set(['h1', 'h2', 'h3', 'p', 'li', 'blockquote', 'hr', 'figure', 'code', 'table'])
/** Caps on a table's shape: bounds on what one block may carry into a jsonb column. The extractor trims to them. */
const { rows: MAX_TABLE_ROWS, cells: MAX_TABLE_CELLS, cellChars: MAX_CELL_CHARS } = TABLE_CAPS
const MARK_KINDS = new Set(['em', 'strong', 'code', 'sup', 'sub', 'smallcaps', 'underline', 'strike', 'small', 'br'])

export type ChapterBlockInput = {
  kind: string
  start: number
  end: number
  marks: { start: number; end: number; kind: string }[]
  ordered?: boolean
  href?: string
  code?: string
  lang?: string
  align?: 'center' | 'right'
  table?: TableData
  boxed?: boolean
  indent?: boolean
  term?: boolean
  maths?: MathRange[]
  notes?: NoteRange[]
  links?: LinkRange[]
  endMark?: string
  pages?: string[]
}

/** A block's page labels: a few short strings. Anything else is dropped, not refused. */
function parsePages(raw: unknown[]): string[] {
  return raw.filter((p): p is string => typeof p === 'string' && p.length > 0 && p.length <= 16).slice(0, 50)
}

/** Formulas: ranges inside the block, each with MathML of bounded size. The reader sanitises it again. */
function parseMaths(raw: unknown[], blockLength: number): MathRange[] {
  if (raw.length > 5000) throw new ValidationError('chapter.blocks[].maths holds too many formulas')
  return raw.map((m) => {
    const r = asRecord(m)
    const [s, e] = parseOffsetPair(r, 'chapter.blocks[].maths[]')
    if (e > blockLength || typeof r.mathml !== 'string' || r.mathml.length > 100_000 || !r.mathml.startsWith('<math')) {
      throw new ValidationError('chapter.blocks[].maths[] must be a formula inside its block')
    }
    return { start: s, end: e, mathml: r.mathml }
  })
}

/**
 * Links: a range inside the block, leading either to a web address or to a
 * chapter and an offset in this book. The address is drawn as an <a href>,
 * so only http(s) and mailto pass - never javascript: or data:.
 */
function parseLinks(raw: unknown[], blockLength: number): LinkRange[] {
  if (raw.length > 2000) throw new ValidationError('chapter.blocks[].links holds too many links')
  return raw.map((l) => {
    const r = asRecord(l)
    const [s, e] = parseOffsetPair(r, 'chapter.blocks[].links[]')
    if (e > blockLength) throw new ValidationError('chapter.blocks[].links[] must be inside its block')
    if (typeof r.href === 'string') {
      if (r.href.length > 2000 || !/^(https?:\/\/|mailto:)/i.test(r.href)) {
        throw new ValidationError('chapter.blocks[].links[].href must be a web or mail address')
      }
      return { start: s, end: e, href: r.href }
    }
    const { chapter, at } = r
    if (
      typeof chapter !== 'number' || !Number.isInteger(chapter) || chapter < 0 ||
      typeof at !== 'number' || !Number.isInteger(at) || at < 0
    ) {
      throw new ValidationError('chapter.blocks[].links[] must lead to an address or a place in the book')
    }
    return { start: s, end: e, chapter, at }
  })
}

/** Note references: ranges inside the block, each with the note's words. */
function parseNotes(raw: unknown[], blockLength: number): NoteRange[] {
  if (raw.length > 2000) throw new ValidationError('chapter.blocks[].notes holds too many notes')
  return raw.map((n) => {
    const r = asRecord(n)
    const { at, label, text } = r
    if (
      typeof at !== 'number' ||
      !Number.isInteger(at) ||
      at < 0 ||
      at > blockLength ||
      typeof label !== 'string' ||
      label.length > 8 ||
      typeof text !== 'string' ||
      text.length > 8000
    ) {
      throw new ValidationError('chapter.blocks[].notes[] must be a note inside its block')
    }
    return { at, label, text }
  })
}

/** A table's rows and caption, or a ValidationError. */
function parseTable(raw: unknown): TableData {
  const t = asRecord(raw)
  if (!Array.isArray(t.rows) || t.rows.length === 0 || t.rows.length > MAX_TABLE_ROWS) {
    throw new ValidationError(`chapter.blocks[].table.rows must hold 1 to ${MAX_TABLE_ROWS} rows`)
  }
  const rows = t.rows.map((r) => {
    const cells = asRecord(r).cells
    if (!Array.isArray(cells) || cells.length > MAX_TABLE_CELLS) {
      throw new ValidationError(`chapter.blocks[].table rows must hold at most ${MAX_TABLE_CELLS} cells`)
    }
    return {
      cells: cells.map((c) => {
        const cell = asRecord(c)
        if (typeof cell.text !== 'string' || cell.text.length > MAX_CELL_CHARS) {
          throw new ValidationError('chapter.blocks[].table cells need text')
        }
        const span = cell.colspan
        return {
          text: cell.text,
          ...(cell.header === true ? { header: true } : {}),
          ...(Number.isInteger(span) && (span as number) > 1 && (span as number) <= MAX_TABLE_CELLS ? { colspan: span as number } : {}),
        }
      }),
    }
  })
  const caption = typeof t.caption === 'string' && t.caption ? t.caption.slice(0, MAX_CELL_CHARS) : undefined
  return { rows, ...(caption ? { caption } : {}) }
}

function parseOffsetPair(raw: Record<string, unknown>, what: string): [number, number] {
  const start = raw.start
  const end = raw.end
  if (typeof start !== 'number' || !Number.isInteger(start) || start < 0) {
    throw new ValidationError(`${what}.start must be a non-negative integer`)
  }
  if (typeof end !== 'number' || !Number.isInteger(end) || end < start) {
    throw new ValidationError(`${what}.end must be an integer no smaller than start`)
  }
  return [start, end]
}

function parseChapterBlocks(raw: unknown): ChapterBlockInput[] {
  // Absent is legitimate, not an error: a book with no structure worth
  // keeping, and every client written before this existed, both send
  // nothing.
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw)) {
    throw new ValidationError('chapter.blocks must be an array')
  }
  if (raw.length > MAX_CHAPTER_BLOCKS) {
    throw new ValidationError(
      `chapter.blocks must contain no more than ${MAX_CHAPTER_BLOCKS} entries`,
    )
  }
  return raw.map((entry) => {
    const block = asRecord(entry)
    const kind = block.kind
    if (typeof kind !== 'string' || !BLOCK_KINDS.has(kind)) {
      throw new ValidationError(`chapter.blocks[].kind must be one of ${[...BLOCK_KINDS].join(', ')}`)
    }
    const [start, end] = parseOffsetPair(block, 'chapter.blocks[]')

    const rawMarks = block.marks
    if (rawMarks !== undefined && !Array.isArray(rawMarks)) {
      throw new ValidationError('chapter.blocks[].marks must be an array')
    }
    const marks = ((rawMarks as unknown[]) ?? []).slice(0, MAX_BLOCK_MARKS).map((m) => {
      const mark = asRecord(m)
      if (typeof mark.kind !== 'string' || !MARK_KINDS.has(mark.kind)) {
        throw new ValidationError(`chapter.blocks[].marks[].kind must be one of ${[...MARK_KINDS].join(', ')}`)
      }
      const [s, e] = parseOffsetPair(mark, 'chapter.blocks[].marks[]')
      return { start: s, end: e, kind: mark.kind }
    })

    const href = block.href
    if (href !== undefined && (typeof href !== 'string' || href.length > MAX_IMAGE_HREF)) {
      throw new ValidationError('chapter.blocks[].href must be a string')
    }

    const code = block.code
    if (code !== undefined && (typeof code !== 'string' || code.length > MAX_CODE_CHARS)) {
      throw new ValidationError(`chapter.blocks[].code must be a string of at most ${MAX_CODE_CHARS} characters`)
    }
    // Dropped rather than refused: a language is a hint for colouring, and
    // a book's odd class name is no reason to fail its upload.
    const lang = typeof block.lang === 'string' && LANG.test(block.lang) ? block.lang : undefined

    return {
      kind,
      start,
      end,
      marks,
      ...(block.ordered === true ? { ordered: true } : {}),
      ...(typeof href === 'string' && href ? { href } : {}),
      ...(kind === 'code' && typeof code === 'string' ? { code } : {}),
      ...(kind === 'code' && lang ? { lang } : {}),
      // Anything else is the reader's default, not an error.
      ...(block.align === 'center' || block.align === 'right' ? { align: block.align } : {}),
      ...(kind === 'table' && block.table !== undefined ? { table: parseTable(block.table) } : {}),
      ...(block.boxed === true ? { boxed: true } : {}),
      ...(block.indent === true ? { indent: true } : {}),
      ...(block.term === true ? { term: true } : {}),
      ...(typeof block.endMark === 'string' && block.endMark.length <= 2 ? { endMark: block.endMark } : {}),
      ...(Array.isArray(block.pages) ? { pages: parsePages(block.pages) } : {}),
      ...(Array.isArray(block.maths) ? { maths: parseMaths(block.maths, end - start) } : {}),
      ...(Array.isArray(block.notes) ? { notes: parseNotes(block.notes, end - start) } : {}),
      ...(Array.isArray(block.links) ? { links: parseLinks(block.links, end - start) } : {}),
    }
  })
}

/**
 * Upgrade formatting's body: the whole book, re-read from its file, as an
 * upload would send it (lib/book/upgrade.ts).
 */
export function parseUpgradeBody(body: unknown): {
  css: string | null
  chapters: { text: string; blocks: ChapterBlockInput[]; html: string | null }[]
} {
  const raw = asRecord(body)
  return {
    css: parseBookCss(raw.css),
    chapters: parseChaptersBody({ chapters: raw.chapters }).map(({ text, blocks, html }) => ({ text, blocks, html })),
  }
}

function parseChapterHtml(raw: unknown): string | null {
  if (raw === undefined || raw === null || raw === '') return null
  if (typeof raw !== 'string' || raw.length > MAX_CHAPTER_HTML) {
    throw new ValidationError(`chapter.html must be a string of at most ${MAX_CHAPTER_HTML} characters`)
  }
  return raw
}

export function parseChaptersBody(
  body: unknown,
): {
  index: number
  title: string
  text: string
  depth: number
  matter: ChapterMatter
  blocks: ChapterBlockInput[]
  html: string | null
}[] {
  const raw = asRecord(body)
  const list = raw.chapters
  if (!Array.isArray(list) || list.length === 0) {
    throw new ValidationError('chapters must be a non-empty array')
  }

  return list.map((entry) => {
    const chapter = asRecord(entry)
    const index = chapter.index
    const title = chapter.title
    const text = chapter.text

    if (
      typeof index !== 'number' ||
      !Number.isInteger(index) ||
      index < 0 ||
      index > MAX_INDEX
    ) {
      throw new ValidationError(
        `chapter.index must be a non-negative integer no greater than ${MAX_INDEX}`,
      )
    }
    if (typeof title !== 'string' || !title.trim()) {
      throw new ValidationError('chapter.title must be a non-empty string')
    }
    if (typeof text !== 'string') {
      throw new ValidationError('chapter.text must be a string')
    }
    // Clamped rather than rejected: an absurd depth is a client bug, but it
    // is not worth refusing a whole book's text over, and the sidebar only
    // indents to a few levels anyway.
    const rawDepth = chapter.depth
    const depth =
      typeof rawDepth === 'number' && Number.isInteger(rawDepth) && rawDepth > 0
        ? Math.min(rawDepth, MAX_CHAPTER_DEPTH)
        : 0

    return {
      index,
      title: title.trim().slice(0, MAX_TITLE),
      text,
      depth,
      // Anything unrecognised is the book. A client that has not been
      // updated, or one sending nonsense, gets a chapter shown and
      // narrated rather than one silently missing from both.
      matter: chapter.matter === 'front' || chapter.matter === 'back' ? chapter.matter : 'body',
      blocks: parseChapterBlocks(chapter.blocks),
      // Optional: the chapter's own cleaned markup (lib/book/clean.ts). Its
      // text is not trusted to match - the reader checks it against the
      // chunks before it shows the markup - so only its size is bounded.
      html: parseChapterHtml(chapter.html),
    }
  })
}

/**
 * One cap, three endpoints. `prepare`, the rendition upload and the voice
 * body all become part of the (chunkId, providerId, voiceId) rendition key,
 * so they must agree byte for byte - and they did not: 64 here, 100 in
 * parsePrepareBody, and nothing at all on the upload route. A 300-character
 * value therefore became a 300-character path segment, failed writeFile with
 * ENAMETOOLONG *inside* storeRendition's try, and marked a chunk whose text
 * and prior audio were perfectly fine as `failed`. Exported so the routes
 * cannot drift apart again.
 */
export const MAX_VOICE_ID = 64
const MAX_KEY = 500

export function parseVoiceBody(body: unknown): { voiceId: string } {
  const raw = asRecord(body)
  const voiceId = raw.voiceId
  if (typeof voiceId !== 'string' || !voiceId.trim() || voiceId.length > MAX_VOICE_ID) {
    throw new ValidationError('voiceId must be a non-empty string under 64 characters')
  }
  return { voiceId: voiceId.trim() }
}

// The voice id is half of the (chunkId, providerId, voiceId) rendition key,
// so prepare and upload MUST agree on it byte for byte. The upload route
// trims; returning the raw value here meant "af_heart " prepared under one
// key and stored under another, so every run missed the cache and
// re-synthesized all 448 chunks. Trimmed to match parseVoiceBody, which also
// rejects a whitespace-only value rather than storing an empty key.
export function parsePrepareBody(body: unknown): { voiceId: string } {
  const record = asRecord(body)
  const voiceId = record.voiceId
  if (typeof voiceId !== 'string' || voiceId.trim().length === 0) {
    throw new ValidationError('voiceId is required')
  }
  if (voiceId.length > MAX_VOICE_ID) {
    throw new ValidationError('voiceId is too long')
  }
  return { voiceId: voiceId.trim() }
}

export function parseApiKeyBody(body: unknown): { key: string | null } {
  const raw = asRecord(body)
  const key = raw.key
  if (key === null || key === '') return { key: null }
  if (typeof key !== 'string' || key.length > MAX_KEY) {
    throw new ValidationError('key must be a string under 500 characters, or null to clear it')
  }
  return { key }
}
