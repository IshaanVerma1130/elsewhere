import { describe, it, expect } from 'vitest'
import { parsePrepareBody, parseVoiceBody, ValidationError } from '@/lib/api/validation'

describe('parsePrepareBody', () => {
  it('accepts a voice id', () => {
    expect(parsePrepareBody({ voiceId: 'af_heart' })).toEqual({ voiceId: 'af_heart' })
  })

  it('rejects a missing voice', () => {
    expect(() => parsePrepareBody({})).toThrow(ValidationError)
  })

  it('rejects a non-string voice', () => {
    expect(() => parsePrepareBody({ voiceId: 42 })).toThrow(ValidationError)
    expect(() => parsePrepareBody({ voiceId: ['af_heart'] })).toThrow(ValidationError)
  })

  it('rejects an empty or whitespace-only voice', () => {
    expect(() => parsePrepareBody({ voiceId: '' })).toThrow(ValidationError)
    expect(() => parsePrepareBody({ voiceId: '   ' })).toThrow(ValidationError)
  })

  it('rejects an absurdly long voice id', () => {
    expect(() => parsePrepareBody({ voiceId: 'a'.repeat(200) })).toThrow(ValidationError)
  })

  it('rejects a non-object body', () => {
    expect(() => parsePrepareBody(null)).toThrow(ValidationError)
    expect(() => parsePrepareBody('af_heart')).toThrow(ValidationError)
    expect(() => parsePrepareBody([])).toThrow(ValidationError)
  })

  // Pins finding 4 of the final whole-phase review. The voice id is half of
  // the (chunkId, providerId, voiceId) rendition key, and the upload route
  // trims while this parser did not - so "af_heart " prepared under one key
  // and stored under another, and every run missed the cache and
  // re-synthesized all 448 chunks. Verified this test fails (voiceId comes
  // back with its trailing space) when the trim is removed.
  it('trims the voice id, so prepare and upload agree on the rendition key', () => {
    expect(parsePrepareBody({ voiceId: 'af_heart ' })).toEqual({ voiceId: 'af_heart' })
    expect(parsePrepareBody({ voiceId: '  bm_george\n' })).toEqual({ voiceId: 'bm_george' })
  })

  it('agrees byte for byte with the parser the upload route uses', () => {
    for (const raw of ['af_heart ', ' af_heart', '  bm_george  ', 'Kore']) {
      expect(parsePrepareBody({ voiceId: raw })).toEqual(parseVoiceBody({ voiceId: raw }))
    }
  })

  it('rejects a whitespace-only voice the way the sibling parser does', () => {
    expect(() => parsePrepareBody({ voiceId: '   ' })).toThrow(ValidationError)
    expect(() => parseVoiceBody({ voiceId: '   ' })).toThrow(ValidationError)
  })
})
