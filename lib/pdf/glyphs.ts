import type { Paragraph, Span } from './layout'

/**
 * Ligatures with no character of their own.
 *
 * Some books are typeset with a font whose ligature glyphs (fi, fl, ft,
 * Th…) carry no usable Unicode: PDF.js hands back U+0000, or a private-use
 * character, for them. The layout used to delete the first and leave the
 * second as a stray symbol, so "figures" read "gures", "after" read "aer",
 * "The" read "e". The font never says which ligature a glyph is, but the
 * rest of the book does: a glyph is the ligature that turns the words
 * around it into words the book spells elsewhere.
 */

/** Stands for a glyph that came through as NUL: runsOf keeps it so the word stays whole and the spaces stay out. */
export const UNMAPPED = '￾'

const LIGATURES = ['fi', 'fl', 'ff', 'ffi', 'ffl', 'ft', 'Th', 'tt', 'ti']
const GLYPH = new RegExp(`[${UNMAPPED}\\ue000-\\uf8ff]`, 'u')
const TOKEN = new RegExp(`[\\p{L}${UNMAPPED}\\ue000-\\uf8ff]+`, 'gu')

type Count = Map<string, number>

/**
 * Words that a book set entirely in such a font never spells intact, so
 * its own vocabulary cannot vouch for them: "after" is always "a?er". The
 * common ones, with the endings they take, start the vote.
 */
const COMMON = new Set(
  `after afternoon afterwards often left soft lift gift shift swift draft drift craft raft shaft theft loft aloft deft cleft heft weft first fire five fine find finish final finally figure figures field fight fill film fit fits fitting fix fixed fish fist fifth fifty fifteen file filed fund flag flame flat flee fleet flesh flew flight flock flood floor flow flower flourish fluid flung flying flank flash flavour fled fling conflict influence influential influenced reflect reflected reflection inflict flag different difference effect effects effort efforts offer offered office officer officers official officials offence offend affair affairs affect affected afford affirm affluent staff stuff suffer suffered sufficient sufficiently efficient efficiency difficult difficulty difficulties traffic buffer offspring diffuse differ differed differs differently office official suffix affix affiliate specific specifically unified significant significance signified magnificent beautiful artifact sacrifice sacrificed pacific confident confidence defined definite definitely refined justified identified classified notified certified qualified satisfied simplified the that this these those then there their them they though thought through three throne thrust thus theory thereafter therefore thirty third thirteen thing things think thin better letter little battle bottle attack attempt attend attain attached attitude attract matter mutter butter settle settled kettle cattle gentle nation national station relation relations relative`.split(/\s+/),
)
const ENDINGS = ['', 's', 'es', 'ed', 'd', 'ing', 'ly', 'er', 'ers', 'ment', 'ments', 'ness', 'ful', 'less', 'ions', 'ion']
const common = (word: string): boolean => ENDINGS.some((e) => e === '' ? COMMON.has(word) : word.endsWith(e) && COMMON.has(word.slice(0, -e.length)))


/** Each way a word's unresolved glyphs could be read, with the word that gives. */
function readings(token: string, only: (c: string) => string[]): string[] {
  let out = ['']
  for (const c of token) {
    const options = GLYPH.test(c) ? only(c) : [c]
    out = out.flatMap((s) => options.map((o) => s + o))
    if (out.length > 200) return []
  }
  return out
}

/** The ligature each private-use character is, where the book agrees with itself; NULs are decided word by word. */
function learn(texts: string[]): { known: Count; map: Map<string, string> } {
  const known: Count = new Map()
  const tokens: string[] = []
  for (const text of texts) {
    for (const [token] of text.matchAll(TOKEN)) {
      if (GLYPH.test(token)) tokens.push(token)
      else known.set(token.toLowerCase(), (known.get(token.toLowerCase()) ?? 0) + 1)
    }
  }
  const votes = new Map<string, Count>()
  for (const token of tokens) {
    const marks = [...token].filter((c) => GLYPH.test(c))
    if (marks.length !== 1 || marks[0] === UNMAPPED) continue
    for (const lig of LIGATURES) {
      const word = token.replace(marks[0], lig).toLowerCase()
      const n = (known.get(word) ?? 0) + (common(word) ? 5 : 0)
      if (n) votes.set(marks[0], (votes.get(marks[0]) ?? new Map()).set(lig, (votes.get(marks[0])?.get(lig) ?? 0) + n))
    }
  }
  const map = new Map<string, string>()
  for (const [mark, counts] of votes) {
    const ranked = [...counts].sort((a, b) => b[1] - a[1])
    const [best, next] = [ranked[0], ranked[1]]
    // Several ligatures can spell some word (fi and ff both spell "o?ce"
    // in a name), so a glyph is settled only by a clear majority.
    if (best[1] >= 3 && (!next || best[1] >= next[1] * 3)) map.set(mark, best[0])
  }
  return { known, map }
}

/** A word with its glyphs read as ligatures: the reading the book spells most often, or the glyphs removed. */
function mend(token: string, known: Count, map: Map<string, string>): string {
  if (!GLYPH.test(token)) return token
  const options = (c: string) => (c === UNMAPPED || /[\ue000-\uf8ff]/.test(c) ? LIGATURES : [])
  const tried = readings(token, options)
  let best = ''
  let top = 0
  let tied = false
  for (const word of tried) {
    const n = (known.get(word.toLowerCase()) ?? 0) + (common(word.toLowerCase()) ? 5 : 0)
    if (n > top) [best, top, tied] = [word, n, false]
    else if (n === top && n > 0 && word.toLowerCase() !== best.toLowerCase()) tied = true
  }
  if (top > 0 && !tied) return best
  // No reading is a word the book knows: a glyph the book mostly reads one way keeps that, the rest are dropped.
  return [...token].map((c) => (map.get(c) ?? (GLYPH.test(c) ? '' : c))).join('')
}

/** Every unresolved glyph of a text, replaced in reading order. */
function mendText(text: string, known: Count, map: Map<string, string>): string {
  return text.replace(TOKEN, (token) => mend(token, known, map))
}

/**
 * Reads the ligatures back into a book's paragraphs, in place. A word cut
 * between two styled spans is read span by span, so a glyph at the cut is
 * settled by the private-use map alone.
 */
export function mendGlyphs(pages: { paragraphs: Paragraph[] }[]): void {
  const paragraphs = pages.flatMap((p) => p.paragraphs)
  if (!paragraphs.some((p) => GLYPH.test(p.text))) return
  const { known, map } = learn(paragraphs.map((p) => p.text))
  const spans = (list: Span[]) => {
    for (const span of list) span.text = mendText(span.text, known, map)
  }
  for (const p of paragraphs) {
    p.text = mendText(p.text, known, map)
    spans(p.spans)
    for (const row of p.table ?? []) for (const cell of row) spans(cell.spans)
  }
}
