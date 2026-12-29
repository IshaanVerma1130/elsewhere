import { cardinal } from '@/lib/adapters/normalizer/numbers'

/**
 * Respellings only Supertonic needs, applied to the text the shared
 * normaliser has already written.
 *
 * Supertonic reads characters: there is no pronunciation dictionary behind
 * it, so a spelling is all it has. The shared normaliser's respellings were
 * checked against eSpeak (Piper's phonemizer), and several of them are
 * misread by Supertonic. Each rule here comes from a run of the real model
 * with the clip transcribed back (2026-11-18, voices m4 and f1), and is kept
 * out of the shared normaliser because that would change what Piper says.
 *
 *  - "eigh", the letter A: heard as "eye" or the figure 8 ("eigh-tee-em"
 *    -> "8 TM", "vee-eigh-ell" -> "VIL"). "ay" was read right every time.
 *  - "ar", the letter R: heard as "our" or "or" ("ar-ess-eye" -> "our SI",
 *    "double-you-ar-bee" -> "W or B"). "ahr" was read right.
 *  - "ef", the letter F: "ef-oh-em-see" (FOMC) was heard as "if OMC" 7 times
 *    in 8; "eff-oh-em-see" was read right 8 in 8.
 *  - "pee to ee", for P/E: heard as "P2E" or "PDE". Raw "P/E" was read right.
 *  - "AAPL" -> "APL", "GOOGL" -> "Geogol": left as capitals, the model
 *    reads them as words, so they are spelt.
 *  - "1R", a trade's risk multiple: heard as "wire" or "war"; "one R" was read right.
 *  - "EBITDA": heard as "EBITD arose" for "EBITDA rose". "ee-bit-dah" was read right.
 */

/** The letter names spellLetters writes, for telling a spelt-out run from the words "ar" and "ef". */
const NAMES =
  'ay|eigh|bee|see|dee|ee|eff?|gee|aitch|eye|jay|kay|ell|em|en|oh|pee|cue|ahr?|ess|tee|you|vee|double-you|ex|why|zee'
const LETTER_R = /(?<![A-Za-z'’])ar(s?)(?![A-Za-z'’])/g
const LETTER_F = /(?<![A-Za-z'’])ef(s?)(?![A-Za-z'’])/g

/** Whether the match at `offset` is a letter in a spelt-out run: beside a hyphen, or beside a letter name (the end of a run, "see aitch ef", has one side only). */
function inSpeltRun(match: string, offset: number, full: string): boolean {
  if (full[offset - 1] === '-' || full[offset + match.length] === '-') return true
  const before = full.slice(Math.max(0, offset - 12), offset)
  const after = full.slice(offset + match.length, offset + match.length + 12)
  return new RegExp(`(?:^|[^A-Za-z-])(?:${NAMES}) $`).test(before) || new RegExp(`^ (?:${NAMES})(?![A-Za-z-])`).test(after)
}

const TICKERS: Record<string, string> = {
  AAPL: 'ay-ay-pee-ell',
  GOOGL: 'gee-oh-oh-gee-ell',
}

export function respellForSupertonic(text: string): string {
  return (
    text
      // Not preceded by a letter, so "weigh" and "neigh" are untouched.
      .replace(/(?<![A-Za-z'’])eigh(s?)(?![A-Za-z'’])/g, (_m, s: string) => `ay${s}`)
      .replace(LETTER_R, (match: string, s: string, offset: number, full: string) => (inSpeltRun(match, offset, full) ? `ahr${s}` : match))
      .replace(LETTER_F, (match: string, s: string, offset: number, full: string) => (inSpeltRun(match, offset, full) ? `eff${s}` : match))
      .replace(/(?<![\w-])pee to ee(?![\w-])/gi, 'P E')
      .replace(/(?<![\w-])(AAPL|GOOGL)(?![\w-])/g, (_m, ticker: string) => TICKERS[ticker])
      // A risk multiple: the figure, then the letter.
      .replace(/(?<![\w.])(\d{1,3})R(?![\w-])/g, (_m, n: string) => `${cardinal(n)} R`)
      .replace(/(?<![\w-])EBITDA(?![\w-])/g, 'ee-bit-dah')
  )
}
