import { describe, it, expect, vi } from 'vitest'
import { GeminiNormalizer, passesLengthGuard, NORMALIZE_PROMPT } from '../gemini'

const textResponse = (text: string) => ({
  candidates: [{ content: { parts: [{ text }] } }],
})

function fakeClient(...responses: string[]) {
  const generateContent = vi.fn()
  for (const r of responses) generateContent.mockResolvedValueOnce(textResponse(r))
  return { models: { generateContent } }
}

const INPUT = 'The quick brown fox jumps over the lazy dog. It did so twice.'

describe('passesLengthGuard', () => {
  it('accepts output at or above 70% of input length', () => {
    expect(passesLengthGuard('x'.repeat(100), 'y'.repeat(70))).toBe(true)
    expect(passesLengthGuard('x'.repeat(100), 'y'.repeat(200))).toBe(true)
  })

  it('rejects output below 70%', () => {
    expect(passesLengthGuard('x'.repeat(100), 'y'.repeat(69))).toBe(false)
    expect(passesLengthGuard('x'.repeat(100), '')).toBe(false)
  })

  it('accepts anything for empty input', () => {
    expect(passesLengthGuard('', '')).toBe(true)
  })
})

describe('GeminiNormalizer', () => {
  it('identifies itself', () => {
    const n = new GeminiNormalizer({ apiKey: 'k', client: fakeClient('out') })
    expect(n.id).toBe('gemini')
  })

  it('returns the model output when it passes the guard', async () => {
    const good = `${INPUT} Slightly longer.`
    const n = new GeminiNormalizer({ apiKey: 'k', client: fakeClient(good) })
    expect((await n.normalize(INPUT)).text).toBe(good)
  })

  it('sends the normalization prompt and the text', async () => {
    const client = fakeClient(INPUT)
    const n = new GeminiNormalizer({ apiKey: 'k', client })
    await n.normalize(INPUT)
    const sent = JSON.stringify(client.models.generateContent.mock.calls[0][0])
    expect(sent).toContain(NORMALIZE_PROMPT.slice(0, 40))
    expect(sent).toContain('quick brown fox')
  })

  it('includes the previous sentence as context when given', async () => {
    const client = fakeClient(INPUT)
    const n = new GeminiNormalizer({ apiKey: 'k', client })
    await n.normalize(INPUT, { previousSentence: 'A prior sentence.' })
    expect(JSON.stringify(client.models.generateContent.mock.calls[0][0])).toContain(
      'A prior sentence.',
    )
  })

  it('retries once when the first response is too short', async () => {
    const client = fakeClient('too short', INPUT)
    const n = new GeminiNormalizer({ apiKey: 'k', client })
    expect((await n.normalize(INPUT)).text).toBe(INPUT)
    expect(client.models.generateContent).toHaveBeenCalledTimes(2)
  })

  it('falls back to the raw text after two short responses', async () => {
    const client = fakeClient('short', 'also short')
    const n = new GeminiNormalizer({ apiKey: 'k', client })
    expect((await n.normalize(INPUT)).text).toBe(INPUT)
    expect(client.models.generateContent).toHaveBeenCalledTimes(2)
  })

  it('falls back to the raw text when the API fails', async () => {
    const client = { models: { generateContent: vi.fn().mockRejectedValue(new Error('boom')) } }
    const n = new GeminiNormalizer({ apiKey: 'k', client })
    expect((await n.normalize(INPUT)).text).toBe(INPUT)
  })

  it('falls back when the response carries no text', async () => {
    const client = { models: { generateContent: vi.fn().mockResolvedValue({ candidates: [] }) } }
    const n = new GeminiNormalizer({ apiKey: 'k', client })
    expect((await n.normalize(INPUT)).text).toBe(INPUT)
  })

  it('returns empty for empty input without calling the API', async () => {
    const client = fakeClient('x')
    const n = new GeminiNormalizer({ apiKey: 'k', client })
    expect((await n.normalize('')).text).toBe('')
    expect(client.models.generateContent).not.toHaveBeenCalled()
  })

  it('requires an API key', () => {
    expect(() => new GeminiNormalizer({ apiKey: '' })).toThrow(/api key/i)
  })
})

describe('GeminiNormalizer reporting that it fell back', () => {
  // The failure was silent by construction: catch-everything, return the
  // input, and the caller cannot tell that apart from a successful pass with
  // nothing to change. It then persisted that raw text stamped
  // `normalizerId: 'gemini'` — lying in the exact column the schema adds to
  // identify degraded rows.
  it('reports degraded when the model throws', async () => {
    const client = {
      models: {
        generateContent: async () => {
          throw new Error('503')
        },
      },
    }
    const n = new GeminiNormalizer({ apiKey: 'k', client: client as never })
    const out = await n.normalize(INPUT)
    expect(out.text).toBe(INPUT)
    expect(out.degraded).toBe(true)
  })

  it('reports degraded when the output fails the length guard', async () => {
    // A summarised answer is a failure that returns a perfectly valid string.
    const n = new GeminiNormalizer({ apiKey: 'k', client: fakeClient('too short') })
    const out = await n.normalize(INPUT)
    expect(out.text).toBe(INPUT)
    expect(out.degraded).toBe(true)
  })

  it('does not report degraded on a successful pass', async () => {
    const good = `${INPUT} and then some more text to clear the guard.`
    const out = await new GeminiNormalizer({ apiKey: 'k', client: fakeClient(good) }).normalize(
      INPUT,
    )
    expect(out.degraded).toBe(false)
  })

  it('does not call empty input a degradation', async () => {
    const n = new GeminiNormalizer({ apiKey: 'k', client: fakeClient('x') })
    expect((await n.normalize('')).degraded).toBe(false)
  })
})
