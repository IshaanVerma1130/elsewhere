/**
 * A book's own stylesheet, made safe to set inside the reading column.
 *
 * What a book's CSS is FOR in this reader is its structure: alignment,
 * indents, emphasis, small caps, relative spacing, lists, tables, verse and
 * drop caps. What it must never do is paint the page or set its type,
 * because the reader's theme and settings own those - a book that sets
 * `body { background: white; color: black }` would put a white page on a
 * dark theme. So colours, backgrounds, shadows, page-level font families
 * and absolute font sizes come out, and so does anything that reaches
 * outside the book (`url()`, `@import`, `@font-face`).
 *
 * Every selector is scoped under BOOK_SCOPE so nothing the book says can
 * touch the app around it; `html`, `body` and `:root` are mapped onto the
 * column and the section. `!important` is removed: the reader wraps this in
 * a cascade layer under its own overrides, and an important declaration in
 * a lower layer would beat them.
 *
 * A hand-rolled scanner rather than the browser's CSSOM because this runs
 * in tests and on any browser, and book CSS is simple: rules, @media,
 * @supports. Anything it cannot read it drops, which costs formatting and
 * nothing else.
 */

/** The reading column's class. Every book selector is scoped under it. */
export const BOOK_SCOPE = 'book-html'
/** The class each stored section (part) carries, standing in for its `<body>`. */
export const PART_CLASS = 'book-part'

/** Past this, a stylesheet is not prose formatting; the rest is dropped. */
const MAX_CSS_CHARS = 200_000

/** Properties that paint, or that the reader's theme owns outright. */
const DROP_ALWAYS = /^(color|background(-.*)?|box-shadow|text-shadow|filter|backdrop-filter|mix-blend-mode|opacity|caret-color|accent-color|outline-color|column-rule-color|text-decoration-color|text-emphasis-color|-webkit-text-fill-color|-webkit-text-stroke(-.*)?|fill|stroke|cursor|pointer-events|user-select|-webkit-user-select|position|z-index|top|right|bottom|left|inset(-.*)?|transform(-.*)?|transition(-.*)?|animation(-.*)?|content|quotes|zoom|src|unicode-range|page(-break-.*)?|break-(before|after)|orphans|widows|-epub-.*|-webkit-(hyphens|line-break)|adobe-.*|-adobe-.*)$/

/** On the page itself (html, body, :root) the reader owns all of this too. */
const DROP_ON_PAGE = /^(font(-family|-size)?|line-height|margin(-.*)?|padding(-.*)?|width|height|max-width|min-width|max-height|min-height|columns?(-.*)?|text-align|text-indent|hyphens|word-spacing|letter-spacing|writing-mode|direction)$/

/** A colour inside a shorthand (`border: 1px solid #000`). Removed so the border takes the ink. */
const COLOUR_TOKEN =
  /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([^)]*\)|\b(?:black|white|gr[ae]y|silver|red|maroon|purple|fuchsia|green|lime|olive|yellow|navy|blue|teal|aqua|orange|brown|pink|gold|transparent)\b/gi

/** Absolute lengths and keywords: a book that fixes its type in points has fixed the reader's. */
const ABSOLUTE_SIZE = /(?:-?\d*\.?\d+)(?:px|pt|pc|cm|mm|in|q|vw|vh|vmin|vmax)\b|\b(?:xx?-small|small|medium|x{0,3}-?large)\b|calc\(|var\(/i

/** A length in px or pt, for spacing that is converted rather than dropped. */
const PX_PT = /(-?\d*\.?\d+)(px|pt)\b/gi

/**
 * One declaration, kept, rewritten or dropped (null).
 *
 * `onPage` is true for rules on html/body/:root - the page, whose type,
 * measure and margins are the reader's.
 */
export function cleanDeclaration(property: string, value: string, onPage: boolean): string | null {
  const prop = property.trim().toLowerCase()
  let v = value.replace(/!\s*important/gi, '').trim()
  if (!prop || !v || prop.startsWith('--')) return null
  if (DROP_ALWAYS.test(prop)) return null
  if (onPage && DROP_ON_PAGE.test(prop)) return null
  if (/url\(|expression\(|javascript:/i.test(v)) return null

  if (prop === 'font-family') {
    // Only a code face survives: a listing set in monospace is structure,
    // a book face is the reader's choice to make.
    return /\bmonospace\b/i.test(v) ? 'font-family: monospace' : null
  }
  if (prop === 'font') return null
  // Justified body text is the reader's setting to make, not the book's;
  // centred and right-set blocks are the book's and stay.
  if (prop === 'text-align' && /^justify/i.test(v)) return null
  if (prop === 'font-size') {
    // Relative sizes are the book's hierarchy (a heading at 1.5em); fixed
    // ones would override the reader's size setting.
    if (ABSOLUTE_SIZE.test(v) || /rem\b/i.test(v)) return null
    return `font-size: ${v}`
  }
  if (prop === 'line-height') {
    if (/px|pt|pc|cm|mm|in\b/i.test(v)) return null
    return `line-height: ${v}`
  }
  if (/^(border|outline|text-decoration|column-rule|text-emphasis)(-(top|right|bottom|left|block|inline)(-(start|end))?)?$/.test(prop)) {
    v = v.replace(COLOUR_TOKEN, ' ').replace(/\s+/g, ' ').trim()
    if (!v) return null
    return `${prop}: ${v}`
  }
  if (/^border(-.*)?-color$/.test(prop)) return null
  if (/^(margin|padding|text-indent)(-.*)?$/.test(prop)) {
    // Spacing is structure, so a fixed amount is carried over in ems
    // (16px or 12pt to the em) instead of being lost.
    v = v.replace(PX_PT, (_, n: string, unit: string) => {
      const em = Number(n) / (unit.toLowerCase() === 'px' ? 16 : 12)
      return em === 0 ? '0' : `${Math.round(em * 1000) / 1000}em`
    })
    if (/vw|vh|calc\(|var\(/i.test(v)) return null
    return `${prop}: ${v}`
  }
  if (/^(width|max-width|min-width)$/.test(prop) && /vw|vh/i.test(v)) return null
  return `${prop}: ${v}`
}

/** A declaration list, cleaned: what a rule body or a `style` attribute holds. */
export function cleanDeclarations(body: string, onPage = false): string {
  const out: string[] = []
  for (const decl of splitTopLevel(body, ';')) {
    const colon = decl.indexOf(':')
    if (colon < 0) continue
    const kept = cleanDeclaration(decl.slice(0, colon), decl.slice(colon + 1), onPage)
    if (kept) out.push(kept)
  }
  return out.join('; ')
}

/** Splits on `sep` outside parentheses, brackets and strings. */
function splitTopLevel(text: string, sep: string): string[] {
  const parts: string[] = []
  let depth = 0
  let quote: string | null = null
  let from = 0
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i]
    if (quote) {
      if (c === '\\') i += 1
      else if (c === quote) quote = null
      continue
    }
    if (c === '"' || c === "'") quote = c
    else if (c === '(' || c === '[') depth += 1
    else if (c === ')' || c === ']') depth -= 1
    else if (c === sep && depth === 0) {
      parts.push(text.slice(from, i))
      from = i + 1
    }
  }
  parts.push(text.slice(from))
  return parts.map((p) => p.trim()).filter(Boolean)
}

const PAGE_SUBJECT = /^(?:html|body|:root)(?=$|[.#:[\s>+~])/i

/**
 * One selector, scoped. `body.calibre p` becomes `.book-html .book-part.calibre p`:
 * the section carries its body's classes (lib/book/clean.ts).
 * Returns the scoped selector and whether it addresses the page itself.
 */
export function scopeSelector(selector: string): { selector: string; onPage: boolean } | null {
  let s = selector.trim()
  if (!s || /^@|^from$|^to$|^\d+%$/.test(s)) return null
  // Already scoped: the reader cleans the stored sheet again, and cleaning
  // must not scope it twice.
  if (s === `.${BOOK_SCOPE}` || s.startsWith(`.${BOOK_SCOPE} `)) {
    const onPage = s === `.${BOOK_SCOPE}` || new RegExp(`^\\.${BOOK_SCOPE} \\.${PART_CLASS}[^\\s>+~]*$`).test(s)
    return { selector: s, onPage }
  }
  // Namespaces do not survive into the page: `[epub|type~=noteref]` names
  // the attribute the stored markup spells `epub:type`, and a namespaced
  // element selector names nothing at all.
  s = s.replace(/\[\s*epub\|/gi, '[epub\\:').replace(/\[\s*xml\|/gi, '[xml\\:')
  if (/\|/.test(s.replace(/\[[^\]]*\]/g, '').replace(/\\:/g, ''))) return null
  s = s.replace(/^html\s*(?=[\s>]|$)/i, '').trim()
  if (s.startsWith('>')) s = s.slice(1).trim()
  if (!s) return { selector: `.${BOOK_SCOPE}`, onPage: true }
  const page = PAGE_SUBJECT.exec(s)
  if (page) {
    const rest = s.slice(page[0].length)
    const isRoot = /^:root$/i.test(page[0]) || /^html$/i.test(page[0])
    const subject = isRoot ? `.${BOOK_SCOPE}` : `.${BOOK_SCOPE} .${PART_CLASS}`
    // `body.calibre` is the page; `body.calibre p` is an element on it.
    return { selector: `${subject}${rest}`, onPage: !/[\s>+~]/.test(rest) }
  }
  return { selector: `.${BOOK_SCOPE} ${s}`, onPage: false }
}

/** Finds the `}` that closes the block opening at `open` (the index of its `{`). */
function blockEnd(css: string, open: number): number {
  let depth = 0
  let quote: string | null = null
  for (let i = open; i < css.length; i += 1) {
    const c = css[i]
    if (quote) {
      if (c === '\\') i += 1
      else if (c === quote) quote = null
      continue
    }
    if (c === '"' || c === "'") quote = c
    else if (c === '{') depth += 1
    else if (c === '}') {
      depth -= 1
      if (depth === 0) return i
    }
  }
  return css.length
}

function cleanRules(css: string): string {
  const out: string[] = []
  let i = 0
  while (i < css.length) {
    const open = css.indexOf('{', i)
    const semi = css.indexOf(';', i)
    // A statement at-rule (`@import url(...);`, `@charset`) before the next block.
    if (semi >= 0 && (open < 0 || semi < open) && /^\s*@/.test(css.slice(i, semi))) {
      i = semi + 1
      continue
    }
    if (open < 0) break
    const prelude = css.slice(i, open).trim()
    const close = blockEnd(css, open)
    const body = css.slice(open + 1, close)
    i = close + 1
    if (prelude.startsWith('@')) {
      const name = /^@([\w-]+)/.exec(prelude)?.[1].toLowerCase()
      // Media and feature queries hold ordinary rules: keep them, cleaned.
      if (name === 'media' || name === 'supports') {
        if (/\bprint\b/i.test(prelude) && !/\bscreen\b|\ball\b/i.test(prelude)) continue
        const inner = cleanRules(body)
        if (inner) out.push(`${prelude} {\n${inner}\n}`)
      }
      // @font-face, @page, @keyframes, @namespace, @import...: reach outside the book or the page.
      continue
    }
    const scoped = splitTopLevel(prelude, ',')
      .map(scopeSelector)
      .filter((x): x is { selector: string; onPage: boolean } => x !== null)
    if (scoped.length === 0) continue
    // A list mixing the page with ordinary elements (`body, p`) is split, so
    // the page's half loses what the page may not set and the rest keeps it.
    for (const onPage of [true, false]) {
      const group = scoped.filter((s) => s.onPage === onPage)
      if (group.length === 0) continue
      const decls = cleanDeclarations(body, onPage)
      if (decls) out.push(`${group.map((s) => s.selector).join(', ')} { ${decls} }`)
    }
  }
  return out.join('\n')
}

/** Every stylesheet of a book, cleaned and scoped, as one sheet. */
export function cleanBookCss(sheets: string[]): string {
  const joined = sheets
    .map((s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/<!--|-->/g, ''))
    .join('\n')
    .slice(0, MAX_CSS_CHARS)
  return cleanRules(joined)
}
