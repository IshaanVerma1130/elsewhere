import { describe, it, expect, afterEach } from 'vitest'
import { selectTtsKind, ttsProviderId, getAdapters, getFileStorage, __resetAdaptersForTest } from '../index'

const OLD = { ...process.env }
afterEach(() => {
  process.env = { ...OLD }
  __resetAdaptersForTest()
})

describe('file storage', () => {
  it('fails, naming the setting, when no directory is configured', () => {
    __resetAdaptersForTest()
    delete process.env.LOCAL_STORAGE_DIR
    expect(() => getFileStorage()).toThrow(/LOCAL_STORAGE_DIR/)
  })

  // A caller that reserved space via getFileStorage() and one that reads a
  // rendition via getAdapters().storage must be talking to the same files.
  it('is one instance whichever way it is asked for', () => {
    process.env.LOCAL_STORAGE_DIR = './storage'
    expect(getAdapters().storage).toBe(getFileStorage())
  })
})

describe('the voice provider', () => {
  it('is the browser unless a test asks for the mock, and anything else is refused by name', () => {
    expect(selectTtsKind({})).toBe('kokoro')
    expect(selectTtsKind({ TTS_PROVIDER: 'mock' })).toBe('mock')
    expect(() => selectTtsKind({ TTS_PROVIDER: 'espeak' })).toThrow(/TTS_PROVIDER.*espeak/)
  })

  it('files audio under the engine the voice belongs to', () => {
    expect(ttsProviderId({}, 'en_US-ljspeech-medium')).toBe('piper')
    expect(ttsProviderId({}, 'supertonic-m1')).toBe('supertonic')
  })
})
