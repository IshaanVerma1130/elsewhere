import { describe, expect, it } from 'vitest'
import { engineForVoice, renditionProviderId, voiceCompute, voicesForBook } from '../engines'
import { localGenerateBlock } from '../kokoro-backend'

describe('voicesForBook', () => {
  it('keeps a book’s Kokoro voice in its list, so audio made before Kokoro was hidden still plays', () => {
    // Kokoro is no longer offered, but an update must never strand audio a
    // reader already made: a book narrated in af_heart still lists it
    // (listen only), and a book without one is offered Piper alone.
    expect(voicesForBook('af_heart').map((v) => v.id)).toContain('af_heart')
    expect(voicesForBook('af_heart').find((v) => v.id === 'af_heart')?.description).toMatch(/listen only/)
    expect(voicesForBook(null).some((v) => v.id === 'af_heart')).toBe(false)
  })

  // Voices whose training data does not allow commercial use were dropped
  // from the catalogue. Dropping Ryan from the list alone would have made it
  // an unknown id, read as Kokoro, so its audio was looked up under the
  // 'kokoro' key it was never stored by and every book narrated in it went
  // silent. It must stay a Piper voice, playable, never generated in again.
  it('keeps a retired Piper voice playable under its own rendition key, and not generable', () => {
    const ryan = 'en_US-ryan-medium'
    expect(voicesForBook(ryan).find((v) => v.id === ryan)?.description).toMatch(/listen only/)
    expect(voicesForBook(null).some((v) => v.id === ryan)).toBe(false)
    expect(engineForVoice(ryan)).toBe('piper')
    expect(renditionProviderId('kokoro', ryan)).toBe('piper')
    expect(localGenerateBlock({ engine: 'piper', retired: true })).toMatch(/retired/)
  })

  it('offers a German book only German voices, and keeps the English one it already has audio in', () => {
    // A German book must not be offered narrators who cannot pronounce it,
    // but a book narrated in Joe before this must still list Joe, so the
    // audio under his key stays reachable.
    const german = voicesForBook(null, 'de').map((v) => v.id)
    expect(german.length).toBeGreaterThan(0)
    expect(german.every((id) => id.startsWith('de_'))).toBe(true)
    expect(voicesForBook('en_US-joe-medium', 'de')[0].id).toBe('en_US-joe-medium')
    // No voice for the language (Danish is not cleared): everything is listed, not nothing.
    expect(voicesForBook(null, 'da').length).toBe(voicesForBook(null).length)
  })
})

// A Supertonic id is not a Piper id, so without its own branch in
// engineForVoice it would read as Kokoro: its audio would be stored and looked
// up under 'kokoro', Generate would refuse it as "Premium", and the picker
// would mark it CPU. The key is part of the audio compatibility contract.
describe('Supertonic voices', () => {
  const id = 'supertonic-m1'

  it('is its own engine and rendition key, offered in the picker, and generated on the GPU', () => {
    expect(engineForVoice(id)).toBe('supertonic')
    expect(renditionProviderId('kokoro', id)).toBe('supertonic')
    expect(voicesForBook(null).some((v) => v.id === id)).toBe(true)
    expect(voiceCompute(id)).toBe('gpu')
    expect(voiceCompute('en_US-ljspeech-medium')).toBe('cpu')
  })

  // Supertonic's ten voices speak English. Listed in a German book's picker
  // they would read German text in an English voice, the very choice the
  // language filter exists to remove.
  it('is offered for English and unknown-language books, not for a book in a language Piper covers', () => {
    expect(voicesForBook(null, 'en').some((v) => v.id === id)).toBe(true)
    expect(voicesForBook(null, null).some((v) => v.id === id)).toBe(true)
    expect(voicesForBook(null, 'de').some((v) => v.id === id)).toBe(false)
    expect(voicesForBook(id, 'de')[0].id).toBe(id)
  })

  it('is not generated where there is no WebGPU or on a phone, and Piper still is', () => {
    expect(localGenerateBlock({ engine: 'supertonic', webgpu: true })).toBeNull()
    expect(localGenerateBlock({ engine: 'supertonic', webgpu: false })).toMatch(/WebGPU/)
    expect(localGenerateBlock({ engine: 'supertonic', handheld: true })).toMatch(/graphics card/)
    expect(localGenerateBlock({ engine: 'piper', webgpu: false, handheld: true })).toBeNull()
  })
})

