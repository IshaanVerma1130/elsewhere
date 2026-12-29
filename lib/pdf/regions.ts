import type { Fragment, Run } from './layout'
import type { Box } from './figures'

/**
 * Pieces of a column that are not prose: tables and display equations.
 *
 * Both are found in a column's fragments, after the columns are told apart,
 * and both leave the text the same way: a picture's stand takes their place
 * among the lines (lib/pdf/layout.ts), and the words they held are out of the
 * prose. A table that can be rebuilt confidently also carries its cells.
 */

/** One cell of a rebuilt table: its runs in reading order. A header cell is set above the body. */
export type GridCell = { runs: Run[]; colspan?: number; header?: boolean }

export type Region = {
  kind: 'table' | 'equation'
  box: Box
  /** The fragments it takes in, which are no longer text. */
  covers: Fragment[]
  /** Fragments that are out of the text without being in the picture: an equation's number. */
  drops: Fragment[]
  /** A table rebuilt with confidence. Without it, the region is a picture. */
  cells?: GridCell[][]
}

/** What the detectors need to know about the column they read. */
export type Geometry = {
  /** The height of the type most of the column is set in. */
  size: number
  /** The column's left margin, and the right edge its longest lines reach. */
  left: number
  right: number
}

/** The fragments that share a line of type. A picture's stand is a row of its own that nothing joins. */
export type Line = { y: number; h: number; x0: number; x1: number; fragments: Fragment[]; stand: boolean }

export const isStand = (f: Fragment) => f.runs.some((r) => r.figure !== undefined)

export function linesOf(column: Fragment[]): Line[] {
  const out: Line[] = []
  for (const f of [...column].sort((p, q) => p.y - q.y || p.x0 - q.x0)) {
    const stand = isStand(f)
    const last = out[out.length - 1]
    if (last && !stand && !last.stand && Math.abs(last.y - f.y) <= 1) {
      last.fragments.push(f)
      last.h = Math.max(last.h, f.h)
      last.x0 = Math.min(last.x0, f.x0)
      last.x1 = Math.max(last.x1, f.x1)
    } else out.push({ y: f.y, h: f.h, x0: f.x0, x1: f.x1, fragments: [f], stand })
  }
  for (const line of out) line.fragments.sort((p, q) => p.x0 - q.x0)
  return out
}

export const textOfFragment = (f: Fragment) =>
  f.runs
    .map((r) => r.str)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()

export const median = (nums: number[], fallback: number): number => {
  if (nums.length === 0) return fallback
  const sorted = [...nums].sort((a, b) => a - b)
  return sorted[Math.floor((sorted.length - 1) / 2)]
}

/** The box of some fragments, the way the figures' boxes are: a line's top is its height above the baseline, its foot a quarter below. */
export function boxOf(fragments: Fragment[]): Box {
  const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }
  for (const f of fragments) {
    for (const r of f.runs) {
      box.x0 = Math.min(box.x0, r.x)
      box.x1 = Math.max(box.x1, r.x + r.w)
      box.y0 = Math.min(box.y0, r.y - r.h)
      box.y1 = Math.max(box.y1, r.y + r.h * 0.25)
    }
  }
  return box
}

/** Whether two boxes share any ground, within `pad` points. */
export const touches = (a: Box, b: Box, pad = 0) => a.x0 <= b.x1 + pad && b.x0 <= a.x1 + pad && a.y0 <= b.y1 + pad && b.y0 <= a.y1 + pad
