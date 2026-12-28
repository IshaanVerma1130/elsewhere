import type { Fragment } from './layout'

/**
 * The order a reader takes a page's columns in.
 *
 * A page is searched for a gutter: a strip, top to bottom, that almost no
 * line crosses and that has prose on both sides. The few lines that do cross
 * it (a title, a wide caption) span the columns, so they cut the page into
 * bands: above such a line the left column is read and then the right, then
 * the line itself, then the columns below it. Each column is searched again,
 * which is how three columns, or two inside one, come out.
 *
 * What stops a table from being read as columns: its columns are narrow and
 * its cells are a word or two, and a gutter needs a real width on each side,
 * most of it in lines long enough to be prose.
 */

const median = (nums: number[], fallback: number): number => {
  if (nums.length === 0) return fallback
  const sorted = [...nums].sort((a, b) => a - b)
  return sorted[Math.floor((sorted.length - 1) / 2)]
}

const top = (f: Fragment) => f.y - f.h
const bottom = (f: Fragment) => f.y + f.h * 0.25
const chars = (f: Fragment) => f.runs.reduce((n, r) => n + r.str.trim().length, 0)

/** Fewer lines than this on a side, and it is not a column. */
const MIN_LINES = 3
/** A column is at least this share of the page's width. */
const MIN_WIDTH = 0.15
/** A line of prose is at least this many characters: a table's cell is not. */
const MIN_CHARS = 18
/** A column has at least this share of its characters in lines of prose. */
const PROSE = 0.7
/** More of the page's lines than this crossing the strip, and it is not a gutter. */
const MAX_CROSSING = 0.5
/** A line spanning two columns covers at least this share of each. */
const SPAN = 0.25

/** The middle of the best gutter among these fragments, or null when they are one column. */
function findGutter(fragments: Fragment[], pageWidth: number): number | null {
  if (fragments.length < MIN_LINES * 2) return null
  const usual = median(fragments.map((f) => f.h), 12)
  const minGap = Math.max(5, usual * 0.5)

  // Judged by the line, not the fragment. A loosely justified line is cut at
  // every wide space, so at any place on the page most of its pieces lie to
  // one side or the other; counted as pieces, a page of plain prose looks
  // like columns that a few lines cross.
  const lines = new Map<number, Fragment[]>()
  for (const f of fragments) lines.set(Math.round(f.y / 3), [...(lines.get(Math.round(f.y / 3)) ?? []), f])

  let best: { mid: number; score: number } | null = null
  const tried = new Set<number>()
  for (const edge of fragments) {
    // A gutter starts where some line ends.
    const probe = Math.round(edge.x1) + minGap / 2
    if (tried.has(probe)) continue
    tried.add(probe)

    const left: Fragment[] = []
    const right: Fragment[] = []
    const crossing: Fragment[][] = []
    let leftLines = 0
    let rightLines = 0
    for (const line of lines.values()) {
      if (line.some((f) => f.x0 < probe && f.x1 > probe)) {
        crossing.push(line)
        continue
      }
      const l = line.filter((f) => f.x1 <= probe)
      const r = line.filter((f) => f.x0 >= probe)
      left.push(...l)
      right.push(...r)
      if (l.length > 0) leftLines += 1
      if (r.length > 0) rightLines += 1
    }
    if (leftLines < MIN_LINES || rightLines < MIN_LINES || crossing.length > lines.size * MAX_CROSSING) continue

    const from = Math.max(...left.map((f) => f.x1))
    const to = Math.min(...right.map((f) => f.x0))
    if (to - from < minGap) continue
    const wide = (side: Fragment[]) => Math.max(...side.map((f) => f.x1)) - Math.min(...side.map((f) => f.x0)) >= pageWidth * MIN_WIDTH
    const prose = (side: Fragment[]) => {
      // A column that holds a table or formulas still is mostly prose.
      const perLine = new Map<number, number>()
      for (const f of side) perLine.set(Math.round(f.y / 3), (perLine.get(Math.round(f.y / 3)) ?? 0) + chars(f))
      const all = [...perLine.values()]
      const total = all.reduce((n, c) => n + c, 0)
      return total > 0 && all.filter((c) => c >= MIN_CHARS).reduce((n, c) => n + c, 0) >= total * PROSE
    }
    if (!wide(left) || !wide(right) || !prose(left) || !prose(right)) continue
    // Side by side, not one above the other.
    const overlap =
      Math.min(Math.max(...left.map(bottom)), Math.max(...right.map(bottom))) - Math.max(Math.min(...left.map(top)), Math.min(...right.map(top)))
    if (overlap < usual * 2) continue

    // A line that spans two columns reaches well into both, or is centred
    // over the gutter. One that only pokes across is the full line of a
    // column whose short lines made this strip look empty: not a gutter.
    const leftEdge = Math.min(...left.map((f) => f.x0))
    const rightEdge = Math.max(...right.map((f) => f.x1))
    const spans = (line: Fragment[]) => {
      const x0 = Math.min(...line.map((f) => f.x0))
      const x1 = Math.max(...line.map((f) => f.x1))
      return (
        (from - Math.max(x0, leftEdge) >= (from - leftEdge) * SPAN && Math.min(x1, rightEdge) - to >= (rightEdge - to) * SPAN) ||
        Math.abs((x0 + x1) / 2 - (from + to) / 2) <= usual * 1.5
      )
    }
    if (crossing.filter((line) => !spans(line)).length > Math.max(2, lines.size * 0.05)) continue

    const score = ((to - from) * Math.min(leftLines, rightLines)) / (1 + crossing.length)
    if (!best || score > best.score) best = { mid: (from + to) / 2, score }
  }
  return best?.mid ?? null
}

/** The fragments as columns, each a list in no particular order, in reading order. */
export function readingOrder(fragments: Fragment[], pageWidth: number): Fragment[][] {
  if (fragments.length === 0) return []
  const mid = findGutter(fragments, pageWidth)
  if (mid === null) return [fragments]

  const usual = median(fragments.map((f) => f.h), 12)
  const crosses = (f: Fragment) => f.x0 < mid && f.x1 > mid

  // The lines that span the gutter, as bands of the page.
  const spans: { from: number; to: number; fragments: Fragment[] }[] = []
  for (const f of fragments.filter(crosses).sort((p, q) => top(p) - top(q))) {
    const last = spans[spans.length - 1]
    if (last && top(f) - last.to <= usual * 0.5) {
      last.to = Math.max(last.to, bottom(f))
      last.fragments.push(f)
    } else spans.push({ from: top(f), to: bottom(f), fragments: [f] })
  }

  // Everything else is between two spans, or on the same lines as one.
  const between: Fragment[][] = spans.map(() => []).concat([[]])
  for (const f of fragments) {
    if (crosses(f)) continue
    const centre = f.y - f.h / 2
    const inside = spans.find((s) => centre >= s.from && centre <= s.to)
    if (inside) inside.fragments.push(f)
    else between[spans.filter((s) => s.to < centre).length].push(f)
  }

  const out: Fragment[][] = []
  const columns = (band: Fragment[]) => {
    // A tall empty strip across both columns separates two things (the
    // authors from the text under them), each read left then right.
    const parts: Fragment[][] = []
    let reach = -Infinity
    for (const f of [...band].sort((p, q) => top(p) - top(q))) {
      if (parts.length === 0 || top(f) - reach > usual * 3.6) parts.push([])
      parts[parts.length - 1].push(f)
      reach = Math.max(reach, bottom(f))
    }
    for (const part of parts) {
      const left = part.filter((f) => (f.x0 + f.x1) / 2 < mid)
      const right = part.filter((f) => (f.x0 + f.x1) / 2 >= mid)
      if (left.length === 0 || right.length === 0) out.push(part)
      else out.push(...readingOrder(left, pageWidth), ...readingOrder(right, pageWidth))
    }
  }
  for (const [i, band] of between.entries()) {
    if (band.length > 0) columns(band)
    if (spans[i]) out.push(spans[i].fragments)
  }
  return out
}
