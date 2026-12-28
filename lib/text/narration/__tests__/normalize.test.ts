import { describe, expect, it } from 'vitest'
import { normalizeRulesWithMap, toRawRange } from '@/lib/adapters/normalizer/mapped-text'
import { RulesNormalizer } from '@/lib/adapters/normalizer/rules'

const say = (raw: string) => normalizeRulesWithMap(raw).text

describe('trading narration', () => {
  it('speaks indicators, and the highlight on a spoken word still lands on the book word', () => {
    const raw = 'The 20 EMA and VWAP crossed with positive MACD.'
    const { text, edits } = normalizeRulesWithMap(raw)
    expect(text).toBe('The twenty ee-em-eigh and Vee-wap crossed with positive Mac-Dee.')

    // The word the player highlights is in the spoken text; the reader's
    // page holds the raw one. Regression guard for a map that shifts by the
    // length the rewrite added.
    const at = text.indexOf('Vee-wap')
    const [start, end] = toRawRange(edits, at, at + 'Vee-wap'.length)
    expect(raw.slice(start, end)).toBe('VWAP')
  })

  it('spells an initialism the same way whatever follows it', () => {
    // Spelt "E. M. A." it ended on the article ("ee, em, uh"). Spelt
    // "E.M.A." it held until something followed: "EMA/SMA" came out "ee em
    // uh dot slash", and its last full stop swallowed the sentence's own,
    // running "the 9 EMA. Then" together as one sentence.
    expect(say('The EMA/SMA cross on a bullish breakout.')).toBe('The ee-em-eigh/ess-em-eigh cross on a bullish breakout.')
    expect(say('Price closed above the 9 EMA. Then it fell.')).toBe('Price closed above the nine ee-em-eigh. Then it fell.')
    expect(say("We watch EMAs, RSI and the EMA's slope.")).toBe("We watch ee-em-eighs, ar-ess-eye and the ee-em-eigh's slope.")
  })

  it('speaks symbol shorthand that \\b cannot anchor', () => {
    expect(say('Net P&L was green and +DI crossed -DI.')).toBe(
      'Net pee and ell was green and plus dee-eye crossed minus dee-eye.',
    )
    expect(say('A 20-EMA and 50SMA, 1 R:R.')).toBe('A twenty ee-em-eigh and fifty ess-em-eigh, one risk to reward.')
  })

  it('leaves ordinary text alone, even a chunk that mentions a market', () => {
    // "L2" and "H1" are not Level two and High one outside a trading passage.
    const prose = 'World War II ended. He saw L2 on the sign, H1 too.'
    expect(say(prose)).toBe('World War Two ended. He saw L2 on the sign, H1 too.')
    // One keyword is not evidence of a trading book: "VAL" stays a name.
    expect(say('The bullish crowd cheered for VAL.')).toBe('The bullish crowd cheered for val.')
  })

  it('reads the gated shorthand only in a passage that is evidently about trading', () => {
    const raw = 'In the trading range (TR) the 20 EMA flattens; an H2 pullback to L1 with a 1:3 R:R, ii bars, s/l at b/e.'
    expect(say(raw)).toBe(
      'In the trading range, tee-ar, the twenty ee-em-eigh flattens; an High two pullback to Low one with a one to three risk to reward, inside inside bars, stop loss at breakeven.',
    )
  })

  it('still reads a list marker as one in a trading passage', () => {
    // The brackets become commas (softenParentheticals); "ii" stays "ii".
    expect(say('The 20 EMA rules: (i) buy dips, (ii) sell rips, ii) stop.')).toBe(
      'The twenty ee-em-eigh rules:, i, buy dips, ii, sell rips, ii, stop.',
    )
  })

  // Found by transcribing what Supertonic said (2026-11-18): the pair's slash
  // was dropped and "EUR" read as a word ("EU or USD"); "BOJ" was lowercased
  // by the capitals rule and said "bodge"; YoY was said "yoy" and QoQ "kukyu".
  it('says a currency pair as its six letters, and a central bank and a growth rate as people do', () => {
    expect(say('The EUR/USD fell 25 pips and USDJPY rose.')).toBe(
      'The ee you ar you ess dee fell twenty-five pips and you ess dee jay pee why rose.',
    )
    expect(say('Revenue grew 8% YoY and 3% QoQ, and the BOJ held.')).toBe(
      'Revenue grew eight percent year over year and three percent quarter over quarter, and the bee-oh-jay held.',
    )
  })

  // One "s/l" is not evidence of a trade; two different pieces of shorthand are.
  it('expands s/l, t/p and b/e when two of them show the passage is a trade, and not before', () => {
    expect(say('Stopped at b/e after the t/p was missed, but the s/l held.')).toBe(
      'Stopped at breakeven after the take profit was missed, but the stop loss held.',
    )
    expect(say('The label read s/l on the form.')).toBe('The label read s/l on the form.')
  })

  // "12.4M" was left as written and the "M" dropped or spelt. Said as a
  // magnitude only where the sentence counts something; "5M" on a door is a room.
  it('says 12.4M and 3.1B as magnitudes beside shares and volume, and leaves a room number', () => {
    expect(say('Volume was 12.4M against an average of 8.1M, and 3.1B shares changed hands.')).toBe(
      'Volume was twelve point four million against an average of eight point one million, and three point one billion shares changed hands.',
    )
    // The word that makes it a count may open the sentence, and sit well before the figure.
    expect(say('Volume was 12.4M, well above the 30-day average of 8.1M.')).toBe(
      'Volume was twelve point four million, well above the thirty-day average of eight point one million.',
    )
    expect(say('The key to room 5M is at the desk.')).toBe('The key to room 5M is at the desk.')
  })

  it('goes through the production normalizer', async () => {
    const out = await new RulesNormalizer().normalize('MACD crossed the 20 EMA.')
    expect(out).toEqual({ text: 'Mac-Dee crossed the twenty ee-em-eigh.', degraded: false })
  })
})
