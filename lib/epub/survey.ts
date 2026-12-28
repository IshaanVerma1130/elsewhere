import { parse as parseHtml, HTMLElement } from 'node-html-parser'
import { RECOGNISED } from './html-to-text'
import { alignClassesFromCss, headingClassesFromCss, markClassesFromCss } from './css'

/**
 * Formatting a book uses and the reader may lose, read from its markup.
 *
 * Each feature is a tag, an epub:type, an ARIA role, or a CSS declaration
 * reached through a class or a style attribute, and is classed against what
 * the extractor recognises (RECOGNISED, built from its own sets):
 *
 * - `rendered`: given its own presentation.
 * - `structural`: a container whose words flow on, which is all it needs.
 * - `dropped`: removed with everything in it.
 * - `flattened`: kept as plain text, its formatting lost. The to-do list.
 * - `ignored`: an epub:type, role or declaration nothing reads. Often
 *   harmless (`chapter`, `bodymatter`), sometimes not (`pullquote`).
 *
 * Read only: nothing in a book is executed.
 */
export type Status = 'rendered' | 'structural' | 'dropped' | 'flattened' | 'ignored'
export type Feature = {
  kind: 'tag' | 'epub:type' | 'role' | 'style'
  name: string
  status: Status
  /** Elements carrying it. */
  count: number
  /** Characters of text inside them: how much reading it affects. */
  chars: number
  /** `size` ranks them: the outer HTML's length, or Infinity with no words in it. */
  samples: { file: string; html: string; size: number }[]
}

/** Declarations worth knowing a book uses; the rest is layout. */
const INTEREST: [RegExp, string][] = [
  [/font-variant\s*:\s*small-caps/i, 'font-variant: small-caps'],
  [/text-align\s*:\s*center/i, 'text-align: center'],
  [/text-align\s*:\s*right/i, 'text-align: right'],
  [/text-decoration[^;]*underline/i, 'text-decoration: underline'],
  [/text-decoration[^;]*line-through/i, 'text-decoration: line-through'],
  [/vertical-align\s*:\s*super/i, 'vertical-align: super'],
  [/vertical-align\s*:\s*sub/i, 'vertical-align: sub'],
  [/text-transform\s*:\s*uppercase/i, 'text-transform: uppercase'],
  [/float\s*:\s*(left|right)/i, 'float'],
  [/(^|;)\s*border(-left|-top|-bottom|-right)?\s*:/i, 'border'],
  [/background(-color)?\s*:/i, 'background'],
  [/margin-left\s*:\s*[1-9]/i, 'margin-left (indent)'],
  [/text-indent\s*:\s*-/i, 'text-indent: negative (hanging)'],
  [/font-family\s*:[^;]*mono/i, 'font-family: monospace'],
  [/font-weight\s*:\s*(bold|[6-9]00)/i, 'font-weight: bold'],
  [/font-style\s*:\s*italic/i, 'font-style: italic'],
  [/font-size\s*:\s*(1\.[3-9]|[2-9](\.\d+)?)em|font-size\s*:\s*(1[3-9]\d|[2-9]\d\d)%|font-size\s*:\s*(x+-)?large/i, 'font-size: large'],
  [/font-size\s*:\s*(0\.[0-8]\d*em|[1-8]\d%|small|x-small|smaller)/i, 'font-size: small'],
  [/color\s*:\s*(?!inherit|black|#000)/i, 'color'],
  [/letter-spacing\s*:/i, 'letter-spacing'],
  [/column-count\s*:|columns\s*:/i, 'columns'],
  [/white-space\s*:\s*pre/i, 'white-space: pre'],
]

/** The declarations a stylesheet gives each class. */
export function classDeclarations(stylesheets: string[]): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>()
  for (const css of stylesheets) {
    for (const m of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^}]*)\}/g)) {
      const found = INTEREST.filter(([re]) => re.test(m[2])).map(([, name]) => name)
      if (found.length === 0) continue
      for (const selector of m[1].split(',')) {
        // The subject only: in `.note p`, the declarations land on the p.
        const cls = selector.trim().match(/\.([\w-]+)[^\s>+~.]*$/)?.[1]
        if (!cls) continue
        const set = out.get(cls) ?? new Set()
        for (const f of found) set.add(f)
        out.set(cls, set)
      }
    }
  }
  return out
}

const SAMPLE_CHARS = 280
const NOT_CONTENT = new Set(['head', 'title', 'style', 'link', 'meta', 'base'])

/**
 * Surveys a book's documents. `stylesheets` is every CSS file in it.
 *
 * Counts what each document says, not what the extractor made of it: a tag
 * the reader flattens is reported even where its text came through intact,
 * because the point is the formatting that did not.
 */
export function surveyBook(docs: { file: string; html: string }[], stylesheets: string[]): Feature[] {
  const features = new Map<string, Feature>()
  const used = {
    classes: new Set([
      ...headingClassesFromCss(stylesheets).keys(),
      ...markClassesFromCss(stylesheets).keys(),
      ...alignClassesFromCss(stylesheets).keys(),
    ]),
  }
  const declarations = classDeclarations(stylesheets)

  const note = (kind: Feature['kind'], name: string, status: Status, el: HTMLElement, file: string) => {
    const key = `${kind}\u0000${name}`
    let f = features.get(key)
    if (!f) {
      f = { kind, name, status, count: 0, chars: 0, samples: [] }
      features.set(key, f)
    }
    const words = el.text.replace(/\s+/g, ' ').trim().length
    f.count += 1
    f.chars += words
    // The smallest examples with words in them, from different files: the
    // first match is as often a whole chapter's wrapper or an empty rule.
    const html = el.outerHTML.replace(/\s+/g, ' ')
    const sample = { file, html: html.slice(0, SAMPLE_CHARS), size: words > 0 ? html.length : Infinity }
    const same = f.samples.findIndex((x) => x.file === file)
    if (same >= 0) {
      if (sample.size < f.samples[same].size) f.samples[same] = sample
    } else if (f.samples.length < 2) {
      f.samples.push(sample)
    } else {
      const worst = f.samples[0].size >= f.samples[1].size ? 0 : 1
      if (sample.size < f.samples[worst].size) f.samples[worst] = sample
    }
  }

  for (const { file, html } of docs) {
    const root = parseHtml(html, { blockTextElements: { script: true, noscript: true, style: true } })
    const walk = (el: HTMLElement) => {
      for (const child of el.childNodes) {
        if (!(child instanceof HTMLElement) || !child.rawTagName) continue
        const tag = child.rawTagName.toLowerCase().replace(/^[\w-]+:/, '')
        // A document's head is never its content.
        if (NOT_CONTENT.has(tag)) continue
        const status: Status = RECOGNISED.skippedTags.has(tag)
          ? 'dropped'
          : RECOGNISED.rendered.has(tag)
            ? 'rendered'
            : RECOGNISED.structural.has(tag)
              ? 'structural'
              : 'flattened'
        note('tag', tag, status, child, file)

        for (const type of (child.getAttribute('epub:type') ?? '').split(/\s+/).filter(Boolean)) {
          note('epub:type', type, RECOGNISED.skippedTypes.has(type) ? 'dropped' : RECOGNISED.types.has(type) ? 'rendered' : 'ignored', child, file)
        }
        const role = child.getAttribute('role')
        if (role) note('role', role, /noteref|footnote|endnote|backlink/.test(role) ? 'rendered' : 'ignored', child, file)

        for (const cls of (child.getAttribute('class') ?? '').split(/\s+/)) {
          for (const d of declarations.get(cls) ?? []) note('style', d, used.classes.has(cls) ? 'rendered' : 'ignored', child, file)
        }
        const inline = child.getAttribute('style')
        if (inline) {
          for (const [re, name] of INTEREST) if (re.test(inline)) note('style', `${name} (inline)`, 'ignored', child, file)
        }

        // Inside a formula or a drawing, elements are the formula's own, and
        // a dropped element's insides were never reached.
        if (tag === 'math' || tag === 'svg' || status === 'dropped') continue
        walk(child)
      }
    }
    walk(root)
  }
  return [...features.values()]
}
