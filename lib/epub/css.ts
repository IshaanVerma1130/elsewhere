import { declaredAlign, styledMark, type BlockKind, type MarkKind } from './html-to-text'

/**
 * Heading levels recovered from a stylesheet.
 *
 * Many EPUBs - every Calibre conversion among them - carry no <h1>-<h6> at
 * all. They set headings as <p> wrapping a <span> whose class is named
 * nothing in particular: `calibre5`, `c12`, `s3`. The NAME carries no
 * meaning, so no list of names can ever match it. What does carry meaning is
 * the rule that class points at - `font-size: 1.29167em` - and that is the
 * same thing the reader's eye is going on.
 *
 * Sizes are ranked rather than thresholded. "Bigger than the body text" is a
 * property of this book, and the three largest are its heading levels; an
 * absolute cutoff would invent levels in a book set large and find none in a
 * book set small.
 *
 * `em`, `rem` and `%` are read - a percentage is the same relative measure
 * written differently, and one book in ten sized its entire ladder that way
 * with no `em` anywhere, so the whole stylesheet was invisible. `pt` and
 * `px` are still skipped: they appear mostly in page setup rather than on
 * runs of text, and converting them would need a base size this never sees.
 * A stylesheet that sizes its headings in points simply yields no levels,
 * and the extractor falls back to its other signals.
 */
const LEVELS: BlockKind[] = ['h1', 'h2', 'h3']

/** How many distinct oversized steps to treat as headings. */
const MAX_LEVELS = LEVELS.length

/**
 * Sizes this close together are one level, not two.
 *
 * A stylesheet that rounds the same intended size to 1.2 and 1.20001 would
 * otherwise spend two of the three levels saying the same thing.
 */
const SAME_SIZE = 0.02

function declaredEm(body: string): number | null {
  const match = /font-size\s*:\s*([0-9]*\.?[0-9]+)\s*(r?em|%)/i.exec(body)
  if (!match) return null
  const value = Number(match[1])
  if (!Number.isFinite(value)) return null
  return match[2] === '%' ? value / 100 : value
}

/**
 * Every class in these stylesheets that sets a font size, mapped to the
 * heading level its size earns.
 *
 * Classes smaller than or equal to body size are absent: footnote markers,
 * subscripts and small print are not headings, and a class that sets no size
 * at all says nothing either way.
 */
export function headingClassesFromCss(stylesheets: string[]): Map<string, BlockKind> {
  const byClass = new Map<string, number>()

  for (const sheet of stylesheets) {
    // Comments first: a commented-out rule is not a rule, and its text would
    // otherwise be matched as one.
    const text = sheet.replace(/\/\*[\s\S]*?\*\//g, '')
    for (const rule of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const em = declaredEm(rule[2])
      if (em === null || em <= 1) continue
      // One rule can name several selectors, and a selector can be
      // compound. Every bare class in it gets the size.
      for (const cls of rule[1].matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)) {
        const existing = byClass.get(cls[1])
        // The largest wins when a class is sized more than once: a later
        // rule usually overrides, and taking the maximum is the reading
        // that cannot demote a heading out of existence.
        if (existing === undefined || em > existing) byClass.set(cls[1], em)
      }
    }
  }

  const steps: number[] = []
  for (const em of [...byClass.values()].sort((a, b) => b - a)) {
    if (steps.length >= MAX_LEVELS) break
    if (steps.some((s) => Math.abs(s - em) <= SAME_SIZE)) continue
    steps.push(em)
  }

  const levels = new Map<string, BlockKind>()
  for (const [cls, em] of byClass) {
    const rank = steps.findIndex((s) => Math.abs(s - em) <= SAME_SIZE)
    if (rank >= 0) levels.set(cls, LEVELS[rank])
  }
  return levels
}

/**
 * Every class a stylesheet sets in small caps, underlined, struck through,
 * raised or lowered. Same reason as the headings above: converted books
 * carry these as `<span class="text_3">`, and only the rule says what it is.
 */
export function markClassesFromCss(stylesheets: string[]): Map<string, MarkKind> {
  const out = new Map<string, MarkKind>()
  for (const sheet of stylesheets) {
    const text = sheet.replace(/\/\*[\s\S]*?\*\//g, '')
    for (const rule of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const kind = styledMark(rule[2])
      if (!kind) continue
      for (const cls of subjectClasses(rule[1])) out.set(cls, kind)
    }
  }
  return out
}

/**
 * Every class a stylesheet aligns (`text-align`): centred, right, or back to
 * the start ('start' for left or justified, which undoes a centred
 * container around it).
 */
export function alignClassesFromCss(stylesheets: string[]): Map<string, 'center' | 'right' | 'start'> {
  const out = new Map<string, 'center' | 'right' | 'start'>()
  for (const sheet of stylesheets) {
    const text = sheet.replace(/\/\*[\s\S]*?\*\//g, '')
    for (const rule of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const align = declaredAlign(rule[2])
      if (!align) continue
      for (const cls of subjectClasses(rule[1])) out.set(cls, align)
    }
  }
  return out
}

/**
 * The classes on a selector's own element - its last compound - and none
 * of its context. `.poem hgroup p { text-align: center }` centres the
 * paragraphs in a poem's heading group, not the poem: reading every class
 * in the selector centred whole poems.
 */
function subjectClasses(selectorList: string): string[] {
  const out: string[] = []
  for (const selector of selectorList.split(',')) {
    const last = selector.trim().split(/[\s>+~]+/).pop() ?? ''
    for (const cls of last.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)) out.push(cls[1])
  }
  return out
}
