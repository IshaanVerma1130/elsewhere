import { describe, it, expect } from 'vitest'
import { cleanupText, cleanupTextWithMap } from '../cleanup'

describe('cleanupText', () => {
  it('removes bracketed numeric citations', () => {
    expect(cleanupText('A claim [12] follows.')).toBe('A claim follows.')
  })

  it('removes multi-reference citations', () => {
    expect(cleanupText('A claim [3, 4] and [5-9] follow.')).toBe(
      'A claim and follow.',
    )
  })

  it('keeps bracketed prose', () => {
    expect(cleanupText('He [the author] wrote it.')).toBe(
      'He [the author] wrote it.',
    )
  })

  it('collapses the whitespace it leaves behind', () => {
    expect(cleanupText('A  claim   follows.')).toBe('A claim follows.')
  })

  it('preserves paragraph breaks', () => {
    expect(cleanupText('One.\n\nTwo.')).toBe('One.\n\nTwo.')
  })

  it('normalises three or more newlines to a paragraph break', () => {
    expect(cleanupText('One.\n\n\n\nTwo.')).toBe('One.\n\nTwo.')
  })

  it('repairs spacing left before punctuation', () => {
    expect(cleanupText('A claim [12].')).toBe('A claim.')
  })

  it('leaves web addresses in the text the reader sees', () => {
    // They used to be deleted here, which took a link the author wrote out
    // of the sentence entirely. Whether an address should be READ ALOUD is
    // a narration question and belongs to the normalizer, which says the
    // host and drops the path.
    expect(cleanupText('See https://example.com/a?b=1 for details.')).toBe(
      'See https://example.com/a?b=1 for details.',
    )
    expect(cleanupText('Chart by Stockcharts.com')).toBe('Chart by Stockcharts.com')
    expect(cleanupText('(see https://example.com)')).toBe('(see https://example.com)')
  })

  it('is idempotent on text containing a URL', () => {
    const s = 'See https://example.com. (see https://en.wikipedia.org/wiki/Foo_(bar))'
    expect(cleanupText(cleanupText(s))).toBe(cleanupText(s))
  })

  it('still removes citations sitting beside an address', () => {
    expect(cleanupText('See example.com [12].')).toBe('See example.com.')
  })
})

describe('cleanupTextWithMap', () => {
  it('reports where every character ended up', () => {
    const { text, map } = cleanupTextWithMap('Slippage [1] and commissions.')
    expect(text).toBe('Slippage and commissions.')
    // "and" begins at 13 before the citation is removed, at 9 after.
    expect(map[13]).toBe(9)
  })

  it('keeps a slice through the map pointing at the same words', () => {
    // This is the whole point: the book's structure is stored as offsets,
    // and cleaning without remapping shifted every block after the first
    // citation - words split mid-syllable, characters vanishing between
    // them.
    const raw = 'The Barriers to Success\n\nSlippage [1] and commissions make trading hard.'
    const { text, map } = cleanupTextWithMap(raw)
    const heading: [number, number] = [0, 23]
    const body: [number, number] = [25, raw.length]

    expect(raw.slice(...heading)).toBe('The Barriers to Success')
    expect(text.slice(map[heading[0]], map[heading[1]])).toBe('The Barriers to Success')
    expect(text.slice(map[body[0]], map[body[1]])).toBe(
      'Slippage and commissions make trading hard.',
    )
  })

  it('maps the very end of the text', () => {
    const raw = 'Done [7]'
    const { text, map } = cleanupTextWithMap(raw)
    expect(text.slice(0, map[raw.length])).toBe(text)
  })

  it('is idempotent, which is what lets both sides clean', () => {
    // The browser cleans so its offsets match; the server cleans again
    // because older clients send raw text. The second pass must change
    // nothing.
    const once = cleanupText('A  [3] b\n\n\nc  .  https://x.test/y done')
    expect(cleanupText(once)).toBe(once)
  })

  it('never lets an offset run past the cleaned text', () => {
    const raw = 'Short [111111] text'
    const { text, map } = cleanupTextWithMap(raw)
    expect(Math.max(...map)).toBeLessThanOrEqual(text.length)
  })
})
