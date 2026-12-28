export type RuleKind =
  /** Spelled letter by letter: "EMA" -> "ee-em-eigh" */
  | 'initialism'
  /** Said as a word: "VWAP" -> "Vee-wap" */
  | 'spoken_acronym'
  /** Replaced by a phrase: "P&L" -> "P and L" */
  | 'expanded_phrase'
  /** A regex with capture groups: "20EMA" -> "20 ee-em-eigh" */
  | 'pattern_substitution'

interface BaseRule {
  readonly id: string
  readonly kind: RuleKind
  /**
   * Applied only to text the domain was detected in, never everywhere.
   *
   * Normalization is persisted once and a wrong rewrite is baked into the
   * book, so a rule whose match is also an ordinary thing outside the domain
   * ("TR", "L2", "ii", "1:30") has to wait for evidence that the passage is
   * about this domain before it fires.
   */
  readonly gated?: boolean
  /**
   * Counts as one piece of evidence that the passage is about this domain
   * even though it is gated itself. For shorthand that is distinctive but
   * too ambiguous to expand alone: one "s/l" is nothing, but "s/l" and "t/p"
   * in the same passage are a trade.
   */
  readonly signal?: boolean
}

export interface WordRule extends BaseRule {
  readonly kind: 'initialism' | 'spoken_acronym' | 'expanded_phrase'
  readonly match: string
  /** What the voice is given in place of `match`. */
  readonly spoken: string
  /** Defaults to true: acronyms are uppercase, and "ema" or "sma" are not them. */
  readonly caseSensitive?: boolean
  /** Also matches `match` + "s" and keeps the "s": "EMAs" -> "ee-em-eighs". */
  readonly plural?: boolean
}

export interface PatternRule extends BaseRule {
  readonly kind: 'pattern_substitution'
  readonly pattern: RegExp
  /** A literal, not a template: "$1" is not expanded. Use a function to use the groups. */
  readonly replacement: string | ((match: string, ...groups: string[]) => string)
}

export type NarrationRule = WordRule | PatternRule

export interface DomainProfile {
  readonly id: string
  readonly name: string
  readonly description: string
  /** Lowercase words or phrases that point at this domain without being its rules. */
  readonly keywords: readonly string[]
  readonly rules: readonly NarrationRule[]
}
