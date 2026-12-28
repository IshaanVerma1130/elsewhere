/** Past this, colouring costs more than it gives; the listing is shown plain. */
export const MAX_HIGHLIGHT_CHARS = 20_000

/**
 * Guessing a language from a few lines mislabels it (a two-line Julia loop
 * comes back as CSS), and wrong colour is worse than none. The score grows
 * with the evidence, so a listing with no named language is coloured only
 * when the guess scored at least this.
 */
const MIN_RELEVANCE = 5

export type Hljs = typeof import('highlight.js/lib/common').default

let loading: Promise<Hljs> | null = null
/** Loaded once, and only by a page that has a listing on it. */
export function loadHighlighter(): Promise<Hljs> {
  loading ??= import('highlight.js/lib/common').then((m) => m.default)
  return loading
}

/** The language a listing names (`language-x` / `lang-x` on its <pre> or <code>). */
export function namedLanguage(...classes: (string | null | undefined)[]): string | undefined {
  return /(?:^|\s)(?:language|lang)-([\w+#.-]{1,32})/i.exec(classes.join(' '))?.[1].toLowerCase()
}

/** What writing does not use and a program nearly always does. */
const CODE_SIGNS = /[{}=<>|\\^@#$_]|\w\(\w*[),'"]|\/\/|\/\*|->|::|&&/
/** A line that stops the way a sentence or a line of verse does. */
const SENTENCE_END = /[,.;:!?—'"’”)]$/

/**
 * True when a <pre> holds writing, not a program: books (Project Gutenberg's
 * above all) set their poems and letters in it for the line breaks alone.
 * Wrong this way round is worse - a listing set as prose loses its
 * alignment - so it takes evidence of writing as well as no sign of code.
 */
export function isVerse(text: string, lang?: string): boolean {
  if (lang || CODE_SIGNS.test(text)) return false
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean)
  if (lines.length === 0) return false
  // Gaps inside several lines are columns, which only monospace keeps.
  if (lines.filter((l) => /\S {3,}\S/.test(l)).length > 1) return false
  // A printer's quotes, or lines punctuated like sentences.
  return /[‘’“”]/.test(text) || lines.filter((l) => SENTENCE_END.test(l)).length * 2 >= lines.length
}

/**
 * highlight.js markup for a listing: its text unchanged, only wrapped in
 * token spans. Null when it should stay plain (too large, or a guess too
 * weak to trust). hljs escapes the source itself, so the result is safe to set.
 */
export function colourise(hljs: Hljs, code: string, lang?: string): string | null {
  if (code.length > MAX_HIGHLIGHT_CHARS) return null
  if (lang && hljs.getLanguage(lang)) return hljs.highlight(code, { language: lang }).value
  const guess = hljs.highlightAuto(code)
  return guess.language && guess.relevance >= MIN_RELEVANCE ? guess.value : null
}
