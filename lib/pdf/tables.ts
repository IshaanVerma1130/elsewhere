import type { Fragment, Run } from './layout'
import type { Box } from './figures'
import { boxOf, isStand, linesOf, median, textOfFragment, type Geometry, type GridCell, type Line, type Region } from './regions'

/**
 * Finding a table in a column of a PDF page.
 *
 * A PDF draws a table as words at places, so a table is known by the way its
 * words line up: rows of text that break into cells at wide gaps, whose cells
 * stand in the same columns row after row, and which a page's ruling lines
 * often draw round. Prose set in columns has the same alignment but its
 * lines run the width of a column, so cells have to be short (or the table
 * ruled) before a stretch of rows counts as a table at all.
 *
 * What is found is left as a region the layout shows as a picture, and its
 * words leave the text. Tables are never rebuilt as rows and cells: a garbled
 * table read aloud is the worst result, and a picture cannot garble
 * (docs/superpowers/specs/2026-11-10-pdf-parsing-design.md D5).
 */

/** Two cells are one when the gap between them is under this many times their height. */
const CELL_GAP = 0.6
/** The most baseline distance, in line heights, between two rows of a table; a wrapped cell's second line is nearer than a row. */
const PITCH = 2.8
const WRAP = 1.9
/** The same, between rows with a ruled line between them. */
const RULED_PITCH = 6
/** A line of one cell shorter than this share of the table's first row is not a wrapped line of it. */
const TINY = 0.75
/** Rows of a table, at the least. */
const MIN_ROWS = 3
/** The gap that parts two columns, in line heights. */
const GUTTER = 0.35
/** A cell's median length, in characters: a table's is short, prose in columns is not. A ruled table may have long cells. */
const SHORT = 30
const SHORT_RULED = 120
/** Cells in one column share an edge, a centre or a decimal point to within this many points, in this share of them. */
const EDGE = 2.5
const ALIGNED = 0.6
/** A grid with fewer of its cells filled than this is not rebuilt with confidence. */
const FILL = 0.5
/** What the text walk keeps of a table (lib/epub/html-to-text.ts TABLE_CAPS). */
const MAX_COLUMNS = 60
const MAX_ROWS = 2000
/** A cell longer than this, in characters, is a line of prose. */
const LONG_CELL = 40
/** Unruled rows of words beyond this many, with few numbers among them, are a list in columns and not a table. */
const MAX_WORD_ROWS = 15
/** A rule is a table's if it runs this share of the table's width. */
const SPAN = 0.7
/** Rules this near, in points, are one (a double rule, a border drawn twice). */
const SAME_RULE = 3

type Cell = { x0: number; x1: number; h: number; runs: Run[]; text: string }
type Row = { line: Line; cells: Cell[] }
/** A row's cell, put in the columns it lies over. */
type Placed = { cell: Cell; from: number; to: number }

/** "Table 4.3" or "Table 28-4": the caption of a table. */
const TABLE_LEAD = /^table\b[\s.]*[\dIVXLC]/i

/** An equation's number: "(2)", "(2.175)", "(3a)". */
const EQUATION_NUMBER = /^\(\s*\d{1,3}([.\-–]\d{1,3})*[a-z]?\s*\)$/
/** A matrix's entry: a letter or two with an index (r11, qXY, x'). */
const SYMBOLIC = /^[−+\-–]?\p{L}{1,3}[\d'′]*$/u

/** What opens a list's item: a bullet, a dash, or a count. */
const MARKER = /^([-–—−‐‑‒―•·*▪■●○◦]|\(?\d{1,2}[.)])$/

const NUMERIC = /^[−+–-]?\d[\d.,\s]*%?$/

/** A line mostly in fixed-width type is a listing, whatever lines up in it. A table may set a word or two in code. */
const listing = (line: Line) => {
  const runs = line.fragments.flatMap((f) => f.runs)
  const chars = (rs: typeof runs) => rs.reduce((n, r) => n + r.str.trim().length, 0)
  return chars(runs.filter((r) => r.mono)) >= chars(runs) * 0.6 && chars(runs) > 0
}

function cellsOf(line: Line, vrules: Box[]): Cell[] {
  const cells: Cell[] = []
  for (const f of line.fragments) {
    const last = cells[cells.length - 1]
    // Cells a ruled line parts are two, however near.
    const parted = last ? vrules.some((v) => v.x0 > last.x0 + 2 && v.x1 <= f.x0 + 3 && reaches(v, line.y, line.h)) : false
    if (last && !parted && f.x0 - last.x1 < Math.max(f.h, last.h) * CELL_GAP) {
      last.x1 = Math.max(last.x1, f.x1)
      last.h = Math.max(last.h, f.h)
      last.runs.push(...f.runs)
      last.text = `${last.text} ${textOfFragment(f)}`
    } else cells.push({ x0: f.x0, x1: f.x1, h: f.h, runs: [...f.runs], text: textOfFragment(f) })
  }
  return cells
}

/** Whether a vertical rule runs along a line. */
const reaches = (v: Box, y: number, h: number) => v.y0 <= y && v.y1 >= y - h

const horizontal = (b: Box) => b.y1 - b.y0 <= 6 && b.x1 - b.x0 >= 14
const vertical = (b: Box) => b.x1 - b.x0 <= 6 && b.y1 - b.y0 >= 14

/** Rules at the same height, made one: a double rule or a border drawn twice. */
function distinct(rules: Box[], at: (b: Box) => number): Box[] {
  const out: Box[] = []
  for (const r of [...rules].sort((p, q) => at(p) - at(q))) {
    const last = out[out.length - 1]
    if (last && at(r) - at(last) <= SAME_RULE) {
      last.x0 = Math.min(last.x0, r.x0)
      last.x1 = Math.max(last.x1, r.x1)
      last.y0 = Math.min(last.y0, r.y0)
      last.y1 = Math.max(last.y1, r.y1)
    } else out.push({ ...r })
  }
  return out
}

/** Whether the cells of one column stand on a shared edge or a shared centre. */
function aligned(cells: Cell[]): boolean {
  if (cells.length < 3) return true
  const share = (v: number[]) => Math.max(...v.map((a) => v.filter((b) => Math.abs(a - b) <= EDGE).length)) / v.length
  return Math.max(share(cells.map((c) => c.x0)), share(cells.map((c) => c.x1)), share(cells.map((c) => (c.x0 + c.x1) / 2))) >= ALIGNED
}

/** The columns of a stretch of rows: where the cells of its fullest rows stand, joined unless a gutter or a ruled line parts them. */
function columnsOf(rows: Row[], vrules: Box[], size: number): { x0: number; x1: number }[] {
  const widest = Math.max(...rows.map((r) => r.cells.length))
  // Rows with a cell for every column say where the columns are; a head that spans some of them does not.
  const full = rows.filter((r) => r.cells.length === widest)
  const seeds = (full.length >= 2 ? full : rows.filter((r) => r.cells.length >= Math.max(2, Math.ceil(widest * 0.6)))).flatMap((r) => r.cells)
  const columns: { x0: number; x1: number }[] = []
  for (const c of [...seeds].sort((p, q) => p.x0 - q.x0)) {
    const last = columns[columns.length - 1]
    // A cell's width is an estimate, so a rule counts as between two cells if it lies after the column's start and before the next cell's.
    const ruled = last ? vrules.some((v) => v.x0 > last.x0 + 2 && v.x1 <= c.x0 + 3) : false
    if (last && !ruled && c.x0 - last.x1 < GUTTER * size) last.x1 = Math.max(last.x1, c.x1)
    else columns.push({ x0: c.x0, x1: c.x1 })
  }
  return columns
}

/** The columns a cell lies over, or null when it lies over none of them. */
function placeIn(cell: Cell, columns: { x0: number; x1: number }[], size: number): Placed | null {
  const width = Math.max(1, cell.x1 - cell.x0)
  const over = columns.flatMap((c, i) => (Math.min(cell.x1, c.x1) - Math.max(cell.x0, c.x0) >= Math.min(width * 0.25, 4) ? [i] : []))
  if (over.length > 0) return { cell, from: over[0], to: over[over.length - 1] }
  // Between two columns, or beside them: the nearest, if it is near.
  const mid = (cell.x0 + cell.x1) / 2
  let best = -1
  let reach = size * 2
  columns.forEach((c, i) => {
    const d = mid < c.x0 ? c.x0 - mid : mid > c.x1 ? mid - c.x1 : 0
    if (d < reach) [best, reach] = [i, d]
  })
  return best < 0 ? null : { cell, from: best, to: best }
}

/**
 * A subscript or superscript in a table's head is often set so far off its
 * line that it is a line of its own, with nothing but a mark in it, and would
 * be taken for a row. A short piece of smaller type that stands against the
 * end of a larger one, within a line of it, is put back on that line.
 * `origin` says which fragments of the page each of the new ones is made of.
 */
/**
 * A run that holds two cells' words with only spaces between them (PDF.js
 * joins what a cell's end and the next one's start leave no gap to cut at),
 * cut where a ruled line passes through it, at the space nearest the line.
 */
function cutRun(r: Run, f: Fragment, vrules: Box[]): Run[] {
  if (r.str.length < 3 || r.w <= 0) return [r]
  const v = vrules.find((q) => q.x0 > r.x + 2 && q.x0 < r.x + r.w - 2 && reaches(q, f.y, f.h))
  if (!v) return [r]
  const aim = ((v.x0 - r.x) / r.w) * r.str.length
  let at = -1
  for (let i = 0; i < r.str.length; i += 1) if (r.str[i] === ' ' && (at < 0 || Math.abs(i - aim) < Math.abs(at - aim))) at = i
  if (at <= 0 || at >= r.str.length - 1) return [r]
  const left = r.str.slice(0, at)
  const right = r.str.slice(at + 1)
  const cut = r.x + (r.w * at) / r.str.length
  const first: Run = { ...r, str: left, w: cut - r.x }
  const rest: Run = { ...r, str: right, x: r.x + (r.w * (at + 1)) / r.str.length, w: r.w - (r.w * (at + 1)) / r.str.length }
  return [first, ...cutRun(rest, f, vrules)]
}

const rank = (f: Fragment, g: Fragment) => (Math.abs(f.x0 - g.x1) <= 2.5 ? 0 : 2) + (g.y < f.y ? 0 : 1)

function attached(column: Fragment[], vrules: Box[]): { fragments: Fragment[]; origin: Map<Fragment, Fragment[]> } {
  const origin = new Map<Fragment, Fragment[]>()
  const work: Fragment[] = []
  const was = new Map<Fragment, Fragment[]>()
  for (const f of column) {
    // Two cells with no gap between them, parted only by a ruled line, are one fragment: cut it at the rule.
    const pieces: Run[][] = [[]]
    const runs = f.runs.flatMap((r) => cutRun(r, f, vrules))
    runs.forEach((r, i) => {
      const prev = runs[i - 1]
      if (prev && vrules.some((v) => v.x0 > prev.x + 2 && v.x1 <= r.x + 3 && reaches(v, f.y, f.h))) pieces.push([])
      pieces[pieces.length - 1].push(r)
    })
    for (const runs of pieces) {
      const piece: Fragment = pieces.length === 1 ? { ...f, runs: [...f.runs] } : { x0: runs[0].x, x1: Math.max(...runs.map((r) => r.x + r.w)), y: f.y, h: Math.max(...runs.map((r) => r.h)), runs }
      work.push(piece)
      was.set(piece, [f])
    }
  }
  const gone = new Set<Fragment>()
  const small = [...work].sort((p, q) => p.x0 - q.x0)
  for (const f of small) {
    if (f.runs.reduce((n, r) => n + r.str.trim().length, 0) > 4) continue
    // It starts within the larger piece, or just after its end, and within a line of its baseline.
    const host = work
      .filter((g) => g !== f && !gone.has(g) && g.h >= f.h * 1.25 && Math.abs(f.y - g.y) <= g.h * 1.7 && Math.abs(f.y - g.y) > 0.5 && f.x0 >= g.x0 - 2.5 && f.x0 <= g.x1 + 2.5)
      // One that ends where it starts first, then one above it (a subscript hangs from its word), then the nearest.
      .sort((p, q) => rank(f, p) - rank(f, q) || Math.abs(f.y - p.y) - Math.abs(f.y - q.y))[0]
    if (!host) continue
    const lower = f.y > host.y
    host.runs.push(...f.runs.map((r) => ({ ...r, y: host.y, shift: lower ? ('sub' as const) : ('sup' as const) })))
    host.x1 = Math.max(host.x1, f.x1)
    was.get(host)?.push(...(was.get(f) ?? []))
    gone.add(f)
  }
  const fragments = work.filter((w) => !gone.has(w))
  for (const w of fragments) origin.set(w, was.get(w) ?? [])
  return { fragments, origin }
}

/**
 * A cell whose runs stand in two columns is two cells. A run is in the
 * column its middle falls in; the gap between two columns belongs to neither.
 */
function splitAtColumns(cells: Cell[], columns: { x0: number; x1: number }[]): Cell[] {
  const out: Cell[] = []
  for (const cell of cells) {
    const index = (r: Run) => {
      const mid = r.x + r.w / 2
      return columns.findIndex((c) => mid >= c.x0 - 1 && mid <= c.x1 + 1)
    }
    const groups: Run[][] = []
    let last = -2
    for (const r of cell.runs) {
      const i = index(r)
      // A run between columns, or in none, stays with the one before it.
      if (groups.length === 0 || (i >= 0 && last >= 0 && i !== last)) groups.push([r])
      else groups[groups.length - 1].push(r)
      if (i >= 0) last = i
    }
    if (groups.length === 1) {
      out.push(cell)
      continue
    }
    for (const runs of groups) {
      out.push({
        x0: Math.min(...runs.map((r) => r.x)),
        x1: Math.max(...runs.map((r) => r.x + r.w)),
        h: Math.max(...runs.map((r) => r.h)),
        runs,
        text: runs.map((r) => r.str).join(' ').replace(/\s+/g, ' ').trim(),
      })
    }
  }
  return out
}

function analyse(all: Row[], rules: Box[], geo: Geometry, origin: Map<Fragment, Fragment[]>, titled: boolean, strict: boolean): Region[] {
  // A table begins with a row of cells.
  let first = 0
  while (first < all.length && all[first].cells.length < 2) first += 1
  const rows = all.slice(first)
  if (rows.filter((r) => r.cells.length >= 2).length < MIN_ROWS) return []

  const size = geo.size
  const x0 = Math.min(...rows.flatMap((r) => r.cells.map((c) => c.x0)))
  const x1 = Math.max(...rows.flatMap((r) => r.cells.map((c) => c.x1)))
  const top = rows[0].line.y - rows[0].line.h
  const bottom = rows[rows.length - 1].line.y + rows[rows.length - 1].line.h * 0.25
  const near = rules.filter((r) => r.y1 >= top - size * 1.5 && r.y0 <= bottom + size * 1.5 && r.x1 >= x0 - size && r.x0 <= x1 + size)
  const vrules = distinct(near.filter(vertical), (b) => b.x0)
  const columns = columnsOf(rows, vrules, size)
  if (columns.length < 2) return []

  // Cells joined where nothing but a word space parted them (a head over tinted ground, whose rules are white) are cut at the columns.
  for (const r of rows) r.cells = splitAtColumns(r.cells, columns)
  const placed = rows.map((r) => r.cells.map((c) => placeIn(c, columns, size)))
  // A row with a cell beside every column is not the table's (a running head, a note): it parts what lies either side.
  const stray = placed.findIndex((row) => row.some((p) => p === null))
  if (stray >= 0) return [...analyse(rows.slice(0, stray), rules, geo, origin, titled, strict), ...analyse(rows.slice(stray + 1), rules, geo, origin, titled, strict)]
  const at = placed as Placed[][]

  // A line that runs across the columns and is not the table's first row ends it:
  // a note under the table, or the prose that follows. What lies on either side
  // is read again on its own.
  const across = at.findIndex((row, i) => i > 0 && row.length === 1 && row[0].to > row[0].from)
  if (across > 0) {
    return [...analyse(rows.slice(0, across), rules, geo, origin, titled, strict), ...analyse(rows.slice(across + 1), rules, geo, origin, titled, strict)]
  }

  const bw = columns[columns.length - 1].x1 - columns[0].x0
  // A cell-by-cell grid draws each rule in pieces, one under every cell: made one first, then judged by how much of the table it crosses.
  const hrules = distinct(near.filter(horizontal), (b) => (b.y0 + b.y1) / 2).filter(
    (r) => Math.min(r.x1, columns[columns.length - 1].x1) - Math.max(r.x0, columns[0].x0) >= bw * SPAN,
  )
  // Ruled means rules round it: one above its first row and one below its last, or lines down its sides.
  // A rule under a running head, near the top of prose, is no table's.
  const mid = (b: Box) => (b.y0 + b.y1) / 2
  const ruled =
    (hrules.some((r) => mid(r) <= top + 2 && mid(r) >= top - size * 2.5) && hrules.some((r) => mid(r) >= bottom - 2 && mid(r) <= bottom + size * 2.5)) || vrules.length >= 2

  // Rows of the table: a line with cells opens one, and a line with a single
  // cell is the wrapped second line of the one above it. Where the page rules
  // a line between every row, the rules say where rows are instead, which is
  // what lets a cell run to several lines in some columns and not in others.
  const byLines: number[][] = []
  rows.forEach((r, i) => {
    if (r.cells.length >= 2 || byLines.length === 0) byLines.push([i])
    else byLines[byLines.length - 1].push(i)
  })
  const byRules: number[][] = []
  // Three rules or more with three rows between: a head and a foot alone (a book's style) say nothing of rows.
  if (hrules.length >= 3) {
    const cuts = hrules.map(mid)
    const slot = (r: Row) => cuts.filter((c) => c < r.line.y - r.line.h / 2).length
    const bySlot = new Map<number, number[]>()
    rows.forEach((r, i) => bySlot.set(slot(r), [...(bySlot.get(slot(r)) ?? []), i]))
    for (const [k, members] of [...bySlot.entries()].sort((p, q) => p[0] - q[0])) {
      // Below the last rule is a note; above the first is a caption, unless it holds cells.
      if (k === cuts.length || (k === 0 && !members.some((i) => rows[i].cells.length >= 2))) continue
      byRules.push(members)
    }
  }
  const groups = byRules.length >= MIN_ROWS ? byRules : byLines
  if (groups.length < MIN_ROWS) return []

  // The cells of each row, a column at a time.
  const grid: GridCell[][] = groups.map((members) => {
    const row: GridCell[] = columns.map(() => ({ runs: [] as Run[] }))
    const spans: { from: number; to: number }[] = []
    for (const i of members) {
      for (const p of at[i]) {
        row[p.from].runs.push(...p.cell.runs)
        if (p.to > p.from) spans.push({ from: p.from, to: p.to })
      }
    }
    for (const s of spans) row[s.from].colspan = s.to - s.from + 1
    // A cell that spans takes the slots under it.
    const slots: GridCell[] = []
    for (let c = 0; c < row.length; c += 1) {
      slots.push(row[c])
      c += (row[c].colspan ?? 1) - 1
    }
    return slots
  })
  const filled = grid.flat().filter((c) => c.runs.length > 0)
  if (filled.length === 0) return []

  // Is it a table at all? Its columns stand on common edges, and its cells are short.
  // Two cells of one row in one column: the columns were joined, and the grid would be wrong.
  let ragged = false
  for (let c = 0; c < columns.length; c += 1) {
    const cells = rows.flatMap((r, i) => at[i].filter((p) => p.from === c && p.to === c && r.cells.length >= 2).map((p) => p.cell))
    // A captioned table whose columns do not line up (fractions, centred cells) is still one: shown as a picture.
    // A ruled one needs no such proof: the rules are it.
    if (!ruled && !aligned(cells)) {
      if (!titled) return []
      ragged = true
    }
  }
  // Unruled cells of formulas are the columns of a display equation, set to line up: the equation's.
  const formulas = filled.filter((c) => c.runs.some((r) => r.math) || /[=≤≥≈≠≡∑∫∏√±∞∂∇∈∪∩:]/.test(c.runs.map((r) => r.str).join(''))).length
  // An equation's number ("(2.11)") in a column of its own: the rows are the lines of a display equation, set to line up.
  if (filled.some((c) => EQUATION_NUMBER.test(c.runs.map((r) => r.str).join('').trim()))) return []
  // A column of bullets, dashes or numbers is a list; what is beside them is its items.
  const marks = grid[0].map((_, c) => grid.map((row) => row[c]?.runs.map((r) => r.str).join('').trim() ?? ''))
  if (marks.some((col) => col.filter(Boolean).length >= 2 && col.filter(Boolean).every((t) => MARKER.test(t)))) return []
  // Many rows of words, with no rules and no figures in them, are two columns of a list or an index: set as one table they would be read across.
  const numeric = filled.filter((c) => NUMERIC.test(c.runs.map((r) => r.str).join(' ').trim())).length
  if (!ruled && !titled && groups.length > MAX_WORD_ROWS && numeric < filled.length * 0.3) return []
  // Under a "Table 4" caption they are a table of formulas, which is shown as a picture and not read.
  const formulaic = !ruled && formulas >= filled.length * 0.4
  if (formulaic && !titled) return []
  const lengths = filled.map((c) => c.runs.reduce((n, r) => n + r.str.trim().length, 0))
  // A ruled table under a "Table" caption is one however its cells came out: what cannot be rebuilt is shown as a picture.
  const sure = titled && ruled
  // Read across a whole page, a table's rows take in whatever stands beside it: a table has few long cells, a pair of columns of prose has nothing else.
  if (strict && lengths.filter((n) => n > LONG_CELL).length > 2) return []
  if (median(lengths, 0) > (ruled ? SHORT_RULED : SHORT) || (!ruled && Math.max(...lengths) > 100)) {
    if (!sure) return []
    ragged = true
  }

  // The region it covers on the page: its rows, and the rules round them.
  const kept = new Set(groups.flat())
  const shown: Fragment[] = [...kept].flatMap((i) => rows[i].line.fragments)
  const covers = shown.flatMap((f) => origin.get(f) ?? [f])
  const box = { ...boxOf(covers) }
  for (const r of hrules) {
    if (r.y1 >= box.y0 - size * 1.5 && r.y0 <= box.y1 + size * 1.5) {
      box.y0 = Math.min(box.y0, r.y0)
      box.y1 = Math.max(box.y1, r.y1)
      box.x0 = Math.min(box.x0, r.x0)
      box.x1 = Math.max(box.x1, r.x1)
    }
  }
  for (const r of vrules) {
    if (r.y1 >= box.y0 && r.y0 <= box.y1 && r.x0 >= box.x0 - size * 1.5 && r.x1 <= box.x1 + size * 1.5) {
      box.x0 = Math.min(box.x0, r.x0)
      box.x1 = Math.max(box.x1, r.x1)
    }
  }

  // A grid of bare numbers and symbols, with no words for a row or a column, is a matrix.
  const words = filled.map((c) => c.runs.map((r) => r.str).join(' ').replace(/\s+/g, ' ').trim())
  const plain = words.filter((w) => NUMERIC.test(w) || SYMBOLIC.test(w)).length
  const matrix = words.length >= 4 && plain >= words.length * 0.85 && !words.some((w) => /\p{Ll}{4,}/u.test(w))
  return [
    {
      kind: matrix ? 'equation' : 'table',
      box,
      covers,
      drops: [],
    },
  ]
}

/** The tables in a column's fragments, top to bottom. `rules` are the page's ruling lines. */
export function tablesIn(column: Fragment[], rules: Box[], geo: Geometry, strict = false): Region[] {
  const { fragments, origin } = attached(
    column.filter((f) => !isStand(f)),
    rules.filter(vertical),
  )
  const stands = column.filter(isStand)
  const vrules = rules.filter(vertical)
  const rows: Row[] = linesOf([...fragments, ...stands]).map((line) => ({ line, cells: line.stand || listing(line) ? [] : cellsOf(line, vrules) }))
  const out: Region[] = []
  let i = 0
  while (i < rows.length) {
    if (rows[i].line.stand || rows[i].cells.length < 2) {
      i += 1
      continue
    }
    let end = i
    for (let j = i + 1; j < rows.length; j += 1) {
      const gap = rows[j].line.y - rows[end].line.y
      const h = Math.max(rows[j].line.h, rows[end].line.h)
      // A ruled line between two rows says they are rows of one table, however far apart a padded cell sets them.
      const ruledBetween = rules.some((r) => horizontal(r) && r.x1 - r.x0 >= 3 * geo.size && (r.y0 + r.y1) / 2 > rows[end].line.y && (r.y0 + r.y1) / 2 < rows[j].line.y - rows[j].line.h)
      if (rows[j].line.stand || gap > (ruledBetween ? RULED_PITCH : PITCH) * h) break
      if (rows[j].cells.length >= 2) end = j
      // A wrapped line is as tall as the cell it wraps. A smaller mark on a line of its own is a note's marker.
      else if (gap <= WRAP * h && rows[j].line.h >= rows[i].line.h * TINY) end = j
      else break
    }
    // A caption that says "Table" a line or two above is the best sign there is.
    const titled = rows.slice(Math.max(0, i - 3), i + 1).some((r) => !r.line.stand && r.line.y >= rows[i].line.y - 4 * geo.size && TABLE_LEAD.test(r.cells.length > 0 ? r.cells.map((c) => c.text).join(' ') : r.line.fragments.map(textOfFragment).join(' ')))
    out.push(...analyse(rows.slice(i, end + 1), rules, geo, origin, titled, strict))
    i = end + 1
  }
  return out
}
