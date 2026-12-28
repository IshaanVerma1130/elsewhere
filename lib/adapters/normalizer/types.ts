/**
 * What a normalizer actually produced.
 *
 * `degraded` exists because the failure mode here is silent by construction:
 * GeminiNormalizer catches everything and returns the input unchanged, which
 * is indistinguishable from a successful pass that had nothing to change. The
 * caller then wrote that raw text to `normalized_text` and stamped
 * `normalizer_id = 'gemini'` in the same statement - and the schema comment
 * for that column says it exists precisely so "a stretch of rules-normalized
 * chunks is indistinguishable from LLM-normalized ones and impossible to
 * target for a re-run". The stamp was lying on exactly the rows it was added
 * to identify. Worse, both call sites guard with `if (!normalized)`, so a
 * five-minute outage permanently un-normalized every chunk it touched.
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
