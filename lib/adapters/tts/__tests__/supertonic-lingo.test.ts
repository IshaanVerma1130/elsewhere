import { describe, expect, it } from 'vitest'
import { normalizeRulesWithMap } from '@/lib/adapters/normalizer/mapped-text'
import { preprocessText } from '../supertonic-text'

/** What the model is given for a book's text: the shared normaliser, then Supertonic's own front end. */
const given = (raw: string) => preprocessText(normalizeRulesWithMap(raw).text)

describe('Supertonic respellings of the shared normaliser output', () => {
  // The shared normaliser spells initialisms with letter names checked against
  // eSpeak ("eigh" for A, "ar" for R). Supertonic reads characters, and heard
  // "eigh-tee-em" as "8 TM" and "ar-ess-eye" as "our SI" in a transcribed run
  // of the real model. "ay" and "ahr" were read right.
  it("spells the letters A, R and F the way Supertonic reads them, not the way eSpeak does", () => {
    expect(given('The call was ATM, and the RSI fell.')).toBe('<en>The call was ay-tee-em, and the ahr-ess-eye fell.</en>')
    // "ef" for F, which was heard as "if" ("if OMC" for FOMC).
    expect(given('The FOMC met.')).toBe('<en>The eff-oh-em-see met.</en>')
    // The same letters spaced out, as the normaliser writes a currency pair.
    expect(given('The EUR/USD fell.')).toBe('<en>The ee you ahr you ess dee fell.</en>')
    // ...including a run that ends on the letter ("see aitch ef"), which heard "of" before.
    expect(given('The EUR/CHF fell.')).toBe('<en>The ee you ahr see aitch eff fell.</en>')
    // A word that merely contains "eigh" or "ar" is left alone.
    expect(given('We weigh the cost of a bar.')).toBe('<en>We weigh the cost of a bar.</en>')
  })

  // Left as capitals the model read AAPL as "APL"; "pee to ee" (the
  // normaliser's P/E) as "P2E"; "1R" as "wire".
  it('spells out the trading words the model cannot read from characters', () => {
    expect(given('AAPL grew 8% on a P/E of 25, a 2R trade.')).toBe(
      '<en>ay-ay-pee-ell grew eight percent on a P E of twenty-five, a two R trade.</en>',
    )
  })
})
