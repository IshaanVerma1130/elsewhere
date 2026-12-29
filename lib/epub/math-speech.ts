import { LETTER_MARK } from '@/lib/text/letter-name'
import { tagOf, type WEl, type WNode } from './html-to-text'

/**
 * What a formula says aloud, read from its structure.
 *
 * MathML says a formula is a fraction, a root, a power; its symbols in
 * reading order do not. Read that way the quadratic formula came out as
 * "x equals b plus or minus b two four a c two a": no fraction, no root,
 * no square, and the leading minus lost.
 *
 * Runs once, at upload (lib/book/clean.ts), and its words are stored on the
 * formula as `alttext`. The walk reads that attribute, at upload and again
 * in the reader, so the two agree on every offset whatever this file later
 * learns to say - and a book uploaded before it keeps the words its audio
 * was made from.
 *
 * Commas are the only punctuation it writes: a full stop would end the
 * sentence the formula sits in.
 */

const ELEMENT = 1

/** One thing in a row: an element, or an operator that has no element (an `mfenced` bracket). */
type Item = { el: WEl | null; op: string | null }

const GREEK: Record<string, string> = {
  α: 'alpha', β: 'beta', γ: 'gamma', δ: 'delta', ε: 'epsilon', ϵ: 'epsilon', ζ: 'zeta', η: 'eta',
  θ: 'theta', ϑ: 'theta', ι: 'iota', κ: 'kappa', λ: 'lambda', μ: 'mu', µ: 'mu', ν: 'nu', ξ: 'xi',
  ο: 'omicron', π: 'pi', ρ: 'rho', σ: 'sigma', ς: 'sigma', τ: 'tau', υ: 'upsilon', φ: 'phi', ϕ: 'phi',
  χ: 'chi', ψ: 'psi', ω: 'omega',
  Γ: 'capital gamma', Δ: 'delta', Θ: 'capital theta', Λ: 'capital lambda', Ξ: 'capital xi',
  Π: 'capital pi', Σ: 'capital sigma', Φ: 'capital phi', Ψ: 'capital psi', Ω: 'omega',
  ℏ: 'h bar', ℓ: 'l', '∞': 'infinity', '∅': 'the empty set', '∂': 'partial', '∇': 'del',
}

/** Named functions: what follows one is its argument, so "of" goes between. */
const FUNCTIONS: Record<string, string> = {
  sin: 'sine', cos: 'cosine', tan: 'tangent', sec: 'secant', csc: 'cosecant', cot: 'cotangent',
  arcsin: 'arc sine', arccos: 'arc cosine', arctan: 'arc tangent',
  sinh: 'hyperbolic sine', cosh: 'hyperbolic cosine', tanh: 'hyperbolic tangent',
  log: 'log', ln: 'natural log', lg: 'log', exp: 'the exponential', lim: 'the limit',
  max: 'the maximum', min: 'the minimum', sup: 'the supremum', inf: 'the infimum',
  det: 'the determinant', gcd: 'the greatest common divisor', lcm: 'the least common multiple',
  arg: 'the argument', dim: 'the dimension', ker: 'the kernel',
}

/** Operators that stand between two things, or before one. */
const OPERATORS: Record<string, string> = {
  '=': 'equals', '≠': 'is not equal to', '<': 'is less than', '>': 'is greater than',
  '≤': 'is less than or equal to', '≥': 'is greater than or equal to', '⩽': 'is less than or equal to',
  '⩾': 'is greater than or equal to', '≪': 'is much less than', '≫': 'is much greater than',
  '≈': 'is approximately', '≃': 'is approximately', '≅': 'is congruent to', '≡': 'is equivalent to',
  '∼': 'is similar to', '~': 'is similar to', '∝': 'is proportional to', '≔': 'is defined as', '≜': 'is defined as',
  '±': 'plus or minus', '∓': 'minus or plus', '×': 'times', '⋅': 'times', '·': 'times', '∗': 'times', '*': 'times',
  '÷': 'divided by', '/': 'over', '∕': 'over', '!': 'factorial', '%': 'percent',
  '→': 'goes to', '⟶': 'goes to', '←': 'comes from', '↦': 'maps to', '↔': 'if and only if',
  '⇒': 'implies', '⟹': 'implies', '⇐': 'is implied by', '⇔': 'if and only if', '⟺': 'if and only if',
  '∈': 'is in', '∉': 'is not in', '∋': 'contains', '⊂': 'is a subset of', '⊆': 'is a subset of',
  '⊃': 'is a superset of', '⊇': 'is a superset of', '∪': 'union', '∩': 'intersection', '∖': 'minus',
  '∀': 'for all', '∃': 'there exists', '∄': 'there does not exist', '¬': 'not', '∧': 'and', '∨': 'or',
  '⊕': 'direct sum', '⊗': 'tensor', '∘': 'composed with', '∴': 'therefore', '∵': 'because',
  '∣': 'divides', '∥': 'is parallel to', '⊥': 'is perpendicular to', '∠': 'angle', '△': 'triangle',
  '°': 'degrees', '′': 'prime', "'": 'prime', '″': 'double prime', '‴': 'triple prime',
  '…': 'and so on', '⋯': 'and so on', '⋮': 'and so on', '⋱': 'and so on',
  '√': 'the square root of', '∫': 'the integral of', '∬': 'the double integral of',
  '∭': 'the triple integral of', '∮': 'the contour integral of',
  '∑': 'the sum of', '∏': 'the product of', '⋃': 'the union of', '⋂': 'the intersection of',
  '[': 'open bracket', ']': 'close bracket', '{': 'open brace', '}': 'close brace',
  '⟨': 'open angle bracket', '⟩': 'close angle bracket', '⌊': 'the floor of', '⌋': '',
  '⌈': 'the ceiling of', '⌉': '', '‖': 'norm', ':': ',', ';': ',', ',': ',', '.': '',
  // Invisible operators: application is spoken where it is met, the rest are silent or "and" (2 1/2).
  '\u2061': '', '\u2062': '', '\u2063': '', '\u2064': 'and',
}

/** Operators that take limits: "the sum from i equals 1 to n of". */
const LARGE: Record<string, string> = {
  '∑': 'the sum', '∏': 'the product', '∫': 'the integral', '∬': 'the double integral',
  '∭': 'the triple integral', '∮': 'the contour integral', '⋃': 'the union', '⋂': 'the intersection',
  '⨁': 'the direct sum', lim: 'the limit', max: 'the maximum', min: 'the minimum',
  sup: 'the supremum', inf: 'the infimum',
}

/** A mark set over a letter: "x bar", "v hat". */
const ACCENTS: Record<string, string> = {
  '¯': 'bar', '‾': 'bar', '―': 'bar', _: 'bar', '-': 'bar', '−': 'bar', '^': 'hat', 'ˆ': 'hat', '̂': 'hat',
  '~': 'tilde', '˜': 'tilde', '∼': 'tilde', '˙': 'dot', '.': 'dot', '¨': 'double dot', '→': 'vector', '⃗': 'vector',
  '⇀': 'vector', 'ˇ': 'check',
}

const ORDINALS: Record<string, string> = {
  '2': 'square', '3': 'cube', '4': 'fourth', '5': 'fifth', '6': 'sixth', '7': 'seventh', '8': 'eighth', '9': 'ninth', '10': 'tenth',
}

const MINUS = /^[-−‐–]$/
/** Brackets read as a pair, and what closes each. */
const PAIRS: Record<string, string> = { '(': ')', '[': ']', '|': '|', '‖': '‖' }
/** Wrappers that group without meaning: their children read as part of the row they sit in. */
const TRANSPARENT = new Set(['mrow', 'mstyle', 'mpadded', 'merror', 'menclose', 'maction', 'semantics'])
const SILENT = new Set(['annotation', 'annotation-xml', 'mphantom', 'mspace', 'none', 'mprescripts', 'malignmark', 'maligngroup'])

const tag = (el: WNode | null): string => tagOf(el).replace(/^m:/, '')
const kids = (el: WEl): WEl[] => Array.from(el.childNodes).filter((c) => c.nodeType === ELEMENT) as WEl[]
/** A token's text as written: what an operator or an accent is looked up by. */
const rawOf = (el: WEl): string => (el.textContent ?? '').replace(/\s+/g, ' ').trim()
/** A letter's or a number's text. NFKC folds the mathematical alphabets (𝑥, 𝐱, ℝ) onto the letters they are. */
const textOf = (el: WEl): string => rawOf(el).normalize('NFKC')

/** The operator an item is, if it is one. */
function opOf(item: Item | undefined): string | null {
  if (!item) return null
  if (item.op !== null) return item.op
  return item.el && tag(item.el) === 'mo' ? rawOf(item.el) : null
}

/** The single token inside any number of wrappers, or null when there is more than one thing. */
function soleToken(el: WEl | undefined): WEl | null {
  let at = el
  while (at && TRANSPARENT.has(tag(at))) {
    const inner = kids(at).filter((k) => !SILENT.has(tag(k)))
    if (inner.length !== 1) return null
    at = inner[0]
  }
  return at && ['mi', 'mn', 'mtext', 'mo'].includes(tag(at)) ? at : null
}

/** Short enough to say without marking where it ends: a token, or two with no operator ("2 a"). */
function isBrief(el: WEl | undefined): boolean {
  if (!el) return true
  if (soleToken(el)) return true
  const row = itemsOf(TRANSPARENT.has(tag(el)) ? kids(el) : [el])
  return row.length <= 2 && row.every((i) => i.el !== null && ['mi', 'mn'].includes(tag(i.el)))
}

/** The name of a large operator or a named function, if the element is one. */
function largeOf(el: WEl | undefined): string | null {
  const token = soleToken(el)
  return token ? (LARGE[textOf(token)] ?? null) : null
}

function isFunction(el: WEl | null): boolean {
  if (!el) return false
  const name = tag(el)
  if (name === 'mi') return textOf(el) in FUNCTIONS
  // sin² x, log₂ x: the script sits on the function's name.
  if (name === 'msup' || name === 'msub') return isFunction(soleToken(kids(el)[0]))
  return false
}

function identifier(text: string): string {
  if (text in FUNCTIONS) return FUNCTIONS[text]
  // The one letter a voice reads as a word. See LETTER_MARK.
  if (text === 'a' || text === 'A') return text + LETTER_MARK
  return GREEK[text] ?? text
}

/** A row's elements as items, with wrappers opened up so a bracket and its partner sit in one list. */
function itemsOf(els: WEl[]): Item[] {
  const out: Item[] = []
  for (const el of els) {
    const name = tag(el)
    if (SILENT.has(name)) continue
    if (name === 'semantics') {
      out.push(...itemsOf(kids(el).slice(0, 1)))
    } else if (TRANSPARENT.has(name)) {
      out.push(...itemsOf(kids(el)))
    } else if (name === 'mfenced') {
      const seps = (el.getAttribute('separators') ?? ',').replace(/\s+/g, '')
      out.push({ el: null, op: el.getAttribute('open') ?? '(' })
      kids(el).forEach((kid, i) => {
        if (i > 0 && seps) out.push({ el: null, op: seps[Math.min(i - 1, seps.length - 1)] })
        out.push(...itemsOf([kid]))
      })
      out.push({ el: null, op: el.getAttribute('close') ?? ')' })
    } else {
      out.push({ el, op: null })
    }
  }
  return out
}

/** Where the bracket opened at `open` closes, or -1. */
function closing(items: Item[], open: number, opener: string, closer: string): number {
  let depth = 0
  for (let i = open + 1; i < items.length; i += 1) {
    const op = opOf(items[i])
    if (op === closer) {
      if (depth === 0) return i
      depth -= 1
    } else if (op === opener) depth += 1
  }
  return -1
}

/** `words`, closed with `end` when more of the row follows and the words are long enough to need it. */
function bounded(words: string, brief: boolean, last: boolean, end: string): string {
  return brief || last ? words : `${words}, ${end},`
}

function speakRow(items: Item[]): string {
  const out: string[] = []
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i]
    const op = opOf(item)
    const prev = opOf(items[i - 1])
    const last = i === items.length - 1

    if (op !== null) {
      // After a function's name, brackets hold its argument: "f of x".
      if (op === '\u2061') {
        if (opOf(items[i + 1]) !== '(') out.push('of')
        continue
      }
      if (op in PAIRS) {
        const end = closing(items, i, op, PAIRS[op])
        if (end > i) {
          const inner = items.slice(i + 1, end)
          const brief = inner.length <= 1
          const lastHere = end === items.length - 1
          const before = items[i - 1]?.el ?? null
          const named = before !== null && tag(before) === 'mi' && /^[fgh]$/i.test(textOf(before))
          const grid = inner.length === 1 && inner[0].el && tag(inner[0].el) === 'mtable' ? inner[0].el : null
          const words = grid ? table(grid, true) : speakRow(inner)
          if (grid) out.push(op === '|' ? `the determinant of ${words}` : words)
          else if (op === '|') out.push(bounded(`the absolute value of ${words}`, brief, lastHere, 'end absolute value'))
          else if (op === '‖') out.push(bounded(`the norm of ${words}`, brief, lastHere, 'end norm'))
          else if (op === '[') out.push(`open bracket ${words}, close bracket`)
          else if (prev === '\u2061' || isFunction(before) || named) out.push(`of ${words}${brief || lastHere ? '' : ','}`)
          else if (brief) out.push(words)
          else out.push(`open parenthesis ${words}, close parenthesis`)
          i = end
          continue
        }
      }
      // A brace with no partner opens a list of cases, which reads without it.
      if (op === '{' && closing(items, i, '{', '}') < 0) continue
      if (op === ')') { out.push('close parenthesis'); continue }
      if (op === '(') { out.push('open parenthesis'); continue }
      if (op === '|') { out.push('vertical bar'); continue }
      // A sign with nothing before it to subtract from is part of the number.
      const leading = i === 0 || (prev !== null && !/^[)\]}|!′″%]$/.test(prev) && prev !== '\u2062')
      if (MINUS.test(op)) { out.push(leading ? 'negative' : 'minus'); continue }
      if (op === '+') { out.push(leading ? 'positive' : 'plus'); continue }
      out.push(op in OPERATORS ? OPERATORS[op] : op in GREEK ? GREEK[op] : op)
      continue
    }

    const el = item.el as WEl
    out.push(speak(el, last))
    // "sine x" is "sine of x"; before a bracket the bracket says it.
    const next = items[i + 1]
    if (isFunction(el) && next && !['(', '\u2061'].includes(opOf(next) ?? '') && (opOf(next) === null || MINUS.test(opOf(next) as string))) out.push('of')
  }
  return tidy(out.join(' '))
}

function tidy(words: string): string {
  return words
    .replace(/\s+/g, ' ')
    .replace(/\s+,/g, ',')
    .replace(/,(\s*,)+/g, ',')
    .replace(/^[,\s]+|[,\s]+$/g, '')
}

/** A slot of a fraction, a root, a script: one element, read as a row of its own. */
const slot = (el: WEl | undefined): string => (el ? speakRow(itemsOf([el])) : '')

/** "from a to b", "over S", "as x approaches 0": the limits written under and over a large operator. */
function limits(name: string, under: WEl | undefined, over: WEl | undefined): string {
  const low = slot(under)
  const high = slot(over)
  if (name === 'the limit') return `the limit as ${low.replace(/\bgoes to\b/g, 'approaches')} of`
  if (low && high) return `${name} from ${low} to ${high} of`
  if (low) return `${name} over ${low} of`
  return `${name} of`
}

function power(base: WEl | undefined, exponent: WEl | undefined, last: boolean, spokenBase = slot(base)): string {
  const token = soleToken(exponent)
  const exp = token ? textOf(token) : ''
  const whole = isBrief(base) || tag(base ?? null) === 'msub' ? spokenBase : `${spokenBase},`
  if (exp === '2') return `${whole} squared`
  if (exp === '3') return `${whole} cubed`
  if (/^[′'″‴*∗°†]+$/.test(exp)) {
    const mark: Record<string, string> = { '′': 'prime', "'": 'prime', '″': 'double prime', '‴': 'triple prime', '*': 'star', '∗': 'star', '°': 'degrees', '†': 'dagger' }
    return `${spokenBase} ${exp.split('').map((c) => mark[c]).join(' ')}`
  }
  return bounded(`${whole} to the power of ${slot(exponent)}`, isBrief(exponent), last, 'end exponent')
}

function table(el: WEl, fenced: boolean): string {
  const rows = kids(el)
    .filter((r) => ['mtr', 'mlabeledtr'].includes(tag(r)))
    .map((r) => kids(r).filter((c) => tag(c) === 'mtd').map((c) => slot(c)))
  // Outside brackets, a table is layout: equations set under one another, or the cases after a brace.
  if (!fenced) return rows.map((cells) => cells.filter(Boolean).join(' ')).filter(Boolean).join(', ')
  const columns = Math.max(0, ...rows.map((r) => r.length))
  if (columns === 1) return `the column vector ${rows.map((r) => r[0]).join(', ')}, end vector`
  const body = rows.map((cells, i) => `row ${i + 1}, ${cells.join(', ')}`).join(', ')
  return `the ${rows.length} by ${columns} matrix, ${body}, end matrix`
}

/** One element. `last`: nothing follows it in its row, so nothing needs telling where it ends. */
function speak(el: WEl, last: boolean): string {
  const name = tag(el)
  const [a, b, c] = kids(el)
  switch (name) {
    case 'mi': return identifier(textOf(el))
    case 'mn':
    case 'mtext':
    case 'ms': return textOf(el)
    case 'mfrac': {
      if (/^0(\.0+)?[a-z%]*$/.test(el.getAttribute('linethickness') ?? '')) return `${slot(a)} choose ${slot(b)}`
      if (isBrief(a) && isBrief(b)) return `${slot(a)} over ${slot(b)}`
      return bounded(`the fraction with numerator ${slot(a)}, and denominator ${slot(b)}`, false, last, 'end fraction')
    }
    case 'msqrt': {
      const inner = itemsOf(kids(el))
      return bounded(`the square root of ${speakRow(inner)}`, inner.length <= 1, last, 'end root')
    }
    case 'mroot': {
      const index = soleToken(b) ? textOf(soleToken(b) as WEl) : ''
      const nth = ORDINALS[index] ?? (index ? `${identifier(index)}-th` : `${slot(b)},`)
      return bounded(`the ${nth} root of ${slot(a)}`, isBrief(a), last, 'end root')
    }
    case 'msup': return power(a, b, last)
    case 'msub': {
      const base = soleToken(a)
      if (base && ['log', 'lg'].includes(textOf(base))) return `log base ${slot(b)}`
      const large = largeOf(a)
      if (large) return limits(large, b, undefined)
      return `${slot(a)} sub ${slot(b)}`
    }
    case 'msubsup': {
      const large = largeOf(a)
      if (large) return limits(large, b, c)
      return power(a, c, last, `${slot(a)} sub ${slot(b)}`)
    }
    case 'munder': {
      const large = largeOf(a)
      if (large) return limits(large, b, undefined)
      // A brace or a bar drawn under an expression says nothing.
      return soleToken(b) && tag(soleToken(b)) === 'mo' ? slot(a) : `${slot(a)}, with ${slot(b)} below,`
    }
    case 'mover': {
      const large = largeOf(a)
      if (large) return `${large} to ${slot(b)} of`
      const mark = soleToken(b)
      const accent = mark ? ACCENTS[rawOf(mark)] : undefined
      if (accent === 'vector') return `vector ${slot(a)}`
      if (accent) return `${slot(a)} ${accent}`
      return mark && tag(mark) === 'mo' ? slot(a) : `${slot(a)}, with ${slot(b)} above,`
    }
    case 'munderover': {
      const large = largeOf(a)
      return large ? limits(large, b, c) : `${slot(a)}, from ${slot(b)} to ${slot(c)},`
    }
    case 'mmultiscripts': {
      const scripts = kids(el).slice(1)
      const split = scripts.findIndex((k) => tag(k) === 'mprescripts')
      const pairs = (list: WEl[], low: string, high: string): string[] =>
        list.flatMap((k, i) => (tag(k) === 'none' ? [] : [`${i % 2 === 0 ? low : high} ${slot(k)}`]))
      const after = split < 0 ? scripts : scripts.slice(0, split)
      const before = split < 0 ? [] : scripts.slice(split + 1)
      return [...pairs(before, 'pre-subscript', 'pre-superscript'), slot(a), ...pairs(after, 'sub', 'super')].join(' ')
    }
    case 'mtable': return table(el, false)
    default: return speakRow(itemsOf(kids(el)))
  }
}

/** The formula in words, or '' when its markup holds nothing to say. */
export function speakMath(math: WEl): string {
  return speakRow(itemsOf(kids(math)))
}
