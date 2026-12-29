import { FIGURE_LEAD, type Run } from './layout'
import type { Box, Shape } from './figures'

/**
 * Charts and diagrams drawn as paths rather than placed as images.
 *
 * Most of a textbook's figures are these, and their axis labels and scales
 * are text on the page, so unless the drawing is found they are read aloud
 * as prose. The drawn paths are clustered into regions, a region is kept
 * only when it looks like a figure and not like the other things a page
 * draws (a ruled table, a tinted box, a header rule, an underline), the
 * short labels around it are taken in, and the region is joined with the
 * page's image boxes. What comes out is what `PageModel.images` holds.
 */

/** Paths this close, in points, are parts of one drawing. */
const GAP = 6
/** A region smaller than this either way is an ornament. */
const MIN_W = 40
const MIN_H = 28
/** A region with more of the page than this is the page drawn, not a figure. */
const MAX_PAGE_SHARE = 0.6
/** A rule longer than this share of the page's width is the page's, not a figure's. */
const MAX_RULE_SHARE = 0.7
/** A page with more paths than this is a map or text as outlines; reading it costs more than it gives. */
const MAX_SHAPES = 6000
/** Bars: this many filled blocks of different heights make a chart without a curve in it. */
const BARS = 3
/** How far, in points, a caption lies from the drawing it belongs to. */
const CAPTION_REACH = 70
/** How far left of a drawing, in points, its caption may begin: a caption starts at the column's edge, and the drawing's own axis title sits inside it. */
const CAPTION_SIDE = 40
/** How far, in points, a label lies from the drawing and is still its own. */
const LABEL_REACH = 14
/** A row set larger than the body text by this factor is a heading, not a label. */
const HEADING = 1.3
/** A row of text longer than this is a sentence, not a label. */
const LABEL_CHARS = 45
/** A row of this many words (not marks and numbers), inside a drawing, is a paragraph: a box of prose or a table. */
const PROSE_WORDS = 8
/** Drawings this close, in points, with no prose between them, are panels of one figure. */
const PANELS = 20

const TABLE_LEAD = /^table\b[\s.]*[\dIVX]/i

const area = (b: Box) => Math.max(0, b.x1 - b.x0) * Math.max(0, b.y1 - b.y0)
const union = (a: Box, b: Box): Box => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) })
const apart = (a: Box, b: Box) => Math.max(a.x0 - b.x1, b.x0 - a.x1, a.y0 - b.y1, b.y0 - a.y1)
const centre = (r: Run) => ({ x: r.x + r.w / 2, y: r.y - r.h / 2 })
const inBox = (r: Run, b: Box, pad = 0) => {
  const c = centre(r)
  return c.x >= b.x0 - pad && c.x <= b.x1 + pad && c.y >= b.y0 - pad && c.y <= b.y1 + pad
}

type Row = { runs: Run[]; text: string; x0: number; x1: number; y: number; h: number }

/** Runs of one baseline that follow each other without a gap wider than this many times their height. */
const ROW_GAP = 1.6

/** Runs on one baseline, left to right, split where a gap is wide enough to be a gutter or a scale's spacing. */
function rowsOf(runs: Run[]): Row[] {
  const rows: Row[] = []
  for (const run of [...runs].sort((a, b) => a.y - b.y || a.x - b.x)) {
    if (!run.str.trim()) continue
    const row = rows.find((r) => Math.abs(r.y - run.y) <= Math.max(2, run.h * 0.3) && run.x - r.x1 <= Math.max(run.h, r.h) * ROW_GAP && run.x >= r.x0)
    // Bold made by drawing the words twice, a hair apart, is one set of words.
    if (row?.runs.some((q) => q.str === run.str && Math.abs(q.x - run.x) < 2)) continue
    if (row) {
      row.runs.push(run)
      row.x1 = Math.max(row.x1, run.x + run.w)
      row.h = Math.max(row.h, run.h)
    } else rows.push({ runs: [run], text: '', x0: run.x, x1: run.x + run.w, y: run.y, h: run.h })
  }
  for (const row of rows) row.text = row.runs.map((r) => r.str).join(' ').replace(/\s+/g, ' ').trim()
  return rows
}

/** The height of the type most of the page is set in: the one under the middle character. */
function bodySize(runs: Run[]): number {
  const sorted = [...runs].filter((r) => r.str.trim()).sort((a, b) => a.h - b.h)
  const total = sorted.reduce((n, r) => n + r.str.length, 0)
  let seen = 0
  for (const r of sorted) {
    seen += r.str.length
    if (seen >= total / 2) return r.h
  }
  return 10
}

/** Shapes joined into regions: any two within GAP of each other are one. */
function regionsOf(shapes: Shape[]): { box: Box; shapes: Shape[] }[] {
  const order = [...shapes].sort((a, b) => a.box.x0 - b.box.x0)
  const parent = order.map((_, i) => i)
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])))
  for (let i = 0; i < order.length; i += 1) {
    const a = order[i].box
    for (let k = i + 1; k < order.length && order[k].box.x0 <= a.x1 + GAP; k += 1) {
      const b = order[k].box
      if (b.y0 <= a.y1 + GAP && a.y0 <= b.y1 + GAP) parent[find(k)] = find(i)
    }
  }
  const groups = new Map<number, Shape[]>()
  order.forEach((s, i) => groups.set(find(i), [...(groups.get(find(i)) ?? []), s]))
  return [...groups.values()].map((members) => ({ box: members.map((m) => m.box).reduce(union), shapes: members }))
}

/**
 * The boxes of a page's figures: its images, and the charts and diagrams
 * drawn as paths, with their labels inside. `images` are the boxes
 * lib/pdf/figures.ts found, `shapes` its drawn paths.
 */
export function figureBoxes(page: { width: number; height: number }, runs: Run[], images: Box[], shapes: Shape[]): Box[] {
  const pageArea = page.width * page.height
  const candidates =
    shapes.length > MAX_SHAPES
      ? []
      : shapes.filter(
          (s) =>
            area(s.box) <= pageArea * MAX_PAGE_SHARE && !(s.thin && Math.max(s.box.x1 - s.box.x0, s.box.y1 - s.box.y0) > page.width * MAX_RULE_SHARE),
        )
  const rows = rowsOf(runs)
  const captions = rows.filter((r) => FIGURE_LEAD.test(r.text))
  const tables = rows.filter((r) => TABLE_LEAD.test(r.text))
  // A caption under (or a table's over) the drawing, near it and not beside it.
  const under = (b: Box, rs: Row[]) => rs.find((r) => r.y - r.h >= b.y1 - 5 && r.y - r.h <= b.y1 + CAPTION_REACH && r.x0 >= b.x0 - CAPTION_SIDE && r.x0 <= b.x1)
  const below = (b: Box, rs: Row[]) => under(b, rs) !== undefined
  const above = (b: Box, rs: Row[]) => rs.some((r) => r.y <= b.y0 + 5 && r.y >= b.y0 - CAPTION_REACH && r.x0 >= b.x0 - CAPTION_SIDE && r.x0 <= b.x1)

  const kept: Box[] = []
  const minor: Box[] = []
  for (const { box, shapes: members } of regionsOf(candidates)) {
    if (area(box) > pageArea * MAX_PAGE_SHARE) continue
    // Too small to be a figure, but a colour bar or a key beside one is part of it.
    if (box.x1 - box.x0 < MIN_W || box.y1 - box.y0 < MIN_H) {
      if (members.some((m) => !m.thin)) minor.push(box)
      continue
    }
    const curvy = members.some((m) => m.curvy)
    const bars = members.filter((m) => m.filled && !m.thin && !m.curvy)
    // Bars differ in height; the cells of a table do not.
    const barred = bars.length >= BARS && new Set(bars.map((m) => Math.round((m.box.y1 - m.box.y0) / 2))).size >= BARS
    const anchored = below(box, captions) || above(box, captions)
    // A chart has a curve in it, or bars; a box, a table's grid and an underline do not.
    // A caption that says "Figure" is enough for a drawing with anything in it that is not a rule.
    const chartlike = curvy || barred || (anchored && members.some((m) => !m.thin))
    if (!chartlike) continue
    if (!curvy && !anchored && (below(box, tables) || above(box, tables))) continue
    const prose = rowsOf(runs.filter((r) => inBox(r, box))).filter((r) => r.text.split(' ').filter((w) => /\p{L}{2,}/u.test(w)).length >= PROSE_WORDS)
    if (prose.length >= 2) continue
    kept.push(box)
  }

  // Short labels around a drawing (scales, a title for an axis) are the drawing's.
  // A caption, or any line of prose, is not, and a label that would take one in
  // with it (the second line of a caption is short) is left out too.
  const captionRows = new Set([...captions, ...tables])
  const body = bodySize(runs)
  const blockers = rows.filter((r) => captionRows.has(r) || r.text.length > LABEL_CHARS || r.h > body * HEADING)
  const labelled = [...kept.map((start) => ({ start, stands: true })), ...minor.map((start) => ({ start, stands: false }))].map(({ start, stands }) => {
    let box = start
    for (let round = 0; round < 3; round += 1) {
      const before = area(box)
      for (const r of rows) {
        if (blockers.includes(r) || r.x0 < box.x0 - LABEL_REACH || r.x1 > box.x1 + LABEL_REACH) continue
        if (r.y < box.y0 - LABEL_REACH || r.y - r.h > box.y1 + LABEL_REACH) continue
        const grown = union(box, { x0: r.x0, y0: r.y - r.h, x1: r.x1, y1: r.y + r.h * 0.25 })
        if (blockers.some((q) => inBox(q.runs[0], grown) && !inBox(q.runs[0], box))) continue
        box = grown
      }
      if (area(box) === before) break
    }
    return { box, stands }
  })

  // Panels of one figure, and images that are a drawing's parts, are one box.
  // Neither joins across a caption, which ends a figure, or across prose.
  const all = [...labelled.map(({ box, stands }) => ({ box, drawn: true, stands })), ...images.map((box) => ({ box, drawn: false, stands: true }))]
  const between = (a: Box, b: Box) => {
    const span = union(a, b)
    return rows.some(
      (r) => (captionRows.has(r) || r.text.length > LABEL_CHARS) && inBox(r.runs[0], span) && !inBox(r.runs[0], a) && !inBox(r.runs[0], b),
    )
  }
  // The nearest pair first: a picture belongs with what it touches before what it is merely near.
  for (let joined = true; joined; ) {
    joined = false
    let best: { i: number; k: number; d: number } | null = null
    for (let i = 0; i < all.length; i += 1) {
      for (let k = i + 1; k < all.length; k += 1) {
        const d = apart(all[i].box, all[k].box)
        if (d > PANELS || (best && d >= best.d)) continue
        // Two drawings each with a caption of its own are two figures, however close.
        const own = under(all[i].box, captions)
        const other = under(all[k].box, captions)
        if (own !== undefined && other !== undefined && own !== other) continue
        if (d > GAP && (!(all[i].drawn || all[k].drawn) || between(all[i].box, all[k].box))) continue
        best = { i, k, d }
      }
    }
    if (best) {
      all[best.i] = { box: union(all[best.i].box, all[best.k].box), drawn: all[best.i].drawn || all[best.k].drawn, stands: all[best.i].stands || all[best.k].stands }
      all.splice(best.k, 1)
      joined = true
    }
  }
  // A colour bar with no figure beside it is not one.
  return all.filter((f) => f.stands).map((f) => f.box).sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0)
}
