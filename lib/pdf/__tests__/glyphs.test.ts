import { describe, expect, it } from 'vitest'
import { mendGlyphs, UNMAPPED } from '../glyphs'
import type { Paragraph } from '../layout'

const para = (text: string): Paragraph => ({ text, size: 10, spans: [{ text }] })

describe('ligatures the font has no character for', () => {
  it('reads each back from the words the book spells elsewhere, and leaves no stray glyph (Empire of the Sikhs: "figures" read "gures", "after" read "aer", "The" read "e")', () => {
    // The book never spells "after" or "figures" whole: every fi and ft is a
    // glyph, as a private-use character or as NUL. U+E062 is the Th that opens
    // The and That; the NUL is read word by word, from the common words.
    const Th = ''
    const prose = [`${Th}e authors wrote ${Th}at ${Th}ey knew`, `${Th}e ${Th}ing was ${Th}ere`, `${Th}en ${Th}e ${Th}ree went`, `${Th}ese ${Th}ings ${Th}ough`]
    const pages = [
      { paragraphs: [...prose, `the ${UNMAPPED}gures show that a${UNMAPPED}er the war, o${UNMAPPED}en`, `a stray ${UNMAPPED} on its own and one  left`].map(para) },
    ]
    mendGlyphs(pages)
    const [first, ...rest] = pages[0].paragraphs
    expect(first.text).toBe('The authors wrote That They knew')
    expect(pages[0].paragraphs[4].text).toBe('the figures show that after the war, often')
    expect(pages[0].paragraphs[4].spans[0].text).toBe('the figures show that after the war, often')
    // Nothing decides these, so the glyph goes, as every control character did.
    expect(rest[rest.length - 1].text).toBe('a stray  on its own and one  left')
  })
})
