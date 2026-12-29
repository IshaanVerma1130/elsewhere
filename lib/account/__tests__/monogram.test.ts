import { describe, it, expect } from 'vitest'
import { monogram, bookplateCloth } from '../monogram'
import { CLOTHS, ON_BRIGHT, ON_DEEP } from '@/lib/cloth/swatches'

/** WCAG relative luminance and contrast ratio of two #rrggbb colours. */
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const ratio = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

describe('the bookplate monogram', () => {
  const email = 'someone@example.com'

  it('takes the first letter of the first and last words', () => {
    expect(monogram('Ada Lovelace', email)).toBe('AL')
    expect(monogram('Ada King Lovelace', email)).toBe('AL')
    expect(monogram('Cher', email)).toBe('C')
  })

  it('skips leading characters that are not letters or numbers', () => {
    // A name with an emoji in front used to be a plate with an emoji on it,
    // which the plate's font cannot draw.
    expect(monogram('🎧 Sam Lee', email)).toBe('SL')
  })

  it('stands a Han initial alone, and composes a decomposed accent before reading it', () => {
    // 李 is a whole syllable drawn as wide as two Latin capitals, and the
    // pair would not fit the rule. And "Ü" typed as U plus a combining
    // diaeresis is two code points: read without composing it, the plate
    // said U and dropped the accent.
    expect(monogram('李 小龍', email)).toBe('李')
    expect(monogram('U\u0308nal O\u0308z', email)).toBe('\u00dc\u00d6')
  })

  it('falls back to the email when there is no name to read', () => {
    expect(monogram(null, 'zed@x.com')).toBe('Z')
    expect(monogram('  ', '9lives@x.com')).toBe('9')
  })
})

describe('the bookplate cloth', () => {
  it('is the same cloth every time for one account, and always one the cream ink reads on', () => {
    // A plate that changed colour between visits would look like a
    // different account; and the ink on it is fixed (ON_DEEP), so a cloth
    // it reads worse on than the dark ink must never be chosen.
    for (let n = 0; n < 200; n++) {
      const id = `user-${n}-${(n * 7919).toString(16)}`
      const cloth = bookplateCloth(id)
      expect(bookplateCloth(id)).toBe(cloth)
      const deep = CLOTHS[cloth].deep
      expect(ratio(ON_DEEP, deep)).toBeGreaterThan(ratio(ON_BRIGHT, deep))
    }
  })
})
