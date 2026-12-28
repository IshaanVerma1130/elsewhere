import { GoogleGenAI } from '@google/genai'
import type { TextNormalizer, NormalizeResult } from './types'

export const DEFAULT_NORMALIZER_MODEL = 'gemini-2.5-flash'
const LENGTH_GUARD_RATIO = 0.7
const MAX_ATTEMPTS = 2

export const NORMALIZE_PROMPT = `You prepare book text to be read aloud by a narrator.

Rewrite the passage so it sounds natural when spoken:
- Expand abbreviations, Roman numerals, symbols, currency and dates into spoken words ("Ch. IV" becomes "Chapter Four", "$2.5M" becomes "two point five million dollars", "i.e." becomes "that is").
- Break run-on sentences into natural spoken clauses, and add commas or ellipses where a narrator would pause to breathe.
- Keep quoted dialogue and speaker tags reading conversationally.

Rules you must not break:
- Reproduce ALL of the content. Never summarise, shorten, or omit anything.
- Do not add commentary, headings, or explanation.
- Return only the rewritten passage.`

type GeminiLike = {
  models: { generateContent: (req: unknown) => Promise<unknown> }
}

export function passesLengthGuard(input: string, output: string): boolean {
  if (input.length === 0) return true
  return output.length >= input.length * LENGTH_GUARD_RATIO
}

function extractText(response: unknown): string | null {
  const parts = (
    response as { candidates?: { content?: { parts?: { text?: string }[] } }[] }
  )?.candidates?.[0]?.content?.parts
  if (!parts) return null
  const text = parts
    .map((p) => p?.text ?? '')
    .join('')
    .trim()
  return text.length > 0 ? text : null
}

export class GeminiNormalizer implements TextNormalizer {
  readonly id = 'gemini'

  private readonly client: GeminiLike
  private readonly model: string

  constructor(opts: { apiKey: string; model?: string; client?: GeminiLike }) {
    if (!opts.client && !opts.apiKey) {
      throw new Error('A Gemini API key is required for text normalization')
    }
    this.client =
      opts.client ?? (new GoogleGenAI({ apiKey: opts.apiKey }) as unknown as GeminiLike)
    this.model =
      opts.model ?? process.env.GEMINI_NORMALIZER_MODEL ?? DEFAULT_NORMALIZER_MODEL
  }

  async normalize(
    text: string,
    context?: { previousSentence?: string },
  ): Promise<NormalizeResult> {
    // Whitespace-only input is not a degradation: there was nothing to do.
    if (!text.trim()) return { text: text ? text : '', degraded: false }

    const preamble = context?.previousSentence
      ? `${NORMALIZE_PROMPT}\n\nThe previous passage ended with: "${context.previousSentence}" — carry the cadence across, but do NOT repeat it.`
      : NORMALIZE_PROMPT

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      try {
        const response = await this.client.models.generateContent({
          model: this.model,
          contents: [{ parts: [{ text: `${preamble}\n\nPassage:\n${text}` }] }],
        })
        const output = extractText(response)
        if (output && passesLengthGuard(text, output)) {
          return { text: output, degraded: false }
        }
      } catch {
        // Fall through: an un-prettified paragraph beats a missing one.
        break
      }
    }

    // Still the input, and still the right thing to hand back - but the
    // caller must be able to tell, so it does not persist this as a
    // successful Gemini normalization and then never revisit it.
    return { text, degraded: true }
  }
}
