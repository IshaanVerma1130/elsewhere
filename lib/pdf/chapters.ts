/**
 * Where a PDF's chapters begin, and where each of its pages does.
 *
 * Pure: it is given the outline as entries and each page's paragraphs as
 * short records, and answers with places in the text. A place is a slot,
 * (page, paragraph), so that a chapter can begin in the middle of a page at
 * its own heading and leave the end of the one before it where it was.
 *
 * Three sources, in this order of trust: the PDF's outline when it resolves
 * (outlineCuts), the headings found in the text (headingCuts), and, in
 * open.ts, runs of pages when there is neither.
 */

import { cleanPageLabel } from '@/lib/book/page-labels'
import { isBackTitle, isFrontTitle } from '@/lib/epub/parse'

export type Slot = { page: number; index: number }
export type Cut = { title: string; depth: number; at: Slot }
/** One of the outline's entries, in the order the PDF lists them. `page` is null when its destination leads nowhere. */
export type Entry = { title: string; depth: number; page: number | null }
/** A paragraph as chapters see it: its words, and the heading level it was read as. */
export type Para = { text: string; level: 'h1' | 'h2' | 'h3' | null }

export const before = (a: Slot, b: Slot): boolean => a.page < b.page || (a.page === b.page && a.index < b.index)

/**
 * A chapter is at least this many pages on average, or the outline is
 * taken a level shallower. A 3,000-entry outline (a medical textbook's)
 * names every subsection; as chapters those are a page and a half each,
 * and a contents list of 600 lines.
 */
const MIN_AVERAGE_PAGES = 4
/** Short documents are not held to it: a paper's sections are two pages apiece and are its chapters. */
const FLOOR_CHAPTERS = 12
/** An outline is used when this share of the entries it would cut at could be placed. */
const MIN_PLACED = 0.7
/** One title this common among the entries is a tool's marker ("chintro"), not a title. */
const MAX_TITLE_SHARE = 0.3

const key = (s: string) =>
  s
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '')

/**
 * A title as a person would read it. A heading's own words arrive with the
 * debris of the page around them: letters spaced out ("C H A P T E R 1 0"),
 * a page number or a "22 / 1534" counter, dot leaders.
 */
export function cleanTitle(raw: string): string {
  let s = raw.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim()
  // Letters spaced out are joined, and so is a number spaced out after them.
  const spaced = /\b(?:\p{L}\s){2,}\p{L}\b/u.test(s)
  if (spaced) {
    s = s.replace(/\b(?:\p{L}\s){2,}\p{L}\b/gu, (run) => run.replace(/\s/g, ''))
    while (/\b\d\s\d\b/.test(s)) s = s.replace(/\b(\d)\s(\d)\b/g, '$1$2')
  }
  s = s.replace(/\s*\.{2,}\s*\S{0,8}$/, '').replace(/\s+\d{1,5}\s*\/\s*\d{1,5}$/, '')
  // A page number closing a line that has words before it: "Further Reading 15".
  const tail = /^(.*\S\s+\S.*?)\s+(\d{1,4}|(?=[ivx])x{0,3}(?:ix|iv|v?i{0,3}))$/i.exec(s)
  if (tail && !/\b(chapter|part|unit|section|appendix|figure|table|lecture|module|volume|vol|book|plate|exhibit|§)$/i.test(tail[1])) s = tail[1]
  return s.trim()
}

/** "Chapter 3", "PART II", a bare "3" or "IV": a heading that names a chapter and leaves its title to the next one. */
const LABEL = /^(?:(chapter|part|unit|section|appendix|lecture|module)\s*)?(\d{1,3}|[ivxlc]{1,6})[.:]?$/i

const ROMAN: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100 }
function numberOf(token: string): number | null {
  if (/^\d+$/.test(token)) return Number(token)
  if (!/^[ivxlc]+$/i.test(token)) return null
  let total = 0
  const t = token.toLowerCase()
  for (let i = 0; i < t.length; i += 1) {
    const v = ROMAN[t[i]]
    total += v < (ROMAN[t[i + 1]] ?? 0) ? -v : v
  }
  return total
}

/** Words a heading is made of, not the stray marks of a formula or a scan's noise. */
export function plausibleHeading(text: string): boolean {
  const letters = (text.match(/\p{L}/gu) ?? []).length
  const solid = text.replace(/\s/g, '').length
  if (letters < 3 || text.length > 110 || letters < solid * 0.6) return false
  // Begins like a title and does not end as an equation number does.
  return /^[\p{Lu}\d(“"‘']/u.test(text) && !/\(\d+(\.\d+)?\)$/.test(text)
}

const sameSlot = (a: Slot, b: Slot) => a.page === b.page && a.index === b.index

/**
 * Chapters from the outline, or null when it cannot be trusted.
 *
 * - An entry whose destination leads nowhere takes the page of its first
 *   descendant that has one (a chapter with no destination of its own), else
 *   is looked for by its title among the pages between its neighbours.
 * - An entry that points into the middle of a page begins at the paragraph
 *   that carries its title, when one does; the paragraphs before it stay
 *   with the chapter above.
 * - Only as deep as chapters stay a few pages long (MIN_AVERAGE_PAGES).
 * - Not used when it lists nothing a reader could cut at (one entry, a
 *   whole-book bookmark), when most of its entries cannot be placed, or when
 *   its titles are one repeated tool marker.
 */
/** What a heading says before a bookmark's title: "chapter 1" where the bookmark is "1. Title". */
const LABEL_PREFIX = /^(chapter|part|unit|lesson|section)?\s*(\d{1,3}|[ivxlc]{1,6})\s*$/

/** "3. Functions", "Chapter 3: Functions": a chapter's own number in its bookmark. */
const NUMBERED_CHAPTER = /^(?:chapter\s+)?(\d{1,3})[.:)]?\s+\S/i
/** The parts of a preface a technical publisher sets as bookmarks of their own. */
const PREFACE_PART = /^(what this book covers|what you need for this book|who this book is for|conventions|questions|about this book|how this book is organi[sz]ed|prerequisites)$/
/** What a book may open with before its first numbered chapter, apart from apparatus. */
const OPENING_TITLE = /^(preface|foreword|forward|prologue|introduction)\b/i
/** What may follow the last numbered chapter and still be a chapter of its own. */
const CLOSING_TITLE = /^(appendix|appendices|epilogue|afterword|conclusion)\b/i

/**
 * The chapters of an outline that lists everything at one level: a chapter
 * and its sections side by side, a hundred and fifty bookmarks for a
 * two-hundred-page book. What tells them apart is the numbering.
 *
 * Chapters are the entries that count up from 1. Before the first, the
 * apparatus (credits, a publisher's notes) is cut entry by entry, each its
 * own part for the opening-pages logic to judge, and so is a preface, whose
 * own parts are its sections; the first entry after the last apparatus entry
 * begins a chapter (an unnumbered first chapter), and what follows it is its
 * sections. After
 * the last, an index, a glossary or an appendix is a part of its own and
 * the rest (a chapter's closing "Summary") belongs to the chapter above.
 * Null when fewer than three entries count up from 1: no numbering to use.
 */
function numberedChapters<T extends { title: string }>(all: T[]): T[] | null {
  const numbered: number[] = []
  let next = 1
  for (const [i, e] of all.entries()) {
    const m = NUMBERED_CHAPTER.exec(e.title)
    if (m && Number(m[1]) === next) {
      numbered.push(i)
      next += 1
    }
  }
  if (numbered.length < 3) return null
  const first = numbered[0]
  const last = numbered[numbered.length - 1]

  const apparatus = (title: string) => isFrontTitle(title) || PREFACE_PART.test(title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim())
  const opening: T[] = []
  let afterApparatus: T | null = null
  let preface = false
  for (let i = 0; i < first; i += 1) {
    const e = all[i]
    if (preface && apparatus(e.title)) {
      // The parts of a preface (what the book covers, errata, how to reach the
      // publisher) are its sections, whatever they are called: not chapters.
      afterApparatus = null
    } else if (apparatus(e.title) || OPENING_TITLE.test(e.title)) {
      opening.push(e)
      afterApparatus = null
      if (OPENING_TITLE.test(e.title)) preface = true
    } else if (!afterApparatus) {
      afterApparatus = e
      opening.push(e)
    }
  }
  const closing = all.slice(last + 1).filter((e) => isBackTitle(e.title) || CLOSING_TITLE.test(e.title))
  return [...opening, ...numbered.map((i) => all[i]), ...closing].map((e) => ({ ...e, depth: 0 }))
}

export function outlineCuts(entries: Entry[], pages: Para[][]): Cut[] | null {
  const numPages = pages.length
  const all = entries
    .map((e) => ({ ...e, title: cleanTitle(e.title) }))
    .map((e, i) => ({ ...e, order: i, guessed: false }))
    .filter((e) => e.title)

  // An entry cannot begin after the entries beneath it. One with no destination
  // borrows the earliest of theirs, and one that points later than its own
  // sections (an e-book's chapter bookmarks that lead to the chapter's end) is
  // moved back to them.
  for (let i = 0; i < all.length; i += 1) {
    let earliest: number | null = null
    for (let k = i + 1; k < all.length && all[k].depth > all[i].depth; k += 1) {
      const page = all[k].page
      if (page !== null && (earliest === null || page < earliest)) earliest = page
    }
    if (earliest !== null && (all[i].page === null || earliest < all[i].page!)) {
      all[i].page = earliest
      all[i].guessed = true
    }
  }

  // How deep to cut: the deepest level that keeps chapters a few pages long.
  const maxDepth = Math.max(...all.map((e) => e.depth))
  const countAt = (depth: number) => {
    const some = all.filter((e) => e.depth <= depth)
    const placed = new Set(some.filter((e) => e.page !== null).map((e) => e.page))
    return placed.size + some.filter((e) => e.page === null).length
  }
  const cap = Math.max(FLOOR_CHAPTERS, numPages / MIN_AVERAGE_PAGES)
  let depth = -1
  for (let d = 0; d <= maxDepth; d += 1) {
    const n = countAt(d)
    if (n < 2) continue
    if (depth < 0 || n <= cap) depth = d
    if (n > cap) break
  }
  if (depth < 0) return null
  // Still finer than chapters are, and no level to cut at: the outline lists
  // chapters and sections together. Their numbering says which are which.
  const numbered = countAt(depth) > cap ? numberedChapters(all) : null
  const wanted = numbered ?? all.filter((e) => e.depth <= depth)

  // A title that is most of the list is a marker, not a title.
  const seen = new Map<string, number>()
  for (const e of wanted) seen.set(key(e.title), (seen.get(key(e.title)) ?? 0) + 1)
  if (wanted.length >= 5 && Math.max(...seen.values()) > wanted.length * MAX_TITLE_SHARE) return null

  // Place each one: on its page, at its title where that is found.
  const located: (Cut & { order: number; found: boolean })[] = []
  let floor = 1
  for (let i = 0; i < wanted.length; i += 1) {
    const e = wanted[i]
    const next = wanted.slice(i + 1).find((n) => n.page !== null)?.page ?? numPages
    const to = e.page ?? next
    const from = e.page !== null && !e.guessed ? e.page : Math.min(floor, to)
    const byTitle = findTitle(pages, e.title, from, to)
    const at = byTitle ?? (e.page !== null ? { page: e.page, index: 0 } : null)
    if (!at) continue
    floor = Math.max(floor, at.page)
    located.push({ title: e.title, depth: Math.min(e.depth, 5), at, order: e.order, found: byTitle !== null })
  }
  if (located.length < wanted.length * MIN_PLACED) return null

  // In the order of the page, ties by the outline's own. Of two entries at
  // one place, the one whose title was found there keeps it (a unit and its
  // first chapter share a page; the chapter's heading is the one on it);
  // else the shallowest, and of equals the later.
  located.sort((a, b) => a.at.page - b.at.page || a.at.index - b.at.index || a.order - b.order)
  const cuts: (Cut & { found: boolean })[] = []
  for (const c of located) {
    const last = cuts[cuts.length - 1]
    if (last && sameSlot(last.at, c.at)) {
      if (c.found !== last.found ? c.found : c.depth <= last.depth) cuts[cuts.length - 1] = c
      continue
    }
    cuts.push(c)
  }
  return cuts.length >= 2 ? cuts.map(({ title, depth, at }) => ({ title, depth, at })) : null
}

/**
 * The paragraph on pages `from` to `to` that carries a title: all of its
 * words, or all of the title in a heading that is short and has little else
 * (the title a number-and-title opener splits across two lines). A heading
 * line a "Chapter 5" label stands right above takes the label with it.
 */
function findTitle(pages: Para[][], title: string, from: number, to: number): Slot | null {
  const wanted = [key(title), key(title.replace(/^(chapter\s+)?(\d{1,3}|[ivxlc]{1,6})[.:)]?\s+/i, ''))].filter((t, i, all) => t.length >= 3 && all.indexOf(t) === i)
  if (wanted.length === 0) return null
  for (let n = Math.max(1, from); n <= Math.min(to, pages.length); n += 1) {
    const paras = pages[n - 1]
    for (let i = 0; i < paras.length; i += 1) {
      const p = paras[i]
      if (p.level === null && p.text.length > title.length + 20) continue
      const k = key(p.text)
      const hit = wanted.some((t) => k === t || (k.length >= 8 && t.includes(k) && p.level !== null) || (t.length >= 8 && k.startsWith(t) && k.length <= t.length + 12) || (p.level !== null && t.length >= 8 && k.endsWith(t) && LABEL_PREFIX.test(k.slice(0, k.length - t.length))))
      if (!hit) continue
      let at = i
      while (at > 0 && paras[at - 1].level !== null && LABEL.test(cleanTitle(paras[at - 1].text))) at -= 1
      return { page: n, index: at }
    }
  }
  return null
}

/** Headings in reading order, each with where it stands. */
type Heading = { at: Slot; level: 'h1' | 'h2' | 'h3'; text: string }

function headingsIn(pages: Para[][], first: number, last: number): Heading[] {
  const out: Heading[] = []
  for (let n = Math.max(1, first); n <= Math.min(last, pages.length); n += 1) {
    pages[n - 1].forEach((p, i) => {
      if (p.level) out.push({ at: { page: n, index: i }, level: p.level, text: p.text.replace(/\s+/g, ' ').trim() })
    })
  }
  return out
}

/** The longest run of numbers counting up (a gap of one chapter forgiven) among those found, in order. */
function counting<T extends { n: number }>(found: T[]): T[] {
  let best: T[] = []
  for (let from = 0; from < found.length; from += 1) {
    if (found[from].n > 3) continue
    const run = [found[from]]
    for (const f of found.slice(from + 1)) {
      const last = run[run.length - 1]
      if (f.n > last.n && f.n <= last.n + 2) run.push(f)
    }
    if (run.length > best.length) best = run
  }
  return best
}

/** A chapter shorter than this is a line of a contents list, not a chapter. */
const MIN_CHAPTER_CHARS = 400

/** How many characters of text lie between two slots. */
function charsBetween(pages: Para[][], from: Slot, to: Slot): number {
  let total = 0
  for (let n = from.page; n <= Math.min(to.page, pages.length); n += 1) {
    const paras = pages[n - 1]
    const lo = n === from.page ? from.index : 0
    const hi = n === to.page ? to.index : paras.length
    for (let i = lo; i < hi; i += 1) total += paras[i].text.length
  }
  return total
}

/** Of cuts found, those with a chapter's worth of text after them, before the next cut or the body's end. */
function substantial<T extends { at: Slot }>(pages: Para[][], found: T[], last: number): T[] {
  const end: Slot = { page: last + 1, index: 0 }
  return found.filter((c, i) => charsBetween(pages, c.at, found[i + 1]?.at ?? end) >= MIN_CHAPTER_CHARS)
}

/** "CHAPTER I   THE FUNDAMENTAL PRINCIPLES": the word, the number and the title in one line. */
const CHAPTER_LINE = /^(chapter|part|unit|appendix|lecture)\s+(\d{1,3}|[ivxlc]{1,6})\b[.:]?\s*(.*)$/i

/**
 * Chapters from the headings the layout found, for a PDF with no outline
 * to use. In this order, the first to give three or more wins:
 *
 * 1. Chapter numbers counting up, each a heading of its own ("1", "Chapter
 *    2") with the title in the heading under it, or in one line with it
 *    ("CHAPTER III. IDEAL GASES"): a trade book's openers.
 * 2. Single-number headings counting up ("3 The Core Model"): a textbook set
 *    all in one level of heading.
 * 3. The h1 headings; or, when the document has one h1 (its title), its h2s.
 *
 * Only what has a chapter's worth of text after it: a contents list is
 * made of the same headings. Null when none does, or when it would cut a
 * chapter a page.
 */
export function headingCuts(pages: Para[][], first: number, last: number): Cut[] | null {
  const all = headingsIn(pages, first, last)
  const cap = Math.max(FLOOR_CHAPTERS, (last - first + 1) / 2)
  const take = (found: { n: number; at: Slot; title: string }[]): Cut[] | null => {
    const run = counting(substantial(pages, found, last))
    if (run.length < 3 || run.length > cap) return null
    const chapters: Cut[] = run.map((c) => ({ title: c.title, depth: 0, at: c.at }))
    // The headings that name what stands either side of the chapters, as an
    // outline's entries do: a preface is page one of the book, while the
    // notes and the reading list behind the last chapter are not part of it.
    // Cut apart, each is judged by its own title (lib/epub/parse.ts) and not
    // lost in the chapter beside it.
    const firstAt = chapters[0].at
    const lastAt = chapters[chapters.length - 1].at
    const seen = new Set<string>()
    const named = all
      .map((h) => ({ title: cleanTitle(h.text), depth: 0, at: h.at }))
      .filter((h) => (before(h.at, firstAt) && (OPENING_TITLE.test(h.title) || isFrontTitle(h.title))) || (before(lastAt, h.at) && isBackTitle(h.title)))
      // A title set twice (a running head, a contents line) is one part.
      .filter((h) => !seen.has(key(h.title)) && seen.add(key(h.title)))
    return substantial(pages, [...named, ...chapters].sort((a, b) => a.at.page - b.at.page || a.at.index - b.at.index), last)
  }

  // 1. Chapter labels with their titles.
  const labelled: { n: number; at: Slot; title: string }[] = []
  for (let n = Math.max(1, first); n <= Math.min(last, pages.length); n += 1) {
    pages[n - 1].forEach((p, index) => {
      const text = cleanTitle(p.text)
      const line = text.length <= 120 && !/[.;!?]$/.test(text) ? CHAPTER_LINE.exec(text) : null
      if (line && line[3]) {
        const num = numberOf(line[2])
        if (num !== null) labelled.push({ n: num, at: { page: n, index }, title: `${line[1][0].toUpperCase()}${line[1].slice(1).toLowerCase()} ${line[2]}: ${line[3]}` })
        return
      }
      const m = LABEL.exec(text)
      const num = m ? numberOf(m[2]) : null
      // "Chapter 4" names a chapter wherever it is set; a bare "4" only when it is a heading.
      if (!m || num === null || !(m[1] || p.level === 'h1' || p.level === 'h2')) return
      const title = pages[n - 1].slice(index + 1, index + 3).find((x) => plausibleHeading(cleanTitle(x.text)) && x.text.length <= 100 && (x.level || m[1]))
      const word = m[1] ? m[1][0].toUpperCase() + m[1].slice(1).toLowerCase() : null
      const name = word ? `${word} ${m[2]}` : `${m[2]}.`
      labelled.push({ n: num, at: { page: n, index }, title: title ? `${name}${word ? ':' : ''} ${cleanTitle(title.text)}` : name })
    })
  }
  const numbered = take(labelled)
  if (numbered) return numbered

  // 2. "3 The Core Model" in any heading; a title wrapped onto a second line is joined.
  const titled = all.flatMap((h) => {
    // A chapter number set apart from its title, in a size that is not the
    // title's, is a heading of its own: the title beneath it is joined to it.
    const alone = /^(\d{1,2})\.?$/.exec(h.text)
    const beneath = alone ? pages[h.at.page - 1][h.at.index + 1] : undefined
    const named = beneath?.level && plausibleHeading(cleanTitle(beneath.text)) ? cleanTitle(beneath.text) : null
    if (alone && named) return [{ n: Number(alone[1]), at: h.at, title: `${alone[1]} ${named}` }]
    const text = cleanTitle(h.text)
    const m = /^(\d{1,2})\.?\s+(\p{Lu}.*)$/u.exec(text)
    if (!m || !plausibleHeading(text)) return []
    const wrap = pages[h.at.page - 1][h.at.index + 1]
    const more = wrap && wrap.level === h.level && !/[.:;!?]$/.test(text) && !/^\d/.test(wrap.text) && wrap.text.length <= 80 ? ` ${cleanTitle(wrap.text)}` : ''
    return [{ n: Number(m[1]), at: h.at, title: `${text}${more}` }]
  })
  const sequence = take(titled)
  if (sequence) return sequence

  // 3. The top level of heading.
  const plain = all.filter((h) => plausibleHeading(cleanTitle(h.text)))
  const distinct = new Set(plain.filter((h) => h.level === 'h1').map((h) => key(h.text))).size
  const level = distinct <= 1 ? 'h2' : 'h1'
  const picked: Cut[] = []
  for (const h of plain.filter((x) => x.level === level)) {
    const title = cleanTitle(h.text)
    // A title page set twice, or a heading a page repeats, is one chapter.
    if (picked.length > 0 && key(picked[picked.length - 1].title) === key(title)) continue
    picked.push({ title, depth: 0, at: h.at })
  }
  const kept = substantial(pages, picked, last)
  return kept.length >= 2 && kept.length <= cap ? kept : null
}

/**
 * A page's printed number: its label where the PDF has one, else its place
 * in the file. Labels that are empty (a scan's) count as none.
 */
export function pageLabelsOf(labels: (string | null | undefined)[] | null, numPages: number): string[] {
  return Array.from({ length: numPages }, (_, i) => cleanPageLabel(labels?.[i] ?? '') || String(i + 1))
}

const letters = (s: string) => Array.from(s.matchAll(/\p{L}/gu), (m) => m[0].toLowerCase())

/** The words that begin a paragraph, as letters, for finding them again in the walked text. */
export const SNIPPET_LETTERS = 20
export function snippetOf(text: string): string | null {
  const l = letters(text)
  return l.length >= 8 ? l.slice(0, SNIPPET_LETTERS).join('') : null
}

/**
 * Where a paragraph's first letter is, backed up over the number or mark in
 * front of it ("2   Dependencies") when that reaches the paragraph's start.
 */
function startOf(text: string, at: number): number {
  let i = at
  while (i > 0 && text[i - 1] !== '\n' && /[\s\d.()\[\]§•*\-–—:;,]/.test(text[i - 1])) i -= 1
  return i === 0 || text[i - 1] === '\n' ? i : at
}

/**
 * Where each page's first words stand in a part's text.
 *
 * The text a part is read into (lib/book/text-walk.ts) is the paragraphs'
 * words in order, and a page's first words are found in it by looking for
 * them after the previous page's. A page that begins in the middle of a
 * paragraph the layout joined across the break points inside that paragraph;
 * one with no words of its own (a blank, a full-page picture) points where
 * the next page does.
 */
export function pageTargets(text: string, pages: { key: string; snippet: string | null }[]): { key: string; at: number }[] {
  const flat: string[] = []
  const origin: number[] = []
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]
    if (/\p{L}/u.test(ch)) {
      flat.push(ch.toLowerCase())
      origin.push(i)
    }
  }
  const haystack = flat.join('')
  const out: { key: string; at: number | null }[] = []
  let cursor = 0
  let lastAt = 0
  for (const page of pages) {
    if (!page.snippet) {
      out.push({ key: page.key, at: null })
      continue
    }
    const found = haystack.indexOf(page.snippet, cursor)
    if (found >= 0) {
      lastAt = startOf(text, origin[found])
      cursor = found + 1
    }
    out.push({ key: page.key, at: lastAt })
  }
  // A page with no words takes the place of the next page that has some.
  let next = text.length
  for (let i = out.length - 1; i >= 0; i -= 1) {
    if (out[i].at === null) out[i].at = next
    else next = out[i].at as number
  }
  return out as { key: string; at: number }[]
}
