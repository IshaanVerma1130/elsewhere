import { describe, it, expect } from 'vitest'
import { parseVoiceBody, parseApiKeyBody, ValidationError } from '@/lib/api/validation'

describe('parseVoiceBody', () => {
  it('accepts a voice id', () => {
    expect(parseVoiceBody({ voiceId: 'Kore' })).toEqual({ voiceId: 'Kore' })
  })

  it('rejects a missing or empty voice', () => {
    expect(() => parseVoiceBody({})).toThrow(ValidationError)
    expect(() => parseVoiceBody({ voiceId: '' })).toThrow(ValidationError)
  })

  it('rejects a non-string voice', () => {
    expect(() => parseVoiceBody({ voiceId: 7 })).toThrow(ValidationError)
  })

  it('rejects an over-long voice id', () => {
    expect(() => parseVoiceBody({ voiceId: 'x'.repeat(200) })).toThrow(ValidationError)
  })
})

describe('parseApiKeyBody', () => {
  it('accepts a key', () => {
    expect(parseApiKeyBody({ key: 'AIzaSy-example' })).toEqual({ key: 'AIzaSy-example' })
  })

  it('accepts null to clear the key', () => {
    expect(parseApiKeyBody({ key: null })).toEqual({ key: null })
    expect(parseApiKeyBody({ key: '' })).toEqual({ key: null })
  })

  it('rejects a non-string key', () => {
    expect(() => parseApiKeyBody({ key: 42 })).toThrow(ValidationError)
  })

  it('rejects an absurdly long key', () => {
    expect(() => parseApiKeyBody({ key: 'x'.repeat(1000) })).toThrow(ValidationError)
  })
})
