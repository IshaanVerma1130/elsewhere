/**
 * Marks a lone "a" that is a letter, not the article: U+2060, a word joiner,
 * which shows as nothing and breaks nothing.
 *
 * A voice cannot tell the two apart. eSpeak says every lone "a" as the
 * article, so "a squared" came out "uh squared" and "4 a c" as "four uh c".
 * Only what wrote the words knows which it meant: the formula reader
 * (lib/epub/math-speech.ts) sets the mark, and the narration rules
 * (lib/adapters/normalizer/rules.ts) respell a marked letter for the voice.
 */
export const LETTER_MARK = '⁠'

/**
 * Each letter's name, spelt so eSpeak says it: checked letter by letter
 * against the phonemizer the voices use. "eigh" and not "a", which is the
 * article; "ef" and not "eff", which it spells out.
 */
const LETTER_NAMES: Record<string, string> = {
  a: 'eigh', b: 'bee', c: 'see', d: 'dee', e: 'ee', f: 'ef', g: 'gee', h: 'aitch', i: 'eye',
  j: 'jay', k: 'kay', l: 'ell', m: 'em', n: 'en', o: 'oh', p: 'pee', q: 'cue', r: 'ar', s: 'ess',
  t: 'tee', u: 'you', v: 'vee', w: 'double-you', x: 'ex', y: 'why', z: 'zee',
}

/**
 * An initialism as its letters' names: "EMA" -> "ee-em-eigh".
 *
 * Every other spelling leans on how eSpeak reads capitals and full stops,
 * and each of them broke somewhere. "E. M. A." ended on the article ("ee,
 * em, uh"). "E.M.A." held until something followed it - "E.M.A./S.M.A."
 * came out "ee em uh dot slash" - and its last full stop swallowed the one
 * that ended the sentence. Bare "EMA" is letters mid-clause and the word
 * "emma" before a comma or in a heading. Ordinary lowercase words have no
 * such moods: they are said the same wherever they stand.
 */
export function spellLetters(word: string): string {
  return word
    .toLowerCase()
    .split('')
    .map((c) => LETTER_NAMES[c] ?? c)
    .join('-')
}
