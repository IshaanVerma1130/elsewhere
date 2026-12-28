import { describe, it, expect } from 'vitest'
import { DEFAULT_READING, parseReadingSettings, parseReadingUpdate, readingVars } from '../reading-settings'
import { ValidationError } from '@/lib/api/validation'

describe('reading settings from a request', () => {
  it('reads a missing word highlight as on, but a save leaves it unchanged', () => {
    // A client from before the word underline existed sends three fields.
    // Reading the absence as off would switch the feature off for everyone;
    // and a SAVE that turned it into "on" would let a stale tab overwrite a
    // saved "off" the first time it changed the type size.
    const old = { size: 'large', face: 'hyperlegible', leading: 'loose' }
    expect(parseReadingSettings(old)).toEqual({ ...old, wordHighlight: true, margins: 'standard', justify: false, bold: false })
    expect(parseReadingUpdate(old).wordHighlight).toBeUndefined()
    expect(
      parseReadingSettings({ size: 'large', face: 'hyperlegible', leading: 'loose', wordHighlight: false }).wordHighlight,
    ).toBe(false)
  })

  it('rejects anything it does not know', () => {
    // These become CSS values on the reader. An unchecked string here is a
    // way to write arbitrary CSS into somebody's page.
    expect(() => parseReadingSettings({ size: '9rem', face: 'literata', leading: 'standard' })).toThrow(ValidationError)
    expect(() => parseReadingSettings({ size: 'large', face: 'comic-sans', leading: 'standard' })).toThrow(ValidationError)
    expect(() => parseReadingSettings(null)).toThrow(ValidationError)
  })
})

describe('margins, justify and bold', () => {
  // A tab opened before these existed sends only the old four fields. Its
  // save must leave them as stored, not reset them to the defaults.
  it('a save from a tab that predates margins, justify and bold leaves them as stored', () => {
    const old = { size: 'large', face: 'literata', leading: 'standard', wordHighlight: true }
    const u = parseReadingUpdate(old)
    expect(u.margins).toBeUndefined()
    expect(u.justify).toBeUndefined()
    expect(u.bold).toBeUndefined()
    // Reading the same row back fills the defaults.
    expect(parseReadingSettings(old)).toMatchObject({ margins: 'standard', justify: false, bold: false })
  })

  it('accepts the new faces and spacing, and still refuses what it does not know', () => {
    expect(parseReadingUpdate({ size: 'small', face: 'source-serif', leading: 'tight', margins: 'wide' }).margins).toBe('wide')
    expect(() => parseReadingUpdate({ size: 'small', face: 'literata', leading: 'standard', margins: '200ch' })).toThrow(ValidationError)
    expect(() => parseReadingUpdate({ size: 'small', face: 'literata', leading: 'standard', justify: 'yes' })).toThrow(ValidationError)
  })

  it('turns the settings into the reader’s CSS', () => {
    const v = readingVars({ ...DEFAULT_READING, margins: 'wide', justify: true, bold: true, face: 'archivo' })
    expect(v['--reading-measure']).toBe('60ch')
    expect(v['--reading-align']).toBe('justify')
    expect(v['--reading-weight']).toBe('500')
    expect(v['--reading-face']).toContain('--font-archivo')
  })
})
