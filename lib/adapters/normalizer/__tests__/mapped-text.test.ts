import { describe, it, expect } from 'vitest'
import { normalizeRulesWithMap, toRawRange } from '../mapped-text'

describe('normalizeRulesWithMap', () => {
  it('maps untouched words exactly and a rewrite back to the whole raw span it replaced', () => {
    const raw = 'Dr. Smith paid $5 (approx.) on the 3rd.'
    const { text, edits } = normalizeRulesWithMap(raw)
    const back = (word: string) => {
      const i = text.indexOf(word)
      const [s, e] = toRawRange(edits, i, i + word.length)
      return raw.slice(s, e)
    }
    expect(back('Smith')).toBe('Smith')
    expect(back('third')).toBe('3rd')
    expect(back('Doctor')).toBe('Dr.')
    expect(back('dollars')).toBe('$5')
  })
})
