import { describe, it, expect } from 'vitest'
import { KOKORO_VOICES, DEFAULT_KOKORO_VOICE } from '../kokoro-voices'
import { DEFAULT_PIPER_VOICE } from '../piper-voices'
import { engineForVoice } from '../engines'
import { DEFAULT_GEMINI_VOICE, defaultVoiceForProvider } from '../voices'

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

// Pins finding 1 of the final whole-phase review: the default voice was
// hardcoded to Gemini's 'Kore' while ttsProviderId() had started returning
// 'kokoro', so the (chunkId, providerId, voiceId) join matched nothing and
// a fully generated book read "0 of 448" forever.
describe('defaultVoiceForProvider', () => {
  it('gives the browser deployment an offered voice, not a Gemini one', () => {
    // The browser deployment (TTS_PROVIDER=kokoro) is a Piper one, so its
    // default must be a Piper voice, not Gemini's. It is Ryan, now retired
    // (listen only) but still a Piper voice: the key old audio sits under.
    const voice = defaultVoiceForProvider('kokoro')
    expect(voice).toBe(DEFAULT_PIPER_VOICE)
    expect(voice).not.toBe(DEFAULT_GEMINI_VOICE)
    expect(engineForVoice(voice)).toBe('piper')
  })

  it('leaves every other provider on the Gemini default', () => {
    expect(defaultVoiceForProvider('gemini')).toBe(DEFAULT_GEMINI_VOICE)
    expect(defaultVoiceForProvider('mock')).toBe(DEFAULT_GEMINI_VOICE)
  })
})
