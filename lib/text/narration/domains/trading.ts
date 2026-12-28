import { spellLetters } from '@/lib/text/letter-name'
import type { DomainProfile, NarrationRule, WordRule } from '../types'

/** "EMA" -> "ee-em-eigh": the letters' names, which read the same wherever they stand. See spellLetters. */
const letters = spellLetters

/** ISO codes of the currencies that trade as pairs. Not the metals: XAU is "gold", said so. */
const CURRENCY_CODES = 'USD|EUR|GBP|JPY|CHF|AUD|CAD|NZD|CNH|CNY|MXN|SEK|NOK|SGD|HKD|ZAR|TRY'

const initialism = (match: string, gated = false): WordRule => ({
  id: match.toLowerCase(),
  kind: 'initialism',
  match,
  spoken: letters(match),
  plural: true,
  gated,
})

const spoken = (match: string, said: string, extra: Partial<WordRule> = {}): WordRule => ({
  id: match.toLowerCase(),
  kind: 'spoken_acronym',
  match,
  spoken: said,
  ...extra,
})

const phrase = (id: string, match: string, said: string, extra: Partial<WordRule> = {}): WordRule => ({
  id,
  kind: 'expanded_phrase',
  match,
  spoken: said,
  ...extra,
})

const inside = (bars: string, said: string): NarrationRule => ({
  id: bars,
  kind: 'pattern_substitution',
  pattern: new RegExp(`(?<![\\w(])${bars}(?![\\w)])`, 'g'),
  replacement: said,
  gated: true,
})

/**
 * Indicators, volume analysis, price action and order types, from the
 * trading books this was written against (Schwager, Elder, Aziz, Coulling,
 * Brooks, Bellafiore).
 *
 * Everything gated is a string that means something else outside a chart:
 * "TR", "BB", "BO" and "FF" are initials, "VAL" and "DOM" are names, "ROC",
 * "POC" and "COT" are other fields' acronyms, "L2" and "H1" are sizes and
 * versions, "ii" is a list marker, and "1:3" is as often a time as a ratio.
 * They fire only where the passage has already shown itself to be trading.
 * Uppercase "II" is not a rule at all: "World War II" is a numeral, and the
 * roman-numeral rule owns it.
 */
const rules: NarrationRule[] = [
  // First: "20-EMA" must be read as a number and the letters before the bare
  // EMA rule can take the "EMA" and leave a hyphen glued to the "E.".
  // "20EMA", "20-EMA" and "20 EMA" all say the number, then the letters.
  {
    id: 'numbered_average',
    kind: 'pattern_substitution',
    pattern: /(?<![\w.])(\d+)[ \t-]?(EMA|SMA|WMA)(s?)(?!\w)/g,
    replacement: (_m, n, kind, plural) => `${n} ${letters(kind)}${plural}`,
  },
  // Moving averages and oscillators
  initialism('EMA'),
  initialism('SMA'),
  initialism('WMA'),
  spoken('VWAP', 'Vee-wap'),
  spoken('MACD-H', 'Mac-Dee Histogram'),
  spoken('MACD', 'Mac-Dee'),
  initialism('RSI'),
  initialism('ATR'),
  initialism('ADX'),
  phrase('plus_di', '+DI', `plus ${letters('DI')}`),
  phrase('minus_di', '-DI', `minus ${letters('DI')}`),
  initialism('OBV'),
  initialism('ROC', true),
  initialism('CCI'),
  phrase('pct_k', '%K', 'percent kay'),
  phrase('pct_d', '%D', 'percent dee'),
  initialism('BB', true),
  initialism('MFI'),
  initialism('SAR', true),

  // Volume price analysis and Wyckoff
  initialism('VPA'),
  initialism('VSA'),
  initialism('VPOC'),
  initialism('POC', true),
  initialism('VAL', true),
  initialism('VAH'),
  initialism('HVN'),
  initialism('LVN'),
  initialism('WRB'),
  spoken('Wyckoff', 'Why-koff'),

  // Bar-by-bar price action (Brooks)
  {
    id: 'high_count',
    kind: 'pattern_substitution',
    pattern: /(?<!\w)H([1-4])(?!\w)/g,
    replacement: (_m, n) => `High ${n}`,
    gated: true,
  },
  {
    id: 'low_count',
    kind: 'pattern_substitution',
    pattern: /(?<!\w)L([1-4])(?!\w)/g,
    replacement: (_m, n) => `Low ${n}`,
    gated: true,
  },
  initialism('MTR'),
  initialism('BPA'),
  initialism('TR', true),
  initialism('BO', true),
  initialism('BP', true),
  // Lowercase, and not beside a bracket, so the list markers "(ii)" and "ii)" survive.
  inside('ii', 'inside inside'),
  inside('ioi', 'inside outside inside'),
  inside('oio', 'outside inside outside'),
  phrase('ioi_upper', 'IOI', 'inside outside inside', { gated: true }),
  phrase('oio_upper', 'OIO', 'outside inside outside', { gated: true }),
  phrase('ff', 'FF', 'failed failure', { gated: true }),
  phrase('two_hm', '2HM', 'two hour moving average', { gated: true }),

  // Day trading and order types
  initialism('ORB'),
  initialism('PDT'),
  initialism('SSR'),
  initialism('HOD'),
  initialism('LOD'),
  initialism('DOM', true),
  initialism('ECN'),
  initialism('HTB'),
  initialism('ETB'),
  spoken('ARCA', 'Arka'),
  initialism('SMB'),
  initialism('OUD'),
  phrase('l2', 'L2', 'Level two', { gated: true }),

  // Formulas, ratios and shorthand
  phrase('p_and_l', 'P&L', 'pee and ell'),
  phrase('p_slash_l', 'P/L', 'pee and ell'),
  phrase('p_e', 'P/E', 'pee to ee'),
  phrase('r_colon_r', 'R:R', 'risk to reward'),
  phrase('r_slash_r', 'R/R', 'risk to reward'),
  phrase('b_e', 'b/e', 'breakeven', { caseSensitive: false, gated: true, signal: true }),
  phrase('s_l', 's/l', 'stop loss', { caseSensitive: false, gated: true, signal: true }),
  phrase('t_p', 't/p', 'take profit', { caseSensitive: false, gated: true, signal: true }),
  initialism('OHLC'),
  initialism('COT', true),
  initialism('OCO'),
  initialism('GTC'),
  spoken('VIX', 'Vix'),
  initialism('FOMC'),
  initialism('NYSE'),
  spoken('NASDAQ', 'Naz-dak'),
  initialism('ETF'),

  // Central banks, and the growth shorthand of earnings reports. "BOJ" was
  // lowercased by the capitals rule and said as the word "bodge".
  initialism('BOJ'),
  initialism('RBA'),
  initialism('SNB'),
  phrase('yoy', 'YoY', 'year over year'),
  phrase('yoy_upper', 'YOY', 'year over year'),
  phrase('qoq', 'QoQ', 'quarter over quarter'),
  phrase('qoq_upper', 'QOQ', 'quarter over quarter'),
  phrase('mom', 'MoM', 'month over month'),

  // A currency pair is its six letters: "EUR/USD" is "E U R U S D". Left as
  // written, the slash was dropped and the letters read as a word or as
  // "EU or USD". Only ISO codes on both sides, so nothing else matches. The
  // letters are spaced, not hyphenated: run together as "ee-you-ar-you-ess-dee"
  // a voice merged them ("EORUSD" four times in four); spaced, twelve in twelve.
  {
    id: 'currency_pair',
    kind: 'pattern_substitution',
    pattern: new RegExp(String.raw`(?<![\w/])(${CURRENCY_CODES})/?(?!\1)(${CURRENCY_CODES})(?![\w/])`, 'g'),
    replacement: (_m, base, quote) => letters(base + quote).split('-').join(' '),
  },

  // A single digit after the colon: "1:3" is a ratio, "1:30" is a time.
  {
    id: 'one_to_n',
    kind: 'pattern_substitution',
    pattern: /(?<![\w:.])1:([2-9])(?![\w:])/g,
    replacement: (_m, n) => `one to ${n}`,
    gated: true,
  },
]

export const tradingDomain: DomainProfile = {
  id: 'trading',
  name: 'Financial trading and technical analysis',
  description: 'Pronunciation of technical indicators, price action and market microstructure.',
  keywords: [
    'candlestick',
    'moving average',
    'price action',
    'bullish',
    'bearish',
    'breakout',
    'intraday',
    'stop loss',
    'trader',
    'nasdaq',
    'nyse',
    'wyckoff',
    'stochastics',
  ],
  rules,
}
