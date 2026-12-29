/**
 * What a normalizer produced. A normalizer that can fail hands the input back
 * with `degraded` set, and the caller then does not store it: text written
 * after a failure would never be normalized again.
 */
export type NormalizeResult = {
  text: string
  /** True when `text` is the input passed straight back after a failure. */
  degraded: boolean
}

export interface TextNormalizer {
  id: string
  /**
   * Rewrites text for listening. Must never summarise or omit content —
   * callers enforce a length guardrail on the result.
   */
  normalize(
    text: string,
    context?: { previousSentence?: string },
  ): Promise<NormalizeResult>
}
