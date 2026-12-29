import type { MappedText } from '@/lib/adapters/normalizer/mapped-text'
import { DOMAINS } from './registry'
import type { DomainProfile, NarrationRule } from './types'

/** Distinct signals a passage needs before its domain's gated rules apply. */
const DETECTION_THRESHOLD = 2

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

const compiled = new WeakMap<NarrationRule, RegExp>()

/**
 * The regex for a rule. A word rule is bounded by "not a word character"
 * rather than \b, because \b needs a word character beside it and "+DI",
 * "%K", "P&L" and "b/e" begin or end on symbols.
 */
function ruleRegex(rule: NarrationRule): RegExp {
  let re = compiled.get(rule)
  if (!re) {
    re =
      rule.kind === 'pattern_substitution'
        ? rule.pattern
        : new RegExp(
            `(?<!\\w)${escapeRegex(rule.match)}${rule.plural ? '(s?)' : ''}(?!\\w)`,
            rule.caseSensitive === false ? 'gi' : 'g',
          )
    compiled.set(rule, re)
  }
  return re
}

/**
 * Whether a passage is about this domain.
 *
 * Counts distinct pieces of evidence: the domain's keywords, and the rules
 * that are safe everywhere (an "EMA" is evidence, a "TR" is not), and
 * gated rules marked `signal` ("s/l" is not safe alone, but is evidence). One stray
 * "bullish" in a novel is not enough; the threshold is two.
 */
export function detectDomains(text: string): DomainProfile[] {
  return DOMAINS.filter((domain) => {
    let signals = 0
    for (const keyword of domain.keywords) {
      if (new RegExp(`(?<!\\w)${escapeRegex(keyword)}(?!\\w)`, 'i').test(text)) signals += 1
      if (signals >= DETECTION_THRESHOLD) return true
    }
    for (const rule of domain.rules) {
      if (rule.gated && !rule.signal) continue
      if (text.search(ruleRegex(rule)) !== -1) signals += 1
      if (signals >= DETECTION_THRESHOLD) return true
    }
    return false
  })
}

/**
 * Speaks a domain's shorthand the way someone in the field would.
 *
 * Rules that cannot be mistaken for anything else apply to every passage;
 * `gated` rules apply only where `detectDomains` finds the domain. Detection
 * reads the passage itself and nothing else, so the same raw text always
 * normalizes the same way - which is what lets the pipeline re-run the rules
 * to rebuild the read-along map for text it normalized earlier.
 *
 * Edits go through MappedText, so the text on the page and the highlighted
 * word stay tied to the original characters while the voice is given
 * something longer.
 */
export function applyDomains(m: MappedText): MappedText {
  const active = new Set(detectDomains(m.text))
  for (const domain of DOMAINS) {
    for (const rule of domain.rules) {
      if (rule.gated && !active.has(domain)) continue
      m.replace(ruleRegex(rule), (match: string, ...args: unknown[]) => {
        const groups = args.slice(0, -2) as string[]
        let spoken: string
        if (rule.kind === 'pattern_substitution') {
          spoken = typeof rule.replacement === 'function' ? rule.replacement(match, ...groups) : rule.replacement
        } else {
          spoken = rule.spoken + (rule.plural && groups[0] ? groups[0] : '')
        }
        return spoken
      })
    }
  }
  return m
}
