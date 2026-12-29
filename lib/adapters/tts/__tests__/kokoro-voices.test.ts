import { describe, it, expect } from 'vitest'
import { KOKORO_VOICES, DEFAULT_KOKORO_VOICE } from '../kokoro-voices'
import { engineForVoice } from '../engines'
import { DEFAULT_VOICE } from '../voices'

describe('KOKORO_VOICES', () => {
  it('lists all 28 voices', () => {
    expect(KOKORO_VOICES).toHaveLength(28)
  })

  it('has a unique, non-empty id for every voice', () => {
    const ids = KOKORO_VOICES.map((v) => v.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids.every((id) => id.length > 0)).toBe(true)
  })

  it('uses the library ids verbatim, including the language prefix', () => {
    const ids = KOKORO_VOICES.map((v) => v.id)
    expect(ids).toContain('af_heart')
    expect(ids).toContain('am_michael')
    expect(ids).toContain('bf_emma')
    expect(ids).toContain('bm_george')
    expect(ids.every((id) => /^(af|am|bf|bm)_[a-z]+$/.test(id))).toBe(true)
  })

  it('gives every voice a display name and a description', () => {
    for (const voice of KOKORO_VOICES) {
      expect(voice.name.length).toBeGreaterThan(0)
      expect(voice.description.length).toBeGreaterThan(0)
    }
  })

  it('defaults to a voice that exists in the catalogue', () => {
    expect(KOKORO_VOICES.some((v) => v.id === DEFAULT_KOKORO_VOICE)).toBe(true)
  })
})

// Renditions are keyed (chunkId, providerId, voiceId): a default no engine
// offers matches none of them, and a finished book reads "0 of 448".
describe('DEFAULT_VOICE', () => {
  it('is a voice a browser engine speaks', () => {
    expect(engineForVoice(DEFAULT_VOICE)).toBe('piper')
  })
})
