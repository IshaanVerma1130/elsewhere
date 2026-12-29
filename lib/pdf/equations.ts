import type { Fragment } from './layout'
import type { Box } from './figures'
import { boxOf, linesOf, textOfFragment, type Geometry, type Line, type Region } from './regions'

/**
 * Finding a display equation in a column of a PDF page.
 *
 * A display equation is a line set apart from the prose: indented or
 * centred, usually with an equation number at the margin, made of symbols
 * and little else. A stacked fraction, a sum with limits or a matrix is
 * several lines of type that belong together, so the line that is plainly
 * an equation is found first and the short, symbol-only lines stacked above
 * and below it are taken in with it.
 *
 * What is found is shown as a picture and not read: speaking mathematics
 * from glyph positions needs a model (spec D6). Inline symbols are not
 * touched; they are already raised and lowered words in the prose.
 */

/** An equation number: "(2)", "(2.175)", "(3a)", "[4]". */
const NUMBER = /^[([]\s*[A-Z]?\d{1,3}([.\-–]\d{1,3})*[a-z]?\s*[)\]]$/
/** Characters that only a formula has. */
const SYMBOLS = /[=≤≥≈≠≡∑∫∏√±∞∂∇→←⇒⇔∈∉⊂⊃⊆⊇∪∩×÷∝∼≪≫∥′∀∃∧∨¬∅⟨⟩‖]/
const GREEK = /[α-ωΑ-Ω]/u
/** A word of prose: four lower-case letters in a row, or a capital and three. A chemical formula (NaOH, HCO) has neither. */
const WORD = /\p{Ll}{4,}|\p{Lu}\p{Ll}{3,}/gu
const MATHS_WORDS = new Set(['sinh', 'cosh', 'tanh', 'sech', 'coth', 'arcsin', 'arccos', 'arctan', 'diag', 'span', 'rank', 'sign', 'otherwise', 'where', 'else', 'with', 'when', 'such', 'that'])
const prose = (text: string) => (text.match(WORD) ?? []).filter((w) => !MATHS_WORDS.has(w.toLowerCase()))
/** A line set in from the margin by this many line heights is indented. */
const INDENT = 1.5
/** A number stands apart from the equation by at least this many line heights. */
const NUMBER_GAP = 3
/** The farthest, in line heights, one line of a stacked equation may lie from the next. */
const STACK = 2.3
/**
 * The longest a stack may be, in line heights: a system of equations, a
 * matrix (whose brackets are rows of their own). Past this it is prose that
 * happens to be indented, or a page of formulas that wants cutting.
 */
const MAX_HEIGHT = 45
/** A line taken in with an equation by its place alone is this short, in characters. */
const SHORT = 24
/** A label ahead of a formula is at most this many characters. */
const LABEL = 20
/** A limit set under a sum or a product is at most this many characters. */
const LIMIT = 12

/** The relations that make a line with words in it still an equation: a label before a formula, or a unit after it. */
const RELATION = /[=≈≤≥]/
/** What opens an item of a list, standing alone. */
const ITEM = /^([■□▪●○•◦‣⁃–—-]|\(?\d{1,2}[.)])$/
/** The longest line with words in it that is still an equation, in characters. */
const LABELLED = 60

type Info = {
  line: Line
  body: Fragment[]
  number: Fragment | null
  x0: number
  x1: number
  text: string
  /** Prose: it has words in it. */
  wordy: boolean
  /** It has a word of prose anywhere in it, a label before a formula included. */
  speech: boolean
  /** A fragment of it is set in a maths face, raised, lowered, or is a symbol only a formula has. */
  mathy: boolean
  /** Evidence beyond an equals sign: a maths face, a raised or lowered mark, a Greek letter, or a symbol only a formula has. */
  proper: boolean
  /** It opens with a bullet or a count: an item of a list. */
  item: boolean
  apart: boolean
  /** Nothing on the line but the equation's number, level with the middle of a tall equation. */
  solo: boolean
  /** Set in the type of the prose round it: some of it is at that type's height, not a mark or subscript alone. */
  set: boolean
}

/**
 * The type and margins of the prose a line sits in: the lines of prose within
 * a few lines of it. An abstract is set smaller and indented from the column,
 * so the column's own type and margins are not the reference for its lines.
 */
type Block = { x0: number; x1: number; size: number }
const WINDOW = 3

function blockAt(lines: Line[], infos: (Info | null)[], k: number, geo: Geometry): Block {
  const near: { info: Info; j: number }[] = []
  for (let j = Math.max(0, k - WINDOW); j <= Math.min(lines.length - 1, k + WINDOW); j += 1) {
    const info = infos[j]
    if (j !== k && info?.wordy) near.push({ info, j })
  }
  if (near.length === 0) return { x0: geo.left, x1: geo.right, size: geo.size }
  // The type the prose is set in: that of the prose line nearest the equation, which may be smaller than the column's.
  const nearest = near.reduce((p, q) => (Math.abs(lines[q.j].y - lines[k].y) < Math.abs(lines[p.j].y - lines[k].y) ? q : p))
  const ref = nearest.info.line.h
  // The margins of the prose at that type; a heading or a footnote beside it is not the prose.
  const same = near.map((n) => n.info).filter((i) => Math.abs(i.line.h - ref) <= 0.1 * ref)
  const margins = new Map<number, number>()
  for (const i of same) margins.set(Math.round(i.x0), (margins.get(Math.round(i.x0)) ?? 0) + 1)
  const x0 = [...margins.entries()].sort((p, q) => q[1] - p[1] || p[0] - q[0])[0][0]
  return { x0, x1: Math.max(...same.map((i) => i.x1)), size: Math.min(geo.size, ref) }
}

/**
 * A line set apart from the column's prose: indented, or inset from both
 * margins. Where it starts flush with the margin of the prose it sits in, and
 * is not centred on it, it is that prose ("... sup n = 17/15." ending an
 * abstract's sentence), not a display.
 */
function apartOf(x0: number, x1: number, numbered: boolean, geo: Geometry, block: Block): boolean {
  const set = x0 >= geo.left + INDENT * geo.size || (x0 > geo.left + 0.8 * geo.size && x1 < geo.right - 0.8 * geo.size) || (numbered && x0 > geo.left + 0.8 * geo.size)
  const flush = Math.abs(x0 - block.x0) <= 0.8 * geo.size
  const centred = Math.abs((x0 + x1) / 2 - (block.x0 + block.x1) / 2) <= geo.size
  return set && !(flush && !centred)
}

function infoOf(line: Line, geo: Geometry, block: Block): Info {
  const fragments = line.fragments
  if (fragments.length === 1 && NUMBER.test(textOfFragment(fragments[0])) && (fragments[0].x1 >= geo.right - 2 * geo.size || fragments[0].x0 <= geo.left + 2 * geo.size)) {
    return { line, body: [], number: fragments[0], x0: Infinity, x1: -Infinity, text: '', wordy: false, speech: false, mathy: false, proper: false, item: false, apart: true, solo: true, set: false }
  }
  // A number is a fragment of its own at one margin, well away from the rest.
  const ends = [fragments[0], fragments[fragments.length - 1]]
  const number =
    fragments.length > 1
      ? (ends.find((f, i) => {
          if (!NUMBER.test(textOfFragment(f))) return false
          const rest = fragments.filter((g) => g !== f)
          const gap = i === 0 ? Math.min(...rest.map((g) => g.x0)) - f.x1 : f.x0 - Math.max(...rest.map((g) => g.x1))
          return gap >= NUMBER_GAP * geo.size
        }) ?? null)
      : null
  const body = fragments.filter((f) => f !== number)
  const runs = body.flatMap((f) => f.runs)
  const text = body.map(textOfFragment).join(' ')
  const x0 = Math.min(...body.map((f) => f.x0))
  const x1 = Math.max(...body.map((f) => f.x1))
  // A label ahead of a formula ("Matrix:") is part of it, not prose beside it.
  const first = body[0]
  const labelled =
    body.length > 1 &&
    textOfFragment(first).length <= LABEL &&
    prose(textOfFragment(first)).length > 0 &&
    body[1].x0 - first.x1 >= geo.size &&
    body.slice(1).every((f) => prose(textOfFragment(f)).length === 0)
  const words = prose(labelled ? body.slice(1).map(textOfFragment).join(' ') : text)
  const numeric = text.split(/\s+/).filter((t) => /^[−+–-]?\d[\d.,]*$/.test(t)).length
  return {
    line,
    body,
    number,
    x0,
    x1,
    text,
    wordy: words.length > 0,
    speech: prose(text).length > 0,
    mathy: runs.some((r) => r.math || r.shift) || SYMBOLS.test(text) || GREEK.test(text) || (numeric >= 3 && words.length === 0),
    proper: runs.some((r) => r.math || r.shift) || SYMBOLS.test(text.replace(/[=≈≤≥]/g, '')) || GREEK.test(text),
    item: ITEM.test(textOfFragment(first)),
    apart: apartOf(x0, x1, number !== null, geo, block),
    solo: false,
    set: body.some((f) => f.runs.some((r) => r.h >= block.size * 0.85 && r.str.trim())),
  }
}

/** A line of symbols; or a short one with words in it, an equals sign and real maths beside it ("EMF (in millivolts) = ±61 log"), which a list's "Wake up =" is not. */
const equationish = (i: Info) => !i.item && i.mathy && (!i.wordy || (i.proper && i.text.length <= LABELLED && RELATION.test(i.text)))

/** A fraction's bar is at most this thick, in points. */
const BAR = 1.5
/** A line is the fraction's numerator or denominator when its baseline is within this many line heights of the bar. */
const BAR_REACH = 1.4

/**
 * The lines of display fractions, found by the bars drawn between them and
 * not by how big or how far in the type is set. A bar with a line of symbols
 * over it and one under it, and no words in any line they take in, is a
 * fraction on a display of its own; a fraction among words is part of that
 * prose and left alone.
 */
function fractionsIn(lines: Line[], infos: (Info | null)[], rules: Box[], geo: Geometry): { from: number; to: number }[] {
  const found: { from: number; to: number }[] = []
  for (const bar of rules) {
    const wide = bar.x1 - bar.x0
    if (bar.y1 - bar.y0 > BAR || wide < geo.size || wide > 0.6 * (geo.right - geo.left)) continue
    const mid = (bar.y0 + bar.y1) / 2
    const reach: number[] = []
    lines.forEach((l, k) => {
      if (!l.stand && infos[k] && l.x0 <= bar.x1 + geo.size && l.x1 >= bar.x0 - geo.size && Math.abs(l.y - mid) <= BAR_REACH * l.h) reach.push(k)
    })
    const over = reach.some((k) => lines[k].y <= mid + 0.5)
    const under = reach.some((k) => lines[k].y >= mid + 0.5 * lines[k].h)
    if (!over || !under) continue
    const from = Math.min(...reach)
    const to = Math.max(...reach)
    let plain = true
    for (let k = from; k <= to; k += 1) if (lines[k].stand || !infos[k] || infos[k]!.speech || infos[k]!.item) plain = false
    if (plain) found.push({ from, to })
  }
  found.sort((p, q) => p.from - q.from)
  const merged: { from: number; to: number }[] = []
  for (const f of found) {
    const last = merged[merged.length - 1]
    if (last && f.from <= last.to + 1) last.to = Math.max(last.to, f.to)
    else merged.push({ ...f })
  }
  return merged
}

/**
 * A number set as the first run of a fragment, with the equation following
 * far to its right. The number's run is stretched to the next run's start, so
 * the gap never breaks the line into fragments and the number is not found as
 * one of its own. It is cut out here, and `origin` remembers the whole.
 */
function withoutFusedNumber(f: Fragment, geo: Geometry, origin: Map<Fragment, Fragment>): Fragment[] {
  const [first, next] = f.runs
  if (!next || first.shift || f.x0 > geo.left + 2 * geo.size || !NUMBER.test(first.str.trim())) return [f]
  const x1 = first.x + first.str.trim().length * 0.55 * first.h
  if (next.x - x1 < NUMBER_GAP * geo.size) return [f]
  const number: Fragment = { x0: first.x, x1, y: f.y, h: f.h, runs: [first] }
  const rest: Fragment = { x0: next.x, x1: f.x1, y: f.y, h: f.h, runs: f.runs.slice(1) }
  origin.set(number, f)
  origin.set(rest, f)
  return [number, rest]
}

/** The display equations in a column's fragments, top to bottom. `taken` is what a table already holds. */
export function equationsIn(column: Fragment[], taken: Set<Fragment>, geo: Geometry, rules: Box[] = []): Region[] {
  if (geo.right - geo.left < geo.size * 8) return []
  const origin = new Map<Fragment, Fragment>()
  const lines = linesOf(column.filter((f) => !taken.has(f)).flatMap((f) => withoutFusedNumber(f, geo, origin)))
  const whole: Block = { x0: geo.left, x1: geo.right, size: geo.size }
  const provisional = lines.map((line) => (line.stand ? null : infoOf(line, geo, whole)))
  const infos = lines.map((line, k) => (line.stand ? null : infoOf(line, geo, blockAt(lines, provisional, k, geo))))
  const fractions = fractionsIn(lines, infos, rules, geo)
  // A fixed-width line is a listing, however many symbols it has.
  const listing = (i: Info) => i.body.some((f) => f.runs.some((r) => r.mono))

  const out: Region[] = []
  let at = 0
  // The line after the last equation: one equation's stack does not reach back into another's.
  let floor = 0
  while (at < lines.length) {
    const seed = infos[at]
    // The line the equation is set on is in the column's type: a mark or a subscript alone is not one.
    // A sum or a root inside a line of prose sets its limits on rows of their own; they overlap the line.
    const inline =
      seed !== null &&
      [infos[at - 1], infos[at + 1]].some(
        (n) =>
          n?.wordy &&
          n.x0 <= seed.x0 + 1 &&
          n.x1 >= seed.x1 - 1 &&
          Math.min(n.line.y + n.line.h * 0.25, seed.line.y + seed.line.h * 0.25) - Math.max(n.line.y - n.line.h, seed.line.y - seed.line.h) >= 0.3 * Math.min(n.line.h, seed.line.h),
      )
    const forced = fractions.find((f) => f.from === at)
    if (!seed || (!forced && (inline || !seed.set || !equationish(seed) || !seed.apart || listing(seed)))) {
      at += 1
      continue
    }
    // The stack round it: lines close above and below, short and without words,
    // standing within the equation's width.
    let from = at
    let to = forced ? forced.to : at
    let x0 = Math.min(...infos.slice(from, to + 1).map((i) => i!.x0))
    let x1 = Math.max(...infos.slice(from, to + 1).map((i) => i!.x1))
    // A number at the left margin has its equation to its right: a line that starts under it is the
    // prose round the equation (a sentence with a formula in it, after one), however much maths it holds.
    let numberEnd = -Infinity
    const noteNumber = (i: Info) => {
      if (i.number && i.number.x0 <= geo.left + 2 * geo.size) numberEnd = Math.max(numberEnd, i.number.x1)
    }
    for (const i of infos.slice(from, to + 1)) noteNumber(i!)
    const fits = (i: Info | null, near: Line, far: Line) => {
      if (!i || i.line.stand || listing(i)) return false
      if (Math.abs(far.y - near.y) > STACK * Math.max(far.h, near.h)) return false
      if (i.solo) return true
      if (i.x0 < numberEnd) return false
      // A limit under a sum ("j∈Cues") is a word or two and still part of the equation.
      if (i.wordy && !equationish(i) && !(i.mathy && i.text.length <= LIMIT)) return false
      const inside = i.x0 >= x0 - 2 * geo.size && i.x1 <= x1 + 2 * geo.size
      return i.apart && (i.mathy || (i.text.length <= SHORT && inside))
    }
    for (let k = from - 1; k >= floor && lines[to].y - lines[k].y <= MAX_HEIGHT * geo.size; k -= 1) {
      if (!fits(infos[k], lines[k + 1], lines[k])) break
      from = k
      noteNumber(infos[k]!)
      x0 = Math.min(x0, infos[k]!.x0)
      x1 = Math.max(x1, infos[k]!.x1)
    }
    for (let k = to + 1; k < lines.length && lines[k].y - lines[from].y <= MAX_HEIGHT * geo.size; k += 1) {
      if (!fits(infos[k], lines[k - 1], lines[k])) break
      to = k
      noteNumber(infos[k]!)
      x0 = Math.min(x0, infos[k]!.x0)
      x1 = Math.max(x1, infos[k]!.x1)
    }
    // A number on a line of its own is out of the text, but no part of the picture.
    const stack = infos.slice(from, to + 1) as Info[]
    const members = stack.filter((m) => !m.solo)
    if (members.length > 0) {
      const covers = members.flatMap((m) => m.body)
      const box = boxOf(covers)
      // The lines of prose either side are not in the picture, whatever a tall bracket's box says.
      // Only a line that runs over the equation's width is cut by it: a prose line beside a numerator is not.
      const above = lines[from - 1]
      const below = lines[to + 1]
      const across = (l: Line) => l.x0 < box.x1 && l.x1 > box.x0
      if (above && !above.stand && across(above)) box.y0 = Math.max(box.y0, above.y + above.h * 0.3)
      if (below && !below.stand && across(below)) box.y1 = Math.min(box.y1, below.y - below.h * 0.95)
      const whole = (fs: Fragment[]) => [...new Set(fs.map((f) => origin.get(f) ?? f))]
      out.push({ kind: 'equation', box, covers: whole(covers), drops: whole(stack.flatMap((m) => (m.number ? [m.number] : []))) })
    }
    at = to + 1
    floor = at
  }
  return out
}
