import { NUMBERED, ROMAN_HEAD, type Paragraph, type Span } from './layout'

/**
 * What each paragraph of a PDF is: a heading, a list's item, a listing, or
 * prose. The layout (lib/pdf/layout.ts) says where paragraphs begin and end;
 * this reads how each is set and worded.
 *
 * A heading is known by its dress, in the order a book's designer reaches
 * for it: larger type; small capitals, or a line numbered in roman and set
 * in capitals (a journal's "II. METHOD"); bold; and, for the lowest level, a
 * short line wholly in italic. Whatever its dress, it is short and does not
 * end as a sentence does, and a caption ("Figure 3.") is not one.
 */

export type Element =
  | { kind: 'h1' | 'h2' | 'h3' | 'p'; spans: Span[] }
  | { kind: 'figure'; key: string; caption: Span[] | null; /** A picture of text (an equation, a table): drawn as ink, so it follows the theme. */ ink?: boolean }
  | { kind: 'table'; rows: NonNullable<Paragraph['table']>; caption: Span[] | null }
  | { kind: 'ul' | 'ol'; items: Span[][] }
  | { kind: 'pre'; code: string }

/** A heading is a line or two. Past this, larger type is a pull quote or a title page's blurb. */
const MAX_HEADING_CHARS = 160
/** A heading known only by its italic is shorter still: a sentence in italic is a sentence. */
const MAX_ITALIC_HEADING_CHARS = 80
/** Prose ends in punctuation; headings do not. */
const SENTENCE_END = /[.,;:!?]["'”’)\]]?$/
/** "Figure 18.1 ...", "Table 3 ...": set like a heading, but a caption. */
const CAPTION_LEAD = /^(figure|fig|table|plate|exhibit|chart|box|listing)\b[\s.]*\d/i

/** "Table 4.3. Estimated values ...": the caption set above a table. */
const TABLE_LEAD = /^table\b[\s.]*[\dIVXLC]/i
/** A caption is a line or two; a longer paragraph that opens so is prose that mentions a table. */
const MAX_CAPTION_CHARS = 300

const round = (size: number) => Math.round(size * 2) / 2

export type Levels = {
  /** The smallest size that is a heading's and not the prose's. */
  min: number
  levelOf: (size: number) => 'h1' | 'h2' | 'h3' | null
}

/**
 * The size the book's prose is set in, and the heading level each larger
 * size earns: the largest is h1, the next h2, every other h3. Sizes are
 * weighed by how much text is set in them, so a title page does not pass
 * for the body, and only sizes that some short, unpunctuated line uses are
 * ranked, so a display size used once for a quotation takes no level.
 */
export function levelsOf(paragraphs: Paragraph[]): Levels {
  const weight = new Map<number, number>()
  for (const p of paragraphs) weight.set(round(p.size), (weight.get(round(p.size)) ?? 0) + p.text.length)
  const body = [...weight.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 12
  // Headings are a little of a book. Where a tenth of it is short lines in
  // larger type, the sizes are not a designer's: they are a scan's text
  // layer, each line the size its recogniser guessed. Only type far larger
  // than the prose says anything there.
  const all = paragraphs.reduce((n, p) => n + p.text.length, 0)
  const loose = paragraphs.filter((p) => headed(p, body * 1.15)).reduce((n, p) => n + p.text.length, 0)
  const min = body * (loose > all * 0.1 ? 1.6 : 1.15)
  const larger = [...new Set(paragraphs.filter((p) => headed(p, min)).map((p) => round(p.size)))].sort((a, b) => b - a)
  const kinds = ['h1', 'h2', 'h3'] as const
  return {
    min,
    levelOf: (size) => {
      const at = larger.indexOf(round(size))
      return at < 0 ? null : kinds[Math.min(at, 2)]
    },
  }
}

/** Set at a heading's size, and short and unpunctuated enough to be one. */
function headed(p: Paragraph, min: number): boolean {
  return headlike(p) && p.size >= min
}

/** Short and unpunctuated enough to be a heading, whatever it is set in. */
function headlike(p: Paragraph): boolean {
  return p.code === undefined && !p.figure && !p.table && !p.caption && !p.bullet && p.text.length > 0 && p.text.length <= MAX_HEADING_CHARS && !SENTENCE_END.test(p.text) && !CAPTION_LEAD.test(p.text)
}

const plainOf = (spans: Span[]) => spans.map((s) => s.text).join('')

/** The share of a paragraph's characters set a given way. */
function share(p: Paragraph, set: (s: Span) => boolean | undefined): number {
  const total = p.spans.reduce((n, s) => n + s.text.trim().length, 0)
  return total === 0 ? 0 : p.spans.filter(set).reduce((n, s) => n + s.text.trim().length, 0) / total
}

/** The spans with their first `n` characters taken off. */
function dropLeading(spans: Span[], n: number): Span[] {
  const out: Span[] = []
  let left = n
  for (const span of spans) {
    if (left >= span.text.length) {
      left -= span.text.length
      continue
    }
    out.push(left > 0 ? { ...span, text: span.text.slice(left) } : span)
    left = 0
  }
  return out
}

export function elementsOf(paragraphs: Paragraph[], levels: Levels): Element[] {
  const out: Element[] = []
  for (let i = 0; i < paragraphs.length; i += 1) {
    const p = paragraphs[i]
    if (p.code !== undefined) {
      out.push({ kind: 'pre', code: p.code })
      continue
    }
    if (p.table) {
      // The caption set above it becomes the table's own, and is drawn with it.
      const before = out[out.length - 1]
      const caption = before?.kind === 'p' && TABLE_LEAD.test(plainOf(before.spans)) && plainOf(before.spans).length <= MAX_CAPTION_CHARS ? before.spans : null
      if (caption) out.pop()
      out.push({ kind: 'table', rows: p.table, caption })
      continue
    }
    if (p.figure?.kind) {
      // An equation or a table shown as a picture has no words to fall back to: past the allowance it is left out.
      if (p.figure.key) out.push({ kind: 'figure', key: p.figure.key, caption: null, ink: true })
      continue
    }
    if (p.figure) {
      const caption = paragraphs[i + 1]?.caption ? paragraphs[i + 1].spans : null
      if (caption) i += 1
      // A picture past the book's allowance has no key: its caption stays, as text.
      if (p.figure.key) out.push({ kind: 'figure', key: p.figure.key, caption })
      else if (caption) out.push({ kind: 'p', spans: caption })
      continue
    }
    if (p.bullet) {
      const last = out[out.length - 1]
      if (last?.kind === 'ul') last.items.push(p.spans)
      else out.push({ kind: 'ul', items: [p.spans] })
      continue
    }
    // Numbered items are a list only when they count: 1, 2, ... A lone "1."
    // is a heading or a sentence that starts with a number.
    if (NUMBERED.exec(p.text)?.[1] === '1') {
      const items: Span[][] = []
      let k = i
      for (; k < paragraphs.length; k += 1) {
        const numbered = paragraphs[k].code === undefined ? NUMBERED.exec(paragraphs[k].text) : null
        if (!numbered || Number(numbered[1]) !== items.length + 1) break
        items.push(dropLeading(paragraphs[k].spans, numbered[0].length))
      }
      if (items.length >= 2) {
        out.push({ kind: 'ol', items })
        i = k - 1
        continue
      }
    }

    const sized = headed(p, levels.min) ? levels.levelOf(p.size) : null
    if (sized) {
      out.push({ kind: sized, spans: p.spans })
      continue
    }
    if (headlike(p)) {
      // The face was the heading's whole dress; as a heading it does not need it.
      const undressed = p.spans.map(({ bold: _bold, italic: _italic, caps: _caps, ...rest }) => rest)
      if (ROMAN_HEAD.test(p.text) || share(p, (s) => s.caps) >= 0.85) {
        out.push({ kind: 'h2', spans: undressed })
        continue
      }
      if (share(p, (s) => s.bold) >= 0.85) {
        out.push({ kind: 'h3', spans: undressed })
        continue
      }
      if (share(p, (s) => s.italic) >= 0.85 && p.text.length <= MAX_ITALIC_HEADING_CHARS && /^[A-Z0-9(]/.test(p.text)) {
        out.push({ kind: 'h3', spans: undressed })
        continue
      }
    }
    out.push({ kind: 'p', spans: p.spans })
  }
  return out
}
