import type { MappedText } from './mapped-text'

/**
 * Numbers, said in words.
 *
 * Left as digits, a number is read however eSpeak guesses, and it guesses a
 * quantity every time: "In 1879" came out "one thousand eight hundred
 * seventy nine", "1905" as "nineteen hundred five", "the 1990s" as
 * "nineteen hundred ninety z", "9:05" as "nine zero five", "1/2" as "one
 * slash two", "1914-1918" with the word "dash" in it, and "100th" as "one
 * hundred" and a stray "th". So nothing here leaves a digit for it to
 * guess at: every pass writes words, most specific first, and a later pass
 * cannot re-read what an earlier one wrote because there are no digits left
 * in it.
 *
 * Digits glued to letters ("H2O", "B2B", "MP3") are names, not numbers, and
 * are left alone.
 */

const ONES = [
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
  'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen',
]
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']
const SCALES = ['', 'thousand', 'million', 'billion', 'trillion', 'quadrillion']
const ORDINAL_WORDS: Record<string, string> = {
  one: 'first', two: 'second', three: 'third', five: 'fifth', eight: 'eighth', nine: 'ninth', twelve: 'twelfth',
}
const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December',
]

function below1000(n: number): string {
  const parts: string[] = []
  if (n >= 100) parts.push(`${ONES[Math.floor(n / 100)]} hundred`)
  const rest = n % 100
  if (rest >= 20) parts.push(TENS[Math.floor(rest / 10)] + (rest % 10 ? `-${ONES[rest % 10]}` : ''))
  else if (rest > 0 || n === 0) parts.push(ONES[rest])
  return parts.join(' ')
}

/** Digits one at a time: an id, a phone number, the part after a decimal point. */
export function digitsToWords(digits: string, zero = 'zero'): string {
  return digits.split('').map((d) => (d === '0' ? zero : ONES[Number(d)])).join(' ')
}

/** A whole number as a quantity: "1879" -> "one thousand eight hundred seventy-nine". */
export function cardinal(digits: string): string {
  const clean = digits.replace(/,/g, '').replace(/^0+(?=\d)/, '')
  // Past the scales there are names for, a number is an identifier.
  if (clean.length > SCALES.length * 3) return digitsToWords(clean)
  const groups: string[] = []
  for (let end = clean.length; end > 0; end -= 3) groups.push(clean.slice(Math.max(0, end - 3), end))
  const parts: string[] = []
  groups.forEach((group, i) => {
    const n = Number(group)
    if (n > 0) parts.unshift(`${below1000(n)}${SCALES[i] ? ` ${SCALES[i]}` : ''}`)
  })
  return parts.join(' ') || 'zero'
}

/** "twenty-one" -> "twenty-first": only the last word changes. */
export function toOrdinal(words: string): string {
  const cut = Math.max(words.lastIndexOf(' '), words.lastIndexOf('-')) + 1
  const last = words.slice(cut)
  const said = ORDINAL_WORDS[last] ?? (last.endsWith('y') ? `${last.slice(0, -1)}ieth` : `${last}th`)
  return words.slice(0, cut) + said
}

export const ordinal = (digits: string): string => toOrdinal(cardinal(digits))

/** A year the way it is said: "1879" -> "eighteen seventy-nine", "1905" -> "nineteen oh five". */
export function yearWords(digits: string): string {
  const y = Number(digits)
  if (digits.length !== 4 || y < 1000) return cardinal(digits)
  const hi = Math.floor(y / 100)
  const lo = y % 100
  if (lo === 0) return y % 1000 === 0 ? cardinal(digits) : `${below1000(hi)} hundred`
  if (hi % 10 === 0 && lo < 10) return cardinal(digits) // 2008, 1001
  return `${below1000(hi)} ${lo < 10 ? `oh ${ONES[lo]}` : below1000(lo)}`
}

/** A number as written, with its commas and decimal part: "1,234.05" -> "... point zero five". */
function numberWords(written: string): string {
  const [whole, frac] = written.split('.')
  const digits = whole.replace(/,/g, '')
  // "007", "0199": a code, read out digit by digit.
  const said = digits.length > 1 && digits.startsWith('0') ? digitsToWords(digits) : cardinal(digits || '0')
  return frac ? `${said} point ${digitsToWords(frac)}` : said
}

/** A number: comma-grouped or plain, optionally with a decimal part. */
const NUM = String.raw`(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?`
const isYear = (digits: string): boolean => /^\d{4}$/.test(digits) && Number(digits) >= 1000 && Number(digits) <= 2099

// ---------------------------------------------------------------------------
// Money
// ---------------------------------------------------------------------------

type Currency = { one: string; many: string; centOne?: string; centMany?: string }
const CURRENCIES: Record<string, Currency> = {
  $: { one: 'dollar', many: 'dollars', centOne: 'cent', centMany: 'cents' },
  '£': { one: 'pound', many: 'pounds', centOne: 'penny', centMany: 'pence' },
  '€': { one: 'euro', many: 'euros', centOne: 'cent', centMany: 'cents' },
  '¥': { one: 'yen', many: 'yen' },
  '₹': { one: 'rupee', many: 'rupees', centOne: 'paisa', centMany: 'paise' },
}
/** Whose dollar: "C$20" is "twenty Canadian dollars". A plain or US dollar is just a dollar. */
const DOLLAR_PREFIX: Record<string, string> = {
  US: '', C: 'Canadian ', CA: 'Canadian ', A: 'Australian ', AU: 'Australian ', NZ: 'New Zealand ', HK: 'Hong Kong ', S: 'Singapore ',
}
const CODES: Record<string, Currency> = {
  USD: CURRENCIES.$, GBP: CURRENCIES['£'], EUR: CURRENCIES['€'], JPY: CURRENCIES['¥'], INR: CURRENCIES['₹'],
  CAD: { one: 'Canadian dollar', many: 'Canadian dollars', centOne: 'cent', centMany: 'cents' },
  AUD: { one: 'Australian dollar', many: 'Australian dollars', centOne: 'cent', centMany: 'cents' },
}
const MAGNITUDES: Record<string, string> = {
  k: 'thousand', K: 'thousand', m: 'million', M: 'million', mn: 'million', MM: 'million', b: 'billion', B: 'billion',
  bn: 'billion', t: 'trillion', T: 'trillion', tn: 'trillion', trn: 'trillion',
  thousand: 'thousand', million: 'million', billion: 'billion', trillion: 'trillion', lakh: 'lakh', crore: 'crore',
}
const MAGNITUDE = String.raw`(?:[ \t]?(?:thousand|million|billion|trillion|lakh|crore)|[ \t]?(?:trn|tn|bn|mn|MM|[kKmMbBtT]))(?![A-Za-z])`

function money(amount: string, magnitude: string | undefined, currency: Currency, prefix = ''): string {
  const [whole, frac] = amount.replace(/,/g, '').split('.')
  if (magnitude) return `${numberWords(amount)} ${MAGNITUDES[magnitude.trim()]} ${prefix}${currency.many}`
  const unit = (n: string) => `${prefix}${Number(n) === 1 ? currency.one : currency.many}`
  // Exactly two decimals are cents: "$1.50" is "one dollar and fifty cents", not "one point five zero dollars".
  if (frac && frac.length === 2 && currency.centOne && currency.centMany) {
    const cents = Number(frac) === 0 ? '' : `${cardinal(frac)} ${Number(frac) === 1 ? currency.centOne : currency.centMany}`
    if (Number(whole) === 0 && cents) return cents
    return cents ? `${cardinal(whole)} ${unit(whole)} and ${cents}` : `${cardinal(whole)} ${unit(whole)}`
  }
  if (frac) return `${numberWords(amount)} ${prefix}${currency.many}`
  return `${cardinal(whole)} ${unit(whole)}`
}

/**
 * Sums of money: the amount, then what it is an amount of.
 *
 * The symbol comes first on the page and last aloud, a magnitude sits
 * between them ("$1.2 trillion" is "one point two trillion dollars", which
 * used to come out "1.2 dollars trillion"), and one of anything is singular
 * ("1 dollars").
 */
export function applyMoney(m: MappedText): MappedText {
  if (!/[$£€¥₹¢]|\d\s?p\b|\bRs\b|\b(?:USD|GBP|EUR|JPY|INR|CAD|AUD)\b/.test(m.text)) return m
  return (
    m
      // "$5-$10" and "$5–10": a range, said with "to", and the second figure is money too.
      .replace(
        new RegExp(String.raw`([$£€¥₹])(${NUM})[ \t]?[-–][ \t]?\1?(${NUM})(?![\d]|[.,]\d)`, 'g'),
        (_m, sym: string, a: string, b: string) => `${sym}${a} to ${sym}${b}`,
      )
      .replace(
        new RegExp(String.raw`(?<![A-Za-z])(US|CA|AU|NZ|HK|C|A|S)?([$£€¥₹])[ \t]?(${NUM})(?!\d|,\d)(${MAGNITUDE})?`, 'g'),
        (match: string, prefix: string | undefined, sym: string, amount: string, magnitude: string | undefined, offset: number, full: string) => {
          if (prefix && sym !== '$') return match
          // "a $1.5 million-dollar deal" names its own unit.
          if (/^-(?:dollar|pound|euro)/.test(full.slice(offset + match.length))) {
            return `${numberWords(amount)}${magnitude ? ` ${MAGNITUDES[magnitude.trim()]}` : ''}`
          }
          return money(amount, magnitude, CURRENCIES[sym], prefix ? DOLLAR_PREFIX[prefix] : '')
        },
      )
      .replace(
        new RegExp(String.raw`\b(USD|GBP|EUR|JPY|INR|CAD|AUD)[ \t]?(${NUM})(${MAGNITUDE})?`, 'g'),
        (_m, code: string, amount: string, magnitude: string | undefined) => money(amount, magnitude, CODES[code]),
      )
      .replace(
        new RegExp(String.raw`(?<![\w.,])(${NUM})(${MAGNITUDE})?[ \t]?(USD|GBP|EUR|JPY|INR|CAD|AUD)\b`, 'g'),
        (_m, amount: string, magnitude: string | undefined, code: string) => money(amount, magnitude, CODES[code]),
      )
      .replace(
        new RegExp(String.raw`\bRs\.?[ \t]?(${NUM})(${MAGNITUDE})?`, 'g'),
        (_m, amount: string, magnitude: string | undefined) => money(amount, magnitude, CURRENCIES['₹']),
      )
      .replace(/(?<![\w.,])(\d+)[ \t]?¢/g, (_m, n: string) => `${cardinal(n)} ${Number(n) === 1 ? 'cent' : 'cents'}`)
      // One or two figures only: "50p" is pence, "1080p" is a screen.
      .replace(/(?<![\w.,])(\d{1,2})p(?![\w.])/g, (_m, n: string) => `${cardinal(n)} ${Number(n) === 1 ? 'penny' : 'pence'}`)
  )
}

// ---------------------------------------------------------------------------
// Everything else
// ---------------------------------------------------------------------------

/** Words after a four-digit number that make it a count, not a year: "1879 horses", "1500 men". */
const COUNTED = new Set(
  (
    'men women people children feet miles percent dollars pounds euros cents times more less fewer ' +
    'million billion thousand hundred dozen head sheep cattle troops infantry cavalry'
  ).split(' '),
)
/** Words ending in "s" that are not a plural noun being counted. */
const NOT_PLURAL = new Set(
  'was is has as this thus its his us yes perhaps sometimes always towards besides unless across whereas plus minus versus does goes says'.split(' '),
)

/** Whether the word after a number is the thing it counts. */
function counts(after: string): boolean {
  const word = /^[ \t]+([a-z]+)/.exec(after)?.[1]
  if (!word) return false
  if (COUNTED.has(word)) return true
  return word.length > 3 && word.endsWith('s') && !word.endsWith('ss') && !NOT_PLURAL.has(word)
}

const FRACTION_NAMES: Record<string, [string, string]> = { '2': ['half', 'halves'], '4': ['quarter', 'quarters'] }

function fraction(n: string, d: string): string {
  if (n === d) return `${cardinal(n)} ${cardinal(d)}` // 50/50
  if (Number(d) > 100 || Number(d) < 2) return `${cardinal(n)} over ${cardinal(d)}`
  const [one, many] = FRACTION_NAMES[d] ?? [ordinal(d), `${ordinal(d)}s`]
  return `${cardinal(n)} ${Number(n) === 1 ? one : many}`
}

function monthDay(month: number, day: number, year: string): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null
  const full = year.length === 2 ? `${Number(year) < 50 ? '20' : '19'}${year}` : year
  return `${MONTHS[month - 1]} ${ordinal(String(day))}, ${yearWords(full)}`
}

const TEL_BEFORE = /(?:call|phone|telephone|tel|dial|fax|text|number|at)[:.]?[ \t]*$/i

export function applyNumbers(m: MappedText): MappedText {
  if (!/\d/.test(m.text)) return m
  const sign = (s: string | undefined) => (s === '+' ? 'plus ' : s ? 'minus ' : '')
  return (
    m
      // Phone numbers: digits, with a pause between the groups.
      .replace(
        /(?<![\w-])(?:\+?(\d{1,2})[-. ])?\(?(\d{3})\)?[-. ](\d{3})[-. ](\d{4})(?![\w-])/g,
        (_m, country: string | undefined, a: string, b: string, c: string) =>
          [country, a, b, c].filter(Boolean).map((g) => digitsToWords(g as string)).join(', '),
      )
      .replace(/(?<![\w-])(\d{3})-(\d{4})(?![\w-])/g, (match: string, a: string, b: string, offset: number, full: string) =>
        TEL_BEFORE.test(full.slice(Math.max(0, offset - 16), offset)) ? `${digitsToWords(a)}, ${digitsToWords(b)}` : match,
      )
      // Dates written in figures. Slashed dates are read month first unless the first figure cannot be a month.
      .replace(/(?<![\w/-])(\d{4})-(\d{2})-(\d{2})(?![\w/-])/g, (match: string, y: string, mo: string, d: string) =>
        monthDay(Number(mo), Number(d), y) ?? match,
      )
      .replace(/(?<![\w/.-])(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})(?![\w/-])/g, (match: string, a: string, b: string, y: string) =>
        (Number(a) > 12 ? monthDay(Number(b), Number(a), y) : monthDay(Number(a), Number(b), y)) ?? match,
      )
      // Times: "9:05" is "nine oh five", "12:00" is "twelve o'clock" unless a.m. or p.m. says the rest.
      .replace(/(?<![\w:.])(\d{1,2}):([0-5]\d)(?![\w:]|\.\d)/g, (match: string, h: string, min: string, offset: number, full: string) => {
        if (Number(h) > 23) return match
        const meridiem = /^[ \t]?(?:[ap]\.?m\b|[AP]\.?M\b)/.test(full.slice(offset + match.length))
        const hour = cardinal(h)
        if (min === '00') return meridiem ? hour : `${hour} o'clock`
        return `${hour} ${Number(min) < 10 ? `oh ${ONES[Number(min)]}` : cardinal(min)}`
      })
      // What is left with a colon is a ratio or odds: "2:1" is "two to one".
      .replace(/(?<![\w:.])(\d{1,3}):(\d{1,2})(?![\w:]|\.\d)/g, (_m, a: string, b: string) => `${cardinal(a)} to ${cardinal(b)}`)
      // "1,000s of them", "100s of times".
      .replace(/(?<![\w.,])(10|100|1,?000|1,000,000)s(?!\w)/g, (_m, n: string) => `${cardinal(n).replace(/^one /, '')}s`)
      // Decades: "the 1990s", "the '90s", "the 1800s".
      .replace(/(?<![\w,.])(\d{2})(\d)0['’]?s(?!\w)/g, (_m, century: string, decade: string) => {
        if (decade === '0') return Number(century) % 10 === 0 ? `${cardinal(`${century}00`)}s` : `${below1000(Number(century))} hundreds`
        return `${below1000(Number(century))} ${decade === '1' ? 'tens' : `${TENS[Number(decade)].slice(0, -1)}ies`}`
      })
      .replace(/(?<![\w,.])['’](\d)0s(?!\w)/g, (match: string, decade: string) =>
        Number(decade) >= 2 ? `${TENS[Number(decade)].slice(0, -1)}ies` : match,
      )
      // Ordinals.
      .replace(new RegExp(String.raw`(?<![\w.])((?:\d{1,3}(?:,\d{3})+|\d+))(?:st|nd|rd|th)(?!\w)`, 'g'), (_m, n: string) => ordinal(n))
      // Fractions: "2 1/2" is "two and a half", "3/4" is "three quarters".
      .replace(/(?<![\w/.,-])(?:(\d+)[ -])?(\d{1,3})\/(\d{1,3})(?![\w/]|[.,]\d)/g, (match: string, whole: string | undefined, n: string, d: string) => {
        if (match === '24/7') return 'twenty-four seven'
        if (match === '9/11') return 'nine eleven'
        const part = n === '1' && d === '2' && whole ? 'a half' : fraction(n, d)
        return whole ? `${cardinal(whole)} and ${part}` : part
      })
      // Percentages, alone or as a range.
      .replace(
        new RegExp(String.raw`(?<![\w.,])([-−+])?(${NUM})(?:[ \t]?[-–][ \t]?(${NUM}))?[ \t]?%`, 'g'),
        (_m, s: string | undefined, a: string, b: string | undefined) =>
          `${sign(s)}${numberWords(a)}${b ? ` to ${numberWords(b)}` : ''} percent`,
      )
      // Ranges: "1914-1918", "1914-18", "pages 10-12".
      .replace(/(?<![\w.,/-])(\d{1,4})[-–](\d{1,4})(?![\w/-]|[.,]\d)/g, (_m, a: string, b: string) => {
        if (isYear(a) && isYear(b)) return `${yearWords(a)} to ${yearWords(b)}`
        if (isYear(a) && b.length === 2 && Number(b) > Number(a) % 100) return `${yearWords(a)} to ${Number(b) < 10 ? `oh ${ONES[Number(b)]}` : cardinal(b)}`
        return `${numberWords(a)} to ${numberWords(b)}`
      })
      // "#7" is "number seven".
      .replace(/(?<![\w&])#(?=\d)/g, () => 'number ')
      // Section and version numbers: "3.2.1" is three numbers, not a decimal.
      .replace(/(?<![\w.,])\d+(?:\.\d+){2,}(?![\w]|\.\d)/g, (match: string) => match.split('.').map(cardinal).join(' point '))
      // Every number left: a year where it stands like one, a quantity otherwise.
      .replace(
        new RegExp(String.raw`(?<![\w.,])(?:(?<=^|[\s(\[“"'‘])([-−+]))?(${NUM})(?![\w]|[.,]\d)`, 'g'),
        (match: string, s: string | undefined, written: string, offset: number, full: string) => {
          const after = full.slice(offset + match.length)
          if (!s && isYear(written) && !counts(after)) return yearWords(written)
          return `${sign(s)}${numberWords(written)}`
        },
      )
      // A decimal with nothing before the point: ".75".
      .replace(/(?<![\w.,])\.(\d+)(?![\w]|[.,]\d)/g, (_m, frac: string) => `point ${digitsToWords(frac)}`)
  )
}
