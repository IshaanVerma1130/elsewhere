import { rowsOf, textOf, type PageModel, type Run } from './layout'

/**
 * Running heads, feet and page numbers, found by what makes them furniture:
 * they come back. A line at the top or the foot of a page that the pages
 * around it also carry there, digits aside, is not the book's text.
 *
 * This replaces dropping a fixed band of every page, which read a head that
 * sat a little lower than the band on every page, and lost a first line
 * that sat inside it.
 */

/** How much of the page, from each edge, a head or a foot can sit in. */
const EDGE = 0.14
/** At most this many lines from each edge are considered. */
const LINES = 3
/** Furniture recurs on at least this many pages... */
const REPEATS = 3
/** ...within this many pages either way: a running head changes with the chapter. */
const NEAR = 8
/**
 * ...and at the same height, give or take this share of the page: a chapter
 * opener ("2   Dependencies in Comprehension") is the shape of the even
 * pages' head ("22   Dependencies in Comprehension"), a hand lower, and is
 * the book's own text.
 */
const SAME_PLACE = 0.02

/**
 * A long line that comes back this many times, anywhere in the book, at an
 * edge: a distributor's stamp ("PDF created by …") on every thirtieth page
 * has no neighbours to be near, and is not the book's text.
 */
const STAMP_REPEATS = 5
const STAMP_LETTERS = 12

/** A line as compared between pages: its words with every number, arabic or roman, levelled. */
function keyOf(text: string): string {
  const t = text.toLowerCase().replace(/\s+/g, ' ').trim()
  if (/^[ivxlcdm]{1,7}$/.test(t)) return '#'
  return t.replace(/\d+/g, '#')
}

export function withoutFurniture(pages: PageModel[]): PageModel[] {
  if (pages.length < REPEATS) return pages

  const candidates = pages.map((page) => {
    const rows = rowsOf(page.runs)
    const head = rows.filter((r) => r.y < page.height * EDGE).slice(0, LINES)
    const foot = rows.filter((r) => r.y > page.height * (1 - EDGE)).slice(-LINES)
    return [...head, ...foot].map((row, k) => ({
      key: `${k < head.length ? 'head' : 'foot'}|${keyOf(textOf(row.runs))}`,
      row: row.runs,
      y: row.y / (page.height || 1),
    }))
  })

  const seenOn = new Map<string, { page: number; y: number }[]>()
  for (const [i, list] of candidates.entries()) {
    for (const { key, y } of list) seenOn.set(key, [...(seenOn.get(key) ?? []), { page: i, y }])
  }

  const stamps = new Map<string, number>()
  for (const list of candidates) {
    for (const key of new Set(list.map((c) => c.key.slice(c.key.indexOf('|') + 1)))) stamps.set(key, (stamps.get(key) ?? 0) + 1)
  }
  // A line with a number in it is a running head or a chapter opener, and the neighbour rule's.
  const stamp = (key: string) => !key.includes('#') && (stamps.get(key.slice(key.indexOf('|') + 1)) ?? 0) >= STAMP_REPEATS && (key.match(/\p{L}/gu) ?? []).length >= STAMP_LETTERS

  return pages.map((page, i) => {
    const drop = new Set<Run>()
    for (const { key, row, y } of candidates[i]) {
      const near = (seenOn.get(key) ?? []).filter((o) => Math.abs(o.page - i) <= NEAR && Math.abs(o.y - y) <= SAME_PLACE).length
      if (near >= REPEATS || stamp(key)) for (const run of row) drop.add(run)
    }
    return drop.size === 0 ? page : { ...page, runs: page.runs.filter((r) => !drop.has(r)) }
  })
}
