import { spellLetters } from '@/lib/text/letter-name'
import type { MappedText } from './mapped-text'

/**
 * Short words in capitals, said as what they are.
 *
 * eSpeak spells out any word of two or three capital letters when the
 * words round it are not capitals too: "the only way is to WIN" was
 * narrated "W, I, N", and a sweep of the dictionary found the same for
 * every such word (1,133 of them; four letters and up are read as words).
 * For an initialism that is right, and it is exactly as unreliable: before
 * a comma, or in a heading set in capitals, the same "EMA" is the word
 * "emma". So neither is left to it. A short word in capitals is decided
 * here - a word is lowercased, an initialism is written as its letters'
 * names - and it then reads the same wherever it stands.
 *
 * Longer words in capitals are left alone: eSpeak already reads "DESIRE"
 * and "NASA" as words.
 */

/** Two- and three-letter words that are words: emphasis, when set in capitals, not initials. */
const WORDS = new Set(
  (
    'am an as at be by do go he if in is it me my no of oh on or so to up us we hi ha ah ox ' +
    'the and for are but not you all any can had her was one our out day get has him his how man new now old see two ' +
    'way who boy did its let put say she too use dad mom act add age ago aid aim air arm art ask ate bad bag bar bed ' +
    'bet big bit box bus buy car cat cry cup cut die dig dog dry due ear eat egg end eye far fat few fit fix fly fun ' +
    'gas god got gun guy hat hit hot ice ill job joy key kid law lay leg lie lip lot low mad map may men met mix nor ' +
    'odd off oil own pay pen pet pie pin pop raw red rid row run sad saw sea set sex shy sin sir sit six sky son sun ' +
    'tax tea ten tie tip toe top toy try van war wet why win won yes yet zoo per via era ego awe owe beg bow hug wed ' +
    'cow pig hen fox bee ant ink owl oak elm ash ivy inn ore oar orb urn ebb elf eve eel emu ape ale ade arc ark apt ' +
    'ace axe icy ion ire irk oat ode oaf opt our ours spy ski spa flu gnu pro fee foe hue woe sue boo coo moo too woo ' +
    'who why she two fro thy thee you yea nay aye yep nah huh hey wow ugh yay boo shh hmm any ado ' +
    // Names that do not have a syllable's shape.
    'joe lee sue zoe mae rae leo ian eva ava ada amy ann eli ida abe ali uma ike'
  ).split(' '),
)

/**
 * Initialisms that have the shape of a word and are still said as letters.
 * Without these, the consonant-vowel-consonant rule below would read the
 * SEC as "sec".
 */
const SPELLED = new Set(
  'SEC DOD GOP MIT LED POW DOJ GED JFK FDR LBJ MLK NYC IRS IRA IPO CEO CFO COO CTO SAT LAX BBC CNN HIV FAQ DIY RIP VIP MIA DOA ROI KPI API USB URL PDF GPS ATM DNA RNA GDP GNP CPI PPI ETA UFO UAE USA'.split(' '),
)

/** Longer initialisms eSpeak tries to say as a word. */
const SPELLED_LONG = new Set('USSR UCLA YMCA NCAA NAACP NYPD LAPD NYSE FOMC HTML HTTP HTTPS AFAIK'.split(' '))

/** Read by eSpeak itself, or by another rule: titles, and what a full stop makes an abbreviation. */
const LEFT_ALONE = new Set('MR MRS MS DR JR SR ST VS MT CO INC LTD ETC OK TV'.split(' '))

/** Roman numerals are numbers, which the numeral rule and eSpeak read; "LI" and "MIX" are not worth guessing at. */
const ROMAN = /^(?=[IVXLC])C{0,3}(?:XC|XL|L?X{0,3})(?:IX|IV|V?I{0,3})$/

/** What follows "IT" when it is the department, not the pronoun. */
const IT_NOUN =
  /^[ \t]+(?:department|departments|team|teams|staff|industry|sector|support|infrastructure|systems?|professionals?|managers?|security|budgets?|services?|compan(?:y|ies)|consultants?|skills|jobs?|directors?|projects?|spending|workers?|firms?|guy|guys|people|strategy|costs?)\b/i
/** What follows "US" when it is the country. */
const US_NOUN =
  /^[ \t]+(?:[A-Z][a-z]|dollars?|government|economy|army|navy|military|troops|forces|presidents?|citizens?|markets?|stocks?|treasur(?:y|ies)|law|policy|history|soil|border|officials?|compan(?:y|ies)|firms?|based|exports?|imports?|inflation|bonds?|equities|banks?|states?)\b/

const VOWELS = 'AEIOU'
/** Consonant, vowel, consonant: the shape of a syllable, so more likely a word or a name ("JOE", "SAM") than initials. */
function isSyllable(word: string): boolean {
  return word.length === 3 && !VOWELS.includes(word[0]) && VOWELS.includes(word[1]) && !VOWELS.includes(word[2]) && word[2] !== 'Y'
}

/** Whether the rest of this sentence is in capitals too: a heading, or a line that is shouted. */
function shouted(full: string, offset: number, length: number): boolean {
  const before = full.slice(0, offset)
  const start = Math.max(before.lastIndexOf('\n'), before.lastIndexOf('. '), before.lastIndexOf('! '), before.lastIndexOf('? ')) + 1
  const tail = full.slice(offset + length)
  const stop = tail.search(/[.!?](?:\s|$)|\n/)
  const rest = before.slice(start) + (stop < 0 ? tail : tail.slice(0, stop))
  return /[A-Z]{2}/.test(rest) && !/[a-z]{2}/.test(rest)
}

export function applyCapitals(m: MappedText): MappedText {
  if (!/[A-Z]{2}/.test(m.text)) return m
  return m.replace(
    // Bounded by anything that is not part of a word, a number or a dotted abbreviation; a plural "s" may follow.
    /(?<![\w'’.&@/])([A-Z]{2,6})(s|['’]s|['’]S)?(?![\w&@]|\.[A-Za-z]|['’][A-RT-Za-rt-z])/g,
    (match: string, word: string, tail: string | undefined, offset: number, full: string) => {
      const after = full.slice(offset + match.length)
      const before = full.slice(Math.max(0, offset - 24), offset)
      const lower = word.toLowerCase()
      const ending = tail ? tail.toLowerCase() : ''
      const spell = () => spellLetters(word) + ending
      const say = () => lower + ending

      if (LEFT_ALONE.has(word)) return match
      // An abbreviation with its full stop ("NO. 5", "ST. PAUL") belongs to the abbreviation rule.
      if (word.length > 3) return SPELLED_LONG.has(word) || !/[AEIOUY]/.test(word) ? spell() : match
      if (ROMAN.test(word) && !WORDS.has(lower)) return match

      const loud = shouted(full, offset, match.length)
      switch (word) {
        case 'IT':
          // "the IT department", "works in IT."; otherwise the pronoun, stressed.
          if (!loud && (IT_NOUN.test(after) || /\b(?:in|the|an|our|your|their|corporate|enterprise|of)[ \t]+$/i.test(before))) return spell()
          return say()
        case 'US':
          if (/\b(?:the)[ \t]+$/i.test(before) || US_NOUN.test(after) || !loud) return spell()
          return say()
        // Beside a figure these were already read as the time and the era (the abbreviation rule).
        case 'AM':
        case 'AD':
        case 'OR':
        case 'IN':
        case 'ME':
        case 'HE':
        case 'HI':
        case 'OH':
          return say()
      }
      if (SPELLED.has(word)) return spell()
      if (WORDS.has(lower) || isSyllable(word)) return say()
      return spell()
    },
  )
}
