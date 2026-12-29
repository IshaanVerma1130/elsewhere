import type { TtsProvider, Voice } from './types'

const SAMPLE_RATE = 24000
const MAX_CHARS = 5000
/** Rough narration pace, so mock durations resemble real ones. */
const SAMPLES_PER_CHAR = 900

/** Deterministic 32-bit hash, so identical text yields identical audio. */
function hash(text: string): number {
  let h = 2166136261
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

export class MockTtsProvider implements TtsProvider {
  readonly id = 'mock'
  readonly runsIn = 'both' as const
  readonly canPersist = true
  readonly limits = { maxChars: MAX_CHARS, rpm: null }

  async voices(): Promise<Voice[]> {
    return [
      { id: 'test', name: 'Test Voice', description: 'Deterministic test tone' },
      { id: 'test-alt', name: 'Alternate Test Voice', description: 'A second tone' },
    ]
  }

  async synthesize(
    text: string,
    voiceId: string,
    signal?: AbortSignal,
  ): Promise<{ pcm: Int16Array; sampleRate: number }> {
    if (!text.trim()) throw new Error('Cannot synthesize empty text')
    if (text.length > MAX_CHARS) {
      throw new Error(
        `Text too long for the mock provider: ${text.length} exceeds ${MAX_CHARS}`,
      )
    }

    const seed = hash(`${voiceId}:${text}`)
    const frequency = 200 + (seed % 300)
    const length = text.length * SAMPLES_PER_CHAR
    const pcm = new Int16Array(length)
    for (let i = 0; i < length; i += 1) {
      pcm[i] = Math.round(
        Math.sin((2 * Math.PI * frequency * i) / SAMPLE_RATE) * 8000,
      )
    }
    return { pcm, sampleRate: SAMPLE_RATE }
  }
}
