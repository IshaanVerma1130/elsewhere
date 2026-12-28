import { readingOrder } from './columns'
import { equationsIn } from './equations'
import type { Style } from './fonts'
import type { Box, Picture, PictureKind } from './figures'
import type { GridCell } from './regions'
import { tablesIn } from './tables'

/**
 * Reading text back out of a PDF page's layout.
 *
 * A PDF has no paragraphs, only runs of glyphs placed on a page. This puts
 * runs on lines, finds the columns the lines sit in (lib/pdf/columns.ts),
 * makes paragraphs of each column by the gaps and indents between lines, and
 * joins a paragraph that a column or a page broke in two. Running heads and
 * feet are taken out before any of it (lib/pdf/furniture.ts). What kind of
 * thing each paragraph is (a heading, a list, a listing) is decided after,
 * in lib/pdf/structure.ts.
 *
 * Everything here is arithmetic on boxes: no DOM and no canvas, so it runs
 * under Node for scripts/pdf-score.mts exactly as it does at upload. It is
 * still a heuristic: tables, figures and footnotes are not yet told apart
 * from prose (docs/superpowers/specs/2026-11-10-pdf-parsing-design.md §6).
 */

/** A run as PDF.js gives it: `transform` is [a, b, c, d, x, y] in the page's own space, y up. */
export type TextItem = {
  str: string
  width?: number
  height?: number
  transform: number[]
  fontName?: string
}

/** How a stretch of text is set, beyond its words. */
export type Inline = Style & {
  /** Raised or lowered beside the line: a superscript or a subscript. */
  shift?: 'sup' | 'sub'
  /** Where a link over it leads: a web or mail address. */
  href?: string
  /** A footnote's marker: the words of the note it opens. */
  note?: string
}

/**
 * A run as the page shows it: x from the left, y (its baseline) from the
 * top. `flat` says its size is not to be read into: see withMeaningfulMono.
 */
export type Run = {
  str: string
  x: number
  y: number
  w: number
  h: number
  flat?: boolean
  /** It stands for a picture: which of the page's, and how tall the picture is. */
  figure?: number
  tall?: number
} & Inline

/** The words of a run that stands for a picture: the object replacement character. */
const FIGURE = '\ufffc'

/**
 * `images` are the boxes of the page's pictures (lib/pdf/figures.ts).
 * `rules` are its ruling lines, which a table is known by; it is left out for
 * a page whose drawing was not read (a scan, whose words are a recogniser's
 * guesses), and on such a page no table or equation is looked for.
 */
export type PageModel = { width: number; height: number; runs: Run[]; images?: Picture[]; rules?: Box[] }

/** Runs on one baseline with no gap wide enough to be a gutter between them. */
export type Fragment = { x0: number; x1: number; y: number; h: number; runs: Run[] }

/** Words set one way. A paragraph is a list of these; its text is theirs, joined. */
export type Span = { text: string } & Inline

export type Paragraph = {
  spans: Span[]
  /** The spans' words, for the rules that read them. */
  text: string
  /** The tallest run in it: a heading is set larger. */
  size: number
  /** The first paragraph of a column or a page: where a broken paragraph resumes. */
  opens?: boolean
  /** It began with a bullet, which is not kept in its words. */
  bullet?: boolean
  /** A listing in fixed-width type: its lines as printed, indents kept. `text` is the same. */
  code?: string
  /**
   * A picture, by its box on the page: it has no words. `key` is what its
   * image is stored under. With a `kind` it is not a figure but a display
   * equation, or a table that could not be rebuilt, shown as a picture.
   */
  figure?: { box: Box; key?: string; kind?: PictureKind }
  /** The caption under the picture before it. */
  caption?: boolean
  /** A table rebuilt from the page's words, row by row. `text` is its cells' words, for the rules that read them. */
  table?: { spans: Span[]; header?: boolean; colspan?: number }[][]
}

/** A paragraph at the foot of a column that opens with a footnote's marker: a footnote, if the page cites it. */
type Foot = Paragraph & { foot: string }

const median = (nums: number[], fallback: number): number => {
  if (nums.length === 0) return fallback
  const sorted = [...nums].sort((a, b) => a - b)
  return sorted[Math.floor((sorted.length - 1) / 2)]
}

import { UNMAPPED } from './glyphs'

/** Control characters, tab and line breaks aside. */
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g

/**
 * A space that is an item of its own, taken into the run before it. Dropped
 * instead, the room it takes is a gap, and on a justified line stretched
 * wide (a space a little under a line high) the gap is wide enough to cut
 * the line into fragments, which a table is found in.
 */
function closeUp(out: Run[], item: TextItem, viewport: number[]): void {
  const prev = out[out.length - 1]
  const t = item.transform
  if (!prev || !item.width || !t || typeof item.str !== 'string' || !item.str) return
  const [a, b, c, d, e, f] = viewport
  const x = a * t[4] + c * t[5] + e
  const y = b * t[4] + d * t[5] + f
  // A whitespace item several type heights wide is the gap between two cells of a table, which must stay a gap:
  // absorbed, the first cell ran into the second (arXiv 2611.09896, Table I read as prose). A word space in a
  // justified line is about 2.8 heights in some books (Landau's Statistical Physics), so the bar sits above that.
  const space = item.width <= prev.h * SPACE_EMS
  if (space && Math.abs(y - prev.y) <= prev.h * 0.3 && Math.abs(x - (prev.x + prev.w)) <= 1.5 && !/\s$/.test(prev.str)) {
    prev.str += ' '
    prev.w += item.width
  }
}

/**
 * A page's runs where the reader sees them. The viewport's transform turns
 * the page's own space (y up, any rotation, any crop offset) into the
 * displayed one. Text set sideways is left out: on these pages it is a
 * watermark in the margin or the label of a chart's axis, never prose.
 */
export function runsOf(items: TextItem[], viewport: number[], styles: Map<string, Style> = new Map()): Run[] {
  const [a, b, c, d, e, f] = viewport
  const out: Run[] = []
  for (const item of items) {
    if (typeof item.str !== 'string' || !item.transform) continue
    // A glyph its font gives no character for comes through as a control
    // character, often NUL, and a formula is full of them. They are nothing
    // to read, and a NUL in a chapter is refused by the database outright.
    // A glyph that is the whole item is kept, as a mark mendGlyphs reads: it
    // is usually a ligature the font has no character for (lib/pdf/glyphs.ts).
    const str = item.str === '\u0000' ? UNMAPPED : item.str.replace(CONTROL, '')
    if (!str.trim()) {
      closeUp(out, item, viewport)
      continue
    }
    const t = item.transform
    const m0 = a * t[0] + c * t[1]
    const m1 = b * t[0] + d * t[1]
    if (m0 <= 0 || Math.abs(m1) > Math.abs(m0) * 0.3) continue
    const h = item.height || Math.hypot(a * t[2] + c * t[3], b * t[2] + d * t[3]) || 12
    // A run with no width of its own is given a plausible one, so that it still covers ground.
    const w = item.width || str.length * h * 0.5
    out.push({ str, x: a * t[4] + c * t[5] + e, y: b * t[4] + d * t[5] + f, w, h, ...styles.get(item.fontName ?? '') })
  }
  return out
}

/** The runs of one line of type: `y` and `h` are those of its tallest run. */
export type Row = { y: number; h: number; runs: Run[] }

/**
 * Whether a run sits on a row. Type of one size shares a baseline. Smaller
 * type beside it is a superscript or a subscript: its baseline is off the
 * line's, but its box still lies across the line. A letter or two set far
 * larger is a drop cap, which hangs beside several lines and is none of them.
 */
function onRow(row: Row, run: Run): boolean {
  const [small, big] = run.h < row.h ? [run, row] : [row, run]
  if (small.h >= big.h * 0.8) return Math.abs(run.y - row.y) <= big.h * 0.45
  const cap = run.h > row.h ? run : row.runs.length === 1 ? row.runs[0] : null
  if (cap && cap.h >= small.h * 1.7 && cap.str.trim().length <= 2 && /[A-Z]/.test(cap.str)) return false
  const overlap = Math.min(small.y, big.y + big.h * 0.15) - Math.max(small.y - small.h, big.y - big.h)
  return overlap >= small.h * 0.4
}

/**
 * Runs that share a line of type, top to bottom, each row left to right.
 * Smaller type whose baseline is off its row's is marked raised or lowered.
 */
export function rowsOf(runs: Run[]): Row[] {
  const sorted = [...runs].sort((p, q) => p.y - q.y || p.x - q.x)
  const rows: Row[] = []
  let row: Row | null = null
  for (const run of sorted) {
    if (row && onRow(row, run)) {
      row.runs.push(run)
      if (run.h > row.h) [row.y, row.h] = [run.y, run.h]
    } else {
      row = { y: run.y, h: run.h, runs: [run] }
      rows.push(row)
    }
  }
  for (const r of rows) {
    r.runs.sort((p, q) => p.x - q.x)
    for (const run of r.runs) {
      if (run.flat || run.h >= r.h * 0.8) continue
      if (run.y < r.y - r.h * 0.1) run.shift = 'sup'
      else if (run.y > r.y + r.h * 0.08) run.shift = 'sub'
    }
  }
  return rows
}

const sameSet = (p: Inline, q: Inline) =>
  Boolean(p.caps) === Boolean(q.caps) &&
  Boolean(p.bold) === Boolean(q.bold) &&
  Boolean(p.italic) === Boolean(q.italic) &&
  Boolean(p.mono) === Boolean(q.mono) &&
  p.shift === q.shift &&
  p.href === q.href &&
  p.note === q.note

const dressed = (s: Inline) => Boolean(s.bold || s.italic || s.mono || s.caps || s.shift || s.href || s.note)

/** Spans with every run of white space made one space, none at either end, and neighbours set alike made one. */
export function tidy(spans: Span[]): Span[] {
  const out: Span[] = []
  let spaced = true
  for (const span of spans) {
    let text = ''
    for (const ch of span.text.replace(/­/g, '')) {
      const space = /\s/.test(ch)
      if (space && spaced) continue
      text += space ? ' ' : ch
      spaced = space
    }
    if (!text) continue
    const last = out[out.length - 1]
    if (last && sameSet(last, span)) {
      last.text += text
      continue
    }
    // A space beside a link, a bold word or a subscript belongs to the plain
    // words next to it, not inside the link or under the line.
    if (last && text.startsWith(' ') && dressed(span) && !dressed(last)) {
      last.text += ' '
      text = text.slice(1)
    } else if (last && last.text.endsWith(' ') && dressed(last) && !dressed(span)) {
      last.text = last.text.slice(0, -1)
      if (!last.text) out.pop()
      if (!text.startsWith(' ')) text = ` ${text}`
    }
    if (text) out.push({ ...span, text })
  }
  const last = out[out.length - 1]
  if (last) {
    last.text = last.text.replace(/ $/, '')
    if (!last.text) out.pop()
  }
  return out
}

const inlineOf = ({ bold, italic, mono, caps, shift, href }: Inline): Inline => ({
  ...(caps ? { caps } : {}),
  ...(bold ? { bold } : {}),
  ...(italic ? { italic } : {}),
  ...(mono ? { mono } : {}),
  ...(shift ? { shift } : {}),
  ...(href ? { href } : {}),
})

/** A row's words as spans: a gap between runs with no space at either side is a space. */
export function spansOf(runs: Run[]): Span[] {
  const spans: Span[] = []
  let end = -Infinity
  let text = ''
  for (const run of runs) {
    const gap = text !== '' && run.x - end > 1.5 && !/\s$/.test(text) && !/^\s/.test(run.str)
    spans.push({ text: (gap ? ' ' : '') + run.str, ...inlineOf(run) })
    text += run.str
    end = run.x + run.w
  }
  return tidy(spans)
}

const plain = (spans: Span[]) => spans.map((s) => s.text).join('')

/** A row's words. */
export function textOf(runs: Run[]): string {
  return plain(spansOf(runs))
}

/**
 * Rows cut wherever the gap is wider than a word space usually is. Two
 * columns set on the same baselines are one row and two fragments, which is
 * what lets the gutter between them be found. The cut is generous (a
 * two-column journal's gutter is barely a line high): cutting a justified
 * line at a wide word space costs nothing, since a column's fragments are
 * put back on their lines.
 */
export function fragmentsOf(runs: Run[]): Fragment[] {
  const out: Fragment[] = []
  for (const row of rowsOf(runs)) {
    let current: Run[] = []
    let end = -Infinity
    const flush = () => {
      if (current.length === 0) return
      out.push({
        x0: current[0].x,
        x1: Math.max(...current.map((r) => r.x + r.w)),
        y: row.y,
        // A picture's stand is a thin strip at its foot, so that no line of
        // type is taken for part of it; the columns are found by its whole height.
        h: Math.max(...current.map((r) => r.tall ?? r.h)),
        runs: current,
      })
      current = []
    }
    for (const run of row.runs) {
      const last = current[current.length - 1]
      if (last && (run.figure !== undefined || last.figure !== undefined || run.x - end > Math.max(run.h, last.h) * 0.55)) flush()
      current.push(run)
      end = current.length === 1 ? run.x + run.w : Math.max(end, run.x + run.w)
    }
    flush()
  }
  return out
}

/** One line's spans onto the end of another's, mending a word the break hyphenated. */
function joined(spans: Span[], next: Span[]): Span[] {
  if (spans.length === 0) return next
  if (next.length === 0) return spans
  const last = spans[spans.length - 1]
  if (/[A-Za-z][-‐]$/.test(plain(spans)) && /^[a-z]/.test(plain(next))) {
    // A break hyphen is dropped. Where the rest of the word has a hyphen of
    // its own, this one is the compound's: "larger-" over "than-life" is
    // "larger-than-life", and "largerthan-life" is not a word.
    const compound = /^[a-z]*[-‐]/.test(plain(next))
    return tidy([...spans.slice(0, -1), { ...last, text: compound ? last.text : last.text.slice(0, -1) }, ...next])
  }
  return tidy([...spans.slice(0, -1), { ...last, text: `${last.text} ` }, ...next])
}

/** "II. THEORETICAL FRAMEWORK": a journal's section, numbered in roman and set in capitals. */
export const ROMAN_HEAD = /^[IVXLC]{1,6}\.\s+[A-Z0-9][A-Z0-9\s\-–:,&'’()]+$/

/**
 * A fixed-width font means a listing only where the rest of the book is set
 * otherwise. A scan's hidden text layer is one fixed-width font throughout,
 * and so is a typescript: there it says nothing, and is taken off. Such a
 * layer's sizes are a recogniser's guesses, word by word, so its runs are
 * marked `flat` and no word of it is read as raised or lowered.
 */
export function withMeaningfulMono(pages: PageModel[]): PageModel[] {
  let all = 0
  let mono = 0
  for (const page of pages) {
    for (const run of page.runs) {
      all += run.str.length
      if (run.mono) mono += run.str.length
    }
  }
  if (mono <= all * 0.6) return pages
  // `shift` too: finding the running heads has already put these runs on rows once.
  return pages.map((page) => ({ ...page, runs: page.runs.map(({ mono: _mono, shift: _shift, ...run }) => ({ ...run, flat: true })) }))
}

/** Glyphs that only ever mark a list item. */
const BULLET = /^[•●○◦▪■□‣⁃∙➢➤▶►✓✔❖◆◇]$/
/** Glyphs that mark one when they stand apart from the words: a dash opens a clause as readily as an item. */
const DASH = /^[-–—·*]$/

type Line = {
  spans: Span[]
  text: string
  y: number
  size: number
  /** Where its words start, a bullet aside, and where they end. */
  x0: number
  x1: number
  bullet: boolean
  /** Set in bold, in italic or in small capitals: all but a stray symbol of it. */
  bold: boolean
  italic: boolean
  caps: boolean
  /** Set wholly in fixed-width type, and in words: a line of a listing. */
  mono: boolean
  /** A fixed-width character's width, to count a listing's indents in. */
  pitch: number
  /** It opens with a footnote's marker (a number, a dagger), and this is the rest of it. */
  mark?: { label: string; rest: Span[] }
  /** Not a line of type: the picture or the table that stands here, and which of the page's it is. */
  figure?: Standing
  stand?: number
}

/** What stands in a column where a picture or a table was: its box, what it is, and a table's cells. */
type Standing = { box: Box; kind?: PictureKind; cells?: GridCell[][] }

/** "Figure 3." or "Fig. 2": how the caption under a picture opens. */
export const FIGURE_LEAD = /^(figure|fig)\b[\s.]*\d/i

/** What a footnote is marked with, standing alone: a number or a printer's mark, or a raised letter. */
const FOOT_MARK = /^(\d{1,3}|[*†‡§¶‖]{1,3})$/

function lineOf(row: Row): Line {
  let runs = row.runs
  let bullet = false
  const mark = runs[0].str.trim()
  if (runs.length > 1 && (BULLET.test(mark) || (DASH.test(mark) && runs[1].x - (runs[0].x + runs[0].w) > row.h * 0.5))) {
    bullet = true
    runs = runs.slice(1)
  }
  const spans = spansOf(runs)
  const inked = runs.filter((r) => r.str.trim())
  const first = inked[0] ?? runs[0]
  const text = plain(spans)
  const lead = first.str.trim()
  const marked = inked.length > 1 && (FOOT_MARK.test(lead) || (first.shift === 'sup' && /^[a-z]$/.test(lead)))
  // A heading's superscript, or the arrow in it, is often from another font.
  const total = inked.reduce((n, r) => n + r.str.trim().length, 0)
  const mostly = (set: (r: Run) => boolean | undefined) =>
    total > 0 && inked.filter(set).reduce((n, r) => n + r.str.trim().length, 0) >= total * 0.85
  return {
    spans,
    text,
    y: row.y,
    size: row.h,
    x0: first.x,
    x1: Math.max(...runs.map((r) => r.x + r.w)),
    bullet,
    bold: mostly((r) => r.bold),
    italic: mostly((r) => r.italic),
    caps: mostly((r) => r.caps),
    // A symbol font can call itself fixed-width; a line of arrows is not a listing.
    mono: inked.length > 0 && inked.every((r) => r.mono) && /[A-Za-z0-9]{2}/.test(text),
    pitch: median(inked.map((r) => r.w / Math.max(1, r.str.length)), row.h * 0.6),
    ...(marked ? { mark: { label: lead, rest: spansOf(runs.slice(runs.indexOf(first) + 1)) } } : {}),
  }
}

/** A whitespace item wider than this many type heights is a column's gap, not a word's space (see closeUp). */
const SPACE_EMS = 4

/** One column's fragments as lines, a drop cap put back on the word it opens. */
function linesOf(fragments: Fragment[]): Line[] {
  const usual = median(fragments.map((f) => f.h), 12)
  // A drop cap is a letter or two, far taller than the text, hung beside the lines it opens.
  const isCap = (f: Fragment) => f.h >= usual * 1.7 && /^["'“‘]?[A-Z]$/.test(textOf(f.runs))
  const caps = fragments.filter(isCap)
  const stands = fragments.flatMap((f) => f.runs).filter((r) => r.figure !== undefined)
  const lines = rowsOf(fragments.filter((f) => !isCap(f)).flatMap((f) => f.runs.filter((r) => r.figure === undefined))).map(lineOf)
  for (const r of stands) {
    lines.push({ spans: [], text: '', y: r.y, size: 0, x0: r.x, x1: r.x + r.w, bullet: false, bold: false, italic: false, caps: false, mono: false, pitch: 0, stand: r.figure })
  }
  for (const cap of caps) {
    const letter = textOf(cap.runs)
    // The lines a cap opens start just past its right edge, indented by its width. A heading
    // that sits above the paragraph and inside the cap's height starts far to the right (centred),
    // so it is not the line the cap opens (Introduction read "EI." before this). Earliest wins.
    const opened = lines.find((l) => Math.abs(l.x0 - cap.x1) <= usual && l.y >= cap.y - cap.h * 1.1 && l.y <= cap.y + 1 && /^[a-zA-Z]/.test(l.text))
    if (opened && opened.spans.length > 0) {
      opened.spans = tidy([{ ...opened.spans[0], text: letter + opened.spans[0].text }, ...opened.spans.slice(1)])
      opened.text = plain(opened.spans)
    } else {
      lines.push({ spans: [{ text: letter }], text: letter, y: cap.y, size: cap.h, x0: cap.x0, x1: cap.x1, bullet: false, bold: false, italic: false, caps: false, mono: false, pitch: cap.h * 0.6 })
    }
  }
  return lines.filter((l) => l.text || l.stand !== undefined).sort((p, q) => p.y - q.y)
}

/** "1." or "(1)" or "1)" opening an item. */
export const NUMBERED = /^\(?(\d{1,2})[.)]\s+/

/** A sentence ends here, as far as its last characters say. */
const ENDS = /[.!?:]["'”’)\]]?$/

/**
 * A column's lines as paragraphs. A paragraph ends at a gap clearly larger
 * than the usual line spacing, at a change of type size (a heading above its
 * prose), at a change between bold and not (a bold term over its
 * definition), around a short line dressed as a heading (in italic, in small
 * capitals, or numbered in roman), at a bullet, at a number that counts on
 * from the last ("1.", then "2."), or where the next line is indented from
 * the margin. An indented line only opens a paragraph where the lines around it
 * say so: the one before stands at the margin or ends its sentence, and the
 * one after returns to the margin unless this line is a paragraph by itself.
 * That leaves a list's hanging lines, each set in from its first, as they are.
 *
 * Lines in fixed-width type are a listing: kept line for line, with their
 * indents, through the blank lines a listing has.
 */
function paragraphsIn(all: Line[], pageHeight: number): (Paragraph | Foot)[] {
  const size = median(all.filter((l) => !l.figure).map((l) => l.size), 12)
  // Footnotes: at the foot of the column, in smaller type than its prose,
  // from a line that opens with a marker down to the column's end.
  const small = (l: Line) => !l.figure && l.size <= size * 0.92
  let cut = all.length
  for (let i = all.length - 1; i >= 0 && small(all[i]); i -= 1) {
    if (all[i].mark && all[i].y > pageHeight * 0.5) cut = i
  }
  const lines = all.slice(0, cut)
  const feet: Foot[] = []
  for (const line of all.slice(cut)) {
    const last = feet[feet.length - 1]
    if (line.mark) feet.push({ spans: line.mark.rest, text: plain(line.mark.rest), size: line.size, foot: line.mark.label })
    else if (last) {
      last.spans = joined(last.spans, line.spans)
      last.text = plain(last.spans)
    }
  }

  // The usual distance from one line to the next. A step smaller than the
  // type itself is not line spacing: it is a subscript, or half of a
  // fraction, and a page of formulas has more of those than of lines.
  const typed = lines.filter((l) => !l.figure)
  const gaps = typed
    .slice(1)
    .map((l, i) => l.y - typed[i].y)
    .filter((g) => g >= size * 0.8)
  const usual = median(gaps, size * 1.2)
  // The margin most lines start at. Indents only mean something where there is one.
  const lefts = new Map<number, number>()
  for (const l of typed) lefts.set(Math.round(l.x0), (lefts.get(Math.round(l.x0)) ?? 0) + 1)
  const [margin, atMargin] = [...lefts.entries()].sort((p, q) => q[1] - p[1])[0] ?? [0, 0]
  const flush = (l: Line) => Math.abs(l.x0 - margin) <= 1.5
  const indents = typed.length >= 4 && atMargin >= typed.length * 0.6
  // A line that stands as a heading does: short of the column's width, not
  // ending a sentence, and set apart by its face. A whole line of italic in
  // the middle of a paragraph runs the width of the column and is none.
  // Each is a paragraph by itself, so a section's head and the subsection's
  // under it stay two. (A bold head is cut out by its boldness, and may run
  // to a second line.)
  const right = Math.max(...typed.map((l) => l.x1), margin)
  const alone = (l: Line) =>
    !l.mono &&
    l.text.length <= 80 &&
    !/[.,;:!?]["'”’)\]]?$/.test(l.text) &&
    !l.bold &&
    (ROMAN_HEAD.test(l.text) || ((l.italic || l.caps) && l.x1 < margin + (right - margin) * 0.75 && /^[A-Z0-9(]/.test(l.text)))

  // The last number an item opened with. A line that begins "12." in the
  // middle of a sentence does not count on from it, and is left where it is.
  let counted = 0
  const counts = (l: Line) => {
    const n = Number(NUMBERED.exec(l.text)?.[1] ?? Number.NaN)
    if (n !== 1 && n !== counted + 1) return false
    counted = n
    return true
  }

  const out: Paragraph[] = []
  let current: Line[] = []
  const end = () => {
    if (current.length === 0) return
    const tallest = Math.max(...current.map((l) => l.size))
    if (current[0].mono) {
      const left = Math.min(...current.map((l) => l.x0))
      const pitch = median(current.map((l) => l.pitch), size * 0.6)
      const code = current
        .map((l, i) => {
          const blank = i > 0 && l.y - current[i - 1].y > usual * 1.6 ? '\n' : ''
          return blank + ' '.repeat(Math.max(0, Math.round((l.x0 - left) / pitch))) + l.text
        })
        .join('\n')
      out.push({ spans: [{ text: code, mono: true }], text: code, size: tallest, code })
    } else {
      let spans = current[0].spans
      for (let i = 1; i < current.length; i += 1) spans = joined(spans, current[i].spans)
      out.push({ spans, text: plain(spans), size: tallest, ...(current[0].bullet ? { bullet: true } : {}) })
    }
    current = []
  }
  for (const [i, line] of lines.entries()) {
    if (line.figure) {
      // A picture stands by itself between the paragraphs around it.
      end()
      const { box, kind, cells } = line.figure
      if (cells) {
        const rows = cells.map((row) => row.map((c) => ({ spans: cellSpans(c.runs), ...(c.header ? { header: true } : {}), ...(c.colspan ? { colspan: c.colspan } : {}) })))
        out.push({ spans: [], text: rows.flat().map((c) => plain(c.spans)).filter(Boolean).join(' '), size, table: rows })
      } else out.push({ spans: [], text: '', size, figure: { box, ...(kind ? { kind } : {}) } })
      continue
    }
    const prev = current[current.length - 1]
    const item = !line.mono && counts(line)
    if (prev) {
      const gap = line.y - prev.y
      if (prev.mono && line.mono) {
        // A listing runs on through its blank lines; a clear break ends it.
        if (gap > usual * 3) end()
      } else {
        const next = lines[i + 1]
        const indent = line.x0 - margin
        const indented =
          indents &&
          indent >= line.size * 0.8 &&
          indent <= line.size * 4 &&
          (flush(prev) || ENDS.test(prev.text)) &&
          (!next || flush(next) || ENDS.test(line.text))
        if (
          // Large type is leaded in proportion: a title's two lines are one title.
          gap > Math.max(usual * 1.5, 4, Math.min(prev.size, line.size) * 1.7) ||
          Math.abs(prev.size - line.size) > prev.size * 0.2 ||
          prev.mono !== line.mono ||
          prev.bold !== line.bold ||
          (line.bold && prev.italic !== line.italic) ||
          alone(prev) ||
          alone(line) ||
          line.bullet ||
          item ||
          indented
        ) {
          end()
        }
      }
    }
    current.push(line)
  }
  end()
  const kept = out.filter((p) => p.text || p.figure)
  for (const [i, p] of kept.entries()) {
    if (i > 0 && kept[i - 1].figure && !kept[i - 1].figure?.kind && !p.figure && FIGURE_LEAD.test(p.text)) p.caption = true
  }
  // Where a broken paragraph resumes: the column's first words, a picture and its caption aside.
  const opening = kept.find((p) => !p.figure && !p.caption && !p.table)
  if (opening) opening.opens = true
  return [...kept, ...feet.filter((p) => p.text)]
}

/** Longest note carried on its marker; the bound the text walk reads notes to. */
const MAX_NOTE_CHARS = 3000

/** A note is a sentence or more of words. The numbers under a chart, in small type at the foot of a column, are not. */
const NOTE_WORDS = /^["“‘(]?[A-Za-z][^\d]{12}/


/**
 * A table's cell as words. A subscript or superscript in a table's head is
 * often set so far off its line that it is a line of its own; one that
 * stands against the end of a larger run, within a line of it, is that run's.
 */
function cellSpans(runs: Run[]): Span[] {
  const copy = runs.map((r) => ({ ...r }))
  const tallest = Math.max(...copy.map((r) => r.h), 0)
  for (const r of copy) {
    if (r.h >= tallest * 0.8 || r.flat) continue
    const host = copy.find((b) => b.h >= r.h * 1.25 && Math.abs(r.x - (b.x + b.w)) <= 2.5 && Math.abs(r.y - b.y) <= b.h * 1.7)
    if (!host) continue
    r.shift = r.y > host.y ? 'sub' : 'sup'
    r.y = host.y
  }
  let spans: Span[] = []
  for (const row of rowsOf(copy)) spans = joined(spans, spansOf(row.runs))
  return spans
}

/** A table at least this share of the page's width is looked for on the whole page, before its columns are told apart. */
const WIDE = 0.55

/** What a display equation or a table is padded by, across and down, when it is cut from the page, in points: a run's width is an estimate, and italics overhang it. */
const PAD_X = 5
const PAD_Y = 2

/**
 * Tables and display equations in one column, taken out of its text: each
 * is put back as a stand, like a picture, and the picture or the table's
 * cells are made from what stood there (lib/pdf/tables.ts, equations.ts).
 */
function withRegions(column: Fragment[], page: PageModel, standing: Standing[], wide: boolean): Fragment[] {
  const text = column.filter((f) => !f.runs.some((r) => r.figure !== undefined))
  if (text.length < 3) return column
  const size = median(text.map((f) => f.h), 12)
  // The margin and the right edge are those of its lines of prose; a matrix's brackets stand in a column of their own.
  const prose = text.filter((f) => (textOf(f.runs).match(/\p{L}{4,}/gu)?.length ?? 0) >= 3)
  const lines = prose.length > 0 ? prose : text
  const lefts = new Map<number, number>()
  for (const f of lines) lefts.set(Math.round(f.x0), (lefts.get(Math.round(f.x0)) ?? 0) + 1)
  const left = [...lefts.entries()].sort((p, q) => q[1] - p[1] || p[0] - q[0])[0]?.[0] ?? 0
  const right = Math.max(...lines.map((f) => f.x1))
  const geo = { size, left, right }
  // On the whole page, only a table wider than a column is looked for: it is the one the columns would cut.
  const tables = tablesIn(column, page.rules ?? [], geo, wide).filter((t) => !wide || t.box.x1 - t.box.x0 >= page.width * WIDE)
  const equations = wide ? [] : equationsIn(column, new Set(tables.flatMap((t) => t.covers)), geo, page.rules ?? [])
  const found = [...tables, ...equations]
  if (found.length === 0) return column
  const gone = new Set(found.flatMap((r) => [...r.covers, ...r.drops]))
  const out = column.filter((f) => !gone.has(f))
  for (const r of found) {
    const box = {
      x0: Math.max(0, r.box.x0 - PAD_X),
      y0: Math.max(0, r.box.y0 - PAD_Y),
      x1: Math.min(page.width, r.box.x1 + PAD_X),
      y1: Math.min(page.height, r.box.y1 + PAD_Y),
    }
    standing.push({ box, kind: r.kind, ...(r.cells ? { cells: r.cells } : {}) })
    const run: Run = { str: FIGURE, x: box.x0, y: box.y1, w: box.x1 - box.x0, h: Math.min(12, box.y1 - box.y0), figure: standing.length - 1, tall: box.y1 - box.y0 }
    out.push({ x0: box.x0, x1: box.x1, y: box.y1, h: box.y1 - box.y0, runs: [run] })
  }
  return out
}

/**
 * A page's runs as paragraphs, in the order a reader takes its columns.
 *
 * A footnote is taken out of that order and given to its marker: the raised
 * number in the page's text that it is the note to. The marker then opens
 * the note where it is cited, and the note is not read out between the two
 * halves of whatever sentence the page broke.
 *
 * Only a footnote the page cites is treated so. Small type at the foot of a
 * column that opens with a number is as often the scale of a chart; with no
 * marker pointing at it, it is put back as the plain text it was.
 */
export function paragraphsOf(page: PageModel): Paragraph[] {
  // A picture takes its place among the lines as a run with no words, as
  // wide as it is, at its foot: the columns are then found around it as
  // around any line, and one that spans two columns parts them as a title
  // does. Words drawn over a picture are its labels, and are in the picture.
  const images = page.images ?? []
  const inside = (r: Run) => images.some((b) => r.x + r.w / 2 >= b.x0 && r.x + r.w / 2 <= b.x1 && r.y - r.h / 2 >= b.y0 && r.y - r.h / 2 <= b.y1)
  const stands: Run[] = images.map((b, i) => ({ str: FIGURE, x: b.x0, y: b.y1, w: b.x1 - b.x0, h: Math.min(12, b.y1 - b.y0), figure: i, tall: b.y1 - b.y0 }))
  const fragments = fragmentsOf([...page.runs.filter((r) => !inside(r)), ...stands])
  if (fragments.length === 0) return []
  // What can stand in a column where a picture or a table was: the page's pictures first.
  const standing: Standing[] = images.map((b) => ({ box: b, ...(b.kind ? { kind: b.kind } : {}) }))
  const boxed = (line: Line): Line => (line.stand === undefined ? line : { ...line, figure: standing[line.stand] })
  const scanned = page.rules === undefined || page.runs.some((r) => r.flat)
  const whole = scanned ? fragments : withRegions(fragments, page, standing, true)
  const columns = readingOrder(whole, page.width).map((column) => (scanned ? column : withRegions(column, page, standing, false)))
  const paragraphs = columns.flatMap((column) => paragraphsIn(linesOf(column).map(boxed), page.height))
  const isFoot = (p: Paragraph | Foot): p is Foot => 'foot' in p
  const feet = paragraphs.filter(isFoot)
  if (feet.length === 0) return paragraphs
  const cited = new Set<Paragraph>()
  for (const p of paragraphs) {
    if (isFoot(p) || p.code !== undefined || p.figure || p.table) continue
    for (const span of p.spans) {
      if (span.shift !== 'sup') continue
      const label = span.text.trim().replace(/^[[(]|[\]).,]$/g, '')
      const note = feet.find((f) => f.foot === label && !cited.has(f) && NOTE_WORDS.test(f.text))
      if (!note) continue
      cited.add(note)
      span.text = label
      span.note = note.text.slice(0, MAX_NOTE_CHARS)
    }
  }
  return paragraphs.flatMap((p): Paragraph[] => {
    if (!isFoot(p)) return [p]
    if (cited.has(p)) return []
    const { foot, ...rest } = p
    const spans = tidy([{ text: `${foot} ` }, ...rest.spans])
    return [{ ...rest, spans, text: plain(spans) }]
  })
}

/**
 * Mends paragraphs a column or a page broke in two: the one before stops
 * without ending its sentence, and the one that opens the next column goes
 * on in lower case, in the same size of type. A listing that a page broke
 * goes on as a listing.
 */
export function joinParagraphs(paragraphs: Paragraph[]): Paragraph[] {
  const out: Paragraph[] = []
  // A picture and its caption float: set at the head of a column, they sit
  // between the halves of a paragraph the column broke. The halves are
  // joined over them, and they follow the whole.
  let floats: Paragraph[] = []
  let body = -1
  const settle = () => {
    out.push(...floats)
    floats = []
  }
  for (const p of paragraphs) {
    // Only a figure floats. An equation or a table stays where it was set: what
    // follows it is a new paragraph, whatever its first letter.
    if ((p.figure && !p.figure.kind) || p.caption) {
      floats.push(p)
      continue
    }
    const prev = body >= 0 ? out[body] : undefined
    if (p.opens && prev?.code !== undefined && p.code !== undefined) {
      const code = `${prev.code}\n${p.code}`
      out[body] = { ...prev, spans: [{ text: code, mono: true }], text: code, code }
      settle()
      continue
    }
    const continues =
      p.opens &&
      prev &&
      prev.code === undefined &&
      p.code === undefined &&
      !prev.figure &&
      !prev.table &&
      !p.bullet &&
      Math.abs(prev.size - p.size) <= prev.size * 0.1 &&
      /^[a-z]/.test(p.text) &&
      !ENDS.test(prev.text)
    if (continues) {
      const spans = joined(prev.spans, p.spans)
      out[body] = { ...prev, spans, text: plain(spans) }
      settle()
    } else {
      settle()
      out.push(p)
      body = out.length - 1
    }
  }
  settle()
  return out
}

/** Fewer characters than this on a page that holds a picture: a scan. */
const SCAN_CHARS = 40

/**
 * What to tell the reader about scanned pages, or that the PDF cannot be
 * read at all. A scan's few stray characters (a page number, OCR noise)
 * are never narrated; the reader is told plainly which pages they were.
 */
export function scanNotice(pages: { chars: number; hasImage: boolean }[]): { scanned: number[]; refuse: boolean; notice: string | null } {
  const scanned = pages.flatMap((p, i) => (p.chars < SCAN_CHARS && p.hasImage ? [i + 1] : []))
  const withText = pages.filter((p) => p.chars >= SCAN_CHARS).length
  if (withText === 0 || scanned.length > pages.length * 0.6) {
    return { scanned, refuse: true, notice: null }
  }
  if (scanned.length === 0) return { scanned, refuse: false, notice: null }
  const list =
    scanned.length <= 8
      ? scanned.length === 1
        ? `Page ${scanned[0]} is`
        : `Pages ${scanned.slice(0, -1).join(', ')} and ${scanned[scanned.length - 1]} are`
      : `${scanned.length} pages are`
  const one = scanned.length === 1
  return {
    scanned,
    refuse: false,
    notice: one
      ? `${list} a scanned image with no text in it, so it is left out of the reading and the narration.`
      : `${list} scanned images with no text in them, so they are left out of the reading and the narration.`,
  }
}
