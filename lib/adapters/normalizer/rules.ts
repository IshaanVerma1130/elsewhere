import type { TextNormalizer, NormalizeResult } from './types'
import { LETTER_MARK, spellLetters } from '@/lib/text/letter-name'
import { MappedText, normalizeRulesWithMap } from './mapped-text'
import { applyDomains } from '@/lib/text/narration/normalize'
import { applyCapitals } from './capitals'
import { applyMoney, applyNumbers, toOrdinal } from './numbers'

export { applyCapitals } from './capitals'
export { applyMoney, applyNumbers } from './numbers'

const MONTHS: [string, string][] = [
  ['Jan', 'January'], ['Feb', 'February'], ['Mar', 'March'], ['Apr', 'April'], ['Jun', 'June'], ['Jul', 'July'],
  ['Aug', 'August'], ['Sept', 'September'], ['Sep', 'September'], ['Oct', 'October'], ['Nov', 'November'], ['Dec', 'December'],
]

const ABBREVIATIONS: [RegExp, string][] = [
  [/\be\.g\./gi, 'for example'],
  [/\bi\.e\./gi, 'that is'],
  [/\betc\./gi, 'and so on'],
  [/\bvs\./gi, 'versus'],
  [/\bapprox\./gi, 'approximately'],
  // In a heading set in capitals a title is still a title.
  [/\b(?:Mrs|MRS)\./g, 'Missus'],
  [/\b(?:Mr|MR)\./g, 'Mister'],
  [/\bMs\./g, 'Miz'],
  [/\b(?:Dr|DR)\./g, 'Doctor'],
  [/\b(?:Prof|PROF)\./g, 'Professor'],
  // Only before a figure: "No. 5" is a number, "No." ends a refusal. Left
  // alone, the full stop was read as the end of a sentence: "no. Five."
  [/\b(?:Nos|NOS)\.(?=[ \t]?\d)/g, 'Numbers'],
  [/\b(?:No|NO)\.(?=[ \t]?\d)/g, 'Number'],
  [/\bpp\.(?=[ \t]?\d)/g, 'pages'],
  [/\bp\.(?=[ \t]?\d)/g, 'page'],
  [/\b(?:Fig|FIG)\.(?=[ \t]?\d)/g, 'Figure'],
  [/\b(?:Vol|VOL)\.(?=[ \t]?[\dIVX])/g, 'Volume'],
  // A month before a date. The full stop was read as the end of a sentence: "Jan. Five."
  ...MONTHS.map(([short, full]): [RegExp, string] => [new RegExp(String.raw`\b${short}\.(?=[ \t]?\d)`, 'g'), full]),
  [/\bPh\.[ \t]?D\.?(?![A-Za-z])/g, spellLetters('PhD')],
  // Beside a figure, capitals that would otherwise be the words "am" and "ad".
  [/(?<=\d[ \t]?)AM\b/g, 'eigh-em'],
  [/(?<=\d[ \t]?)PM\b/g, 'pee-em'],
  [/(?<=\d[ \t]?)AD\b|\bAD(?=[ \t]?\d)/g, 'eigh-dee'],
  // After a name and not before one, it is the street: "St. James St." was "Saint James Saint".
  [/(?<=[A-Z][a-z]+ )St\.(?![ \t]+[A-Z])/g, 'Street'],
  [/\bSt\./g, 'Saint'],
  [/\bCh\./g, 'Chapter'],
]

const ROMAN: Record<string, string> = {
  I: 'One', II: 'Two', III: 'Three', IV: 'Four', V: 'Five',
  VI: 'Six', VII: 'Seven', VIII: 'Eight', IX: 'Nine', X: 'Ten',
  XI: 'Eleven', XII: 'Twelve', XIII: 'Thirteen', XIV: 'Fourteen', XV: 'Fifteen',
  XVI: 'Sixteen', XVII: 'Seventeen', XVIII: 'Eighteen', XIX: 'Nineteen', XX: 'Twenty',
}

/**
 * Every abbreviation pattern consumes the trailing "." as part of the match
 * (so "Dr." becomes "Doctor" with no dangling period when a name follows).
 * That is correct mid-sentence, but if the abbreviation is *itself* the end
 * of a sentence or paragraph (e.g. an address ending in "...Elm St." or a
 * list ending in "...etc."), dropping the period would silently splice the
 * abbreviation's sentence into whatever text follows — the same class of
 * bug phase 1 hit with sentence splitting on "Dr.". We detect that case by
 * looking at what immediately follows the match: if there is nothing left
 * (allowing inline whitespace and closing punctuation like ")", "]", a
 * closing quote, etc. — none of which change whether the sentence ended),
 * or the next thing is a line break, the abbreviation was a genuine
 * sentence/paragraph terminator, so we re-append a period.
 */
const TRAILING_CLOSERS = /^[ \t)\]}"'»”’]*/
function isSentenceTerminal(after: string): boolean {
  const inlineTail = after.replace(TRAILING_CLOSERS, '')
  return inlineTail.length === 0 || inlineTail.startsWith('\n')
}

export function applyAbbreviations(m: MappedText): MappedText {
  for (const [pattern, replacement] of ABBREVIATIONS) {
    m.replace(pattern, (match: string, ...args: unknown[]) => {
      const offset = args[args.length - 2] as number
      const full = args[args.length - 1] as string
      const after = full.slice(offset + match.length)
      return isSentenceTerminal(after) ? `${replacement}.` : replacement
    })
  }
  return m
}

export const expandAbbreviations = (text: string): string =>
  applyAbbreviations(new MappedText(text)).text

/**
 * A lone "I" straight after a structural word is ambiguous: "Chapter I" is a
 * numeral, but "Chapter I am here" is the pronoun, and expanding that to
 * "Chapter One am here" corrupts the sentence permanently (normalization is
 * persisted once, so undoing it costs a re-synthesis). A following lowercase
 * word is the tell — a numeral is never followed by one, while the pronoun
 * almost always is ("I am", "I was", "I had"). The guard is scoped to the
 * SINGLE-character numeral: "Chapter IV begins" is multi-character, so it is
 * untouched, as are "Chapter I" at end of line and "Chapter I: The Beginning".
 */
const LOWERCASE_WORD_FOLLOWS = /^[ \t]+[a-z]/

const capitalize = (word: string) => word[0].toUpperCase() + word.slice(1)

/** The words a numeral follows when it numbers a part of a book, as a heading, a sentence or a shout would set them. */
const STRUCTURAL = ['Chapter', 'Part', 'Book', 'Volume', 'Act', 'Section', 'Appendix']
  .flatMap((w) => [w, w.toLowerCase(), w.toUpperCase()])
  .join('|')

export function applyRomanNumerals(m: MappedText): MappedText {
  // Wars and regnal names. The names are a closed list and the numerals are
  // multi-character (or "World War I"), so none can be a pronoun or a letter:
  // "Malcolm X" and "Vitamin D" are untouched because they match neither.
  m.replace(
    /\b(World\s+War|(?:King|Queen|Pope|Emperor|Tsar|Czar|Louis|Henry|Edward|George|Richard|William|Charles|James|John|Elizabeth|Napoleon|Philip|Frederick|Alexander|Peter|Leo|Pius|Benedict|Gregory|Clement|Urban|Innocent|Paul)(?:\s+[A-Z][a-z]+)?)\s+(I{1,3}|IV|VI{1,3}|IX|XI{1,3}|XIV|XV|XVI{1,3}|XIX|XX)\b/g,
    (match: string, label: string, numeral: string) => {
      const war = /^World/.test(label)
      if (numeral === 'I' && !war) return match
      const word = ROMAN[numeral]
      if (!word) return match
      // A war is numbered; a king is "the Eighth".
      return war ? `${label} ${word}` : `${label} the ${capitalize(toOrdinal(word.toLowerCase()))}`
    },
  )
  // Only after a structural word, so the pronoun "I" and "Vitamin D" survive.
  return m.replace(
    new RegExp(String.raw`\b(${STRUCTURAL})\s+([IVXLC]+)\b`, 'g'),
    (match: string, label: string, numeral: string, offset: number, full: string) => {
      const word = ROMAN[numeral]
      if (!word) return match
      if (numeral === 'I' && LOWERCASE_WORD_FOLLOWS.test(full.slice(offset + match.length))) {
        return match
      }
      return `${label} ${word}`
    },
  )
}

export const expandRomanNumerals = (text: string): string =>
  applyRomanNumerals(new MappedText(text)).text

export const expandNumbers = (text: string): string => applyNumbers(applyMoney(new MappedText(text))).text

/**
 * Measurement abbreviations, as [singular, plural].
 *
 * Deliberately NOT exhaustive. Every entry here is a bet that a token after a
 * number is a unit and not a word, and normalization is persisted once - a
 * wrong bet is baked into the book until someone clears the text and
 * re-synthesizes. So this covers what a book of travel and measurement
 * actually uses and stops.
 *
 * "in" is the conspicuous absence. It is a preposition far more often than an
 * inch ("6 in the morning"), and there is no reliable tell between them.
 */
const UNITS: Record<string, [string, string]> = {
  ft: ['foot', 'feet'],
  mi: ['mile', 'miles'],
  yd: ['yard', 'yards'],
  km: ['kilometer', 'kilometers'],
  cm: ['centimeter', 'centimeters'],
  mm: ['millimeter', 'millimeters'],
  m: ['meter', 'meters'],
  kg: ['kilogram', 'kilograms'],
  lbs: ['pound', 'pounds'],
  lb: ['pound', 'pounds'],
  oz: ['ounce', 'ounces'],
  mph: ['mile per hour', 'miles per hour'],
}

/** What a figure followed by a bare "m" counts, when the "m" is millions. */
const COUNTED_IN_MILLIONS =
  'people|users|customers|subscribers|followers|viewers|views|shares|barrels|copies|units|tons|tonnes|jobs|votes|downloads|homes|households|americans|workers|members|visitors|readers|listeners|passengers|vehicles|cars|devices|accounts'

// Longest first, so "km" is never matched as "m" with a stray "k" before it,
// and "lbs" never as "lb" with a stray "s".
const UNIT_ALTERNATION = Object.keys(UNITS)
  .sort((a, b) => b.length - a.length)
  .join('|')

/** Words that make a figure with "M" or "B" a count: volume, shares, a float. */
const COUNTED_NEAR = String.raw`\b(?:[Vv]olume|[Ff]loat|[Ss]hares?|[Cc]ontracts|[Ll]ots|[Tt]urnover|[Mm]arket cap|[Oo]pen interest|[Oo]utstanding)\b`
const COUNTED_NEAR_AFTER = String.raw`(?:[Ss]hares?|[Cc]ontracts|[Ll]ots|[Vv]olume|[Ff]loat)\b`

/** A quantity: comma-grouped or plain, optionally with a decimal part. */
const QUANTITY = String.raw`\d(?:[\d,]*\d)?(?:\.\d+)?`

/**
 * Speaks measurements instead of spelling their abbreviations.
 *
 * "14,327 ft" was narrated as the letters "ft", which is not how anyone reads
 * that sentence aloud.
 *
 * Two guards do the real work. A unit must follow a NUMBER, so the "m" in
 * "the m in maybe" is left alone; and it must end on a word boundary, so
 * "5 minutes" does not become "5 meterinutes" - a corruption that would be
 * persisted and then narrated. The trailing period of "14,327 ft." is
 * deliberately not consumed: swallowing it would splice that sentence into
 * the next one, which is exactly the bug expandAbbreviations guards against.
 */
export function applyUnits(m: MappedText): MappedText {
  if (!/\d/.test(m.text)) return m
  return (
    m
      // Before the units, what looks like one and is not: "4m people" is
      // four million of them, not four meters, and "3.2bn" is a magnitude.
      .replace(new RegExp(String.raw`(${QUANTITY})[ \t]?(bn|mn|tn)\b`, 'g'), (_m, quantity: string, mag: string) =>
        `${quantity} ${{ bn: 'billion', mn: 'million', tn: 'trillion' }[mag]}`,
      )
      .replace(
        new RegExp(String.raw`(${QUANTITY})[ \t]?m\b(?=[ \t]+(?:${COUNTED_IN_MILLIONS})\b)`, 'g'),
        (_m, quantity: string) => `${quantity} million`,
      )
      // "12.4M" and "3.1B" beside a count of shares: a magnitude, not a letter.
      // Only where the sentence is about what is counted (a "5M" on a door is
      // a room), looking back and ahead within one sentence.
      .replace(
        new RegExp(String.raw`(?<![\w.$£€¥₹])(${QUANTITY})([MBT])(?!\w)(?:(?<=${COUNTED_NEAR}[^!?;\n]{0,80})|(?=[^!?;\n]{0,40}\b${COUNTED_NEAR_AFTER}))`, 'g'),
        (_m, quantity: string, mag: string) => `${quantity} ${{ M: 'million', B: 'billion', T: 'trillion' }[mag]}`,
      )
      // "3x faster", "a 10x return".
      .replace(new RegExp(String.raw`(?<![\w.])(${QUANTITY})x\b`, 'g'), (_m, quantity: string) => `${quantity} times`)
      // "9.58s": only after a decimal, where an "s" cannot be a plural or a decade.
      .replace(/(?<![\w.])(\d+\.\d+)s\b/g, (_m, quantity: string) => `${quantity} seconds`)
      // A height: 6'2" is "6 foot 2".
      .replace(/(?<![\w.])(\d{1,2})['’′][ \t]?(\d{1,2})["”″]/g, (_m, feet: string, inches: string) => `${feet} foot ${inches}`)
      .replace(
        new RegExp(String.raw`(${QUANTITY})\s*(${UNIT_ALTERNATION})\b`, 'g'),
        (_m, quantity: string, unit: string) => {
          const [singular, plural] = UNITS[unit]
          // Exactly one is singular; "1.0" and "1.5" are not, which is how
          // English treats them too.
          return `${quantity} ${quantity === '1' ? singular : plural}`
        },
      )
      .replace(
        new RegExp(String.raw`(${QUANTITY})\s*°\s*([CF])\b`, 'g'),
        (_m, quantity: string, scale: string) =>
          `${quantity} degrees ${scale === 'C' ? 'Celsius' : 'Fahrenheit'}`,
      )
      // A bare degree sign, once the named scales above have had their turn.
      .replace(
        new RegExp(String.raw`(${QUANTITY})\s*°`, 'g'),
        (_m, quantity: string) => `${quantity} degrees`,
      )
  )
}

export const expandUnits = (text: string): string => applyUnits(new MappedText(text)).text

/**
 * Gives a bracketed aside the pause a reader would give it.
 *
 * Kokoro's phonemizer drops brackets entirely, so "Mount Giluwe (14,327 ft)"
 * was narrated as one unbroken stretch with no break before the aside at all.
 * A comma is what a person does with the same text, and it is the one piece
 * of punctuation the model reliably renders as a short pause.
 *
 * The cleanup afterwards matters as much as the substitution. Left alone this
 * produces ",." at the end of a sentence, a comma opening a paragraph, and
 * doubled commas where an aside sat next to one - each of which the model
 * would dutifully voice as a stumble.
 */
export function applySoftenParentheticals(m: MappedText): MappedText {
  const current = m.text
  if (!current.includes('(') && !current.includes(')')) return m
  return (
    m
      .replace(/[()]/g, () => ', ')
      // Inline whitespace only, never \s: collapsing a newline here would
      // merge two paragraphs, and the segment planner splits on exactly those.
      .replace(/[ \t]+,/g, () => ',')
      .replace(/,(?:[ \t]*,)+/g, () => ',')
      // A comma has nothing to add immediately before other punctuation.
      .replace(/,[ \t]*([.,!?;:])/g, (_m, punct: string) => punct)
      // ...nor immediately after a sentence has already ended.
      .replace(/([.!?])[ \t]*,[ \t]*/g, (_m, end: string) => `${end} `)
      // ...nor at the start of a paragraph or of the text itself.
      .replace(/(\n[ \t]*),[ \t]*/g, (_m, lead: string) => lead)
      .replace(/^[ \t]*,[ \t]*/, () => '')
      .replace(/[ \t]{2,}/g, () => ' ')
      .replace(/[ \t]+\n/g, () => '\n')
      // A closing bracket at the very end leaves its comma-and-space behind,
      // e.g. "(Later, he returned.)" -> "Later, he returned. ".
      .replace(/[ \t]+$/, () => '')
  )
}

export const softenParentheticals = (text: string): string =>
  applySoftenParentheticals(new MappedText(text)).text

/**
 * Top-level domains common enough to be worth recognising.
 *
 * A list, not a pattern, because "anything.anything" is most of English
 * once a sentence ends without a space - "fine.The next morning" would
 * otherwise be read out as a web address.
 */
const TLD =
  '(?:com|org|net|edu|gov|mil|int|io|ai|app|dev|co|uk|us|ca|au|de|fr|nl|se|no|es|it|jp|cn|in|ru|ch|info|biz|me|tv|news|blog|xyz)'

const WEB_ADDRESS = new RegExp(
  String.raw`\b(?:https?:\/\/)?(?:www\.)?[a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)*\.${TLD}\b(?:\/[^\s]*)?`,
  'gi',
)

/**
 * Web addresses, said the way a person would say them.
 *
 * Two separate faults met here. The text used to have its URLs deleted
 * outright before anyone saw them, and what survived - a bare host like
 * "Stockcharts.com", which no scheme or www marked as an address - reached
 * the voice with its full stop intact and came out as "stockcharts com",
 * the dot simply swallowed.
 *
 * The path is dropped rather than spelled. "slash a slash b question mark
 * c equals d" is not information anyone can hold, and the host is the part
 * of an address that means something aloud.
 */
export function applyWebAddresses(m: MappedText): MappedText {
  if (!/[a-z0-9]\.[a-z]/i.test(m.text)) return m
  return m.replace(WEB_ADDRESS, (match) => {
    const host = match
      .replace(/^https?:\/\//i, '')
      .replace(/^www\./i, '')
      .split(/[/?#]/)[0]
    // A trailing dot belongs to the sentence, not to the address.
    return host.replace(/\.$/, '').split('.').join(' dot ')
  })
}

export const speakWebAddresses = (text: string): string =>
  applyWebAddresses(new MappedText(text)).text

/**
 * Gives a dash the pause a reader would give it.
 *
 * Piper's phonemizer drops dashes, so "That's good—we want" ran together with
 * no break at all; a comma is the one mark every engine renders as a pause.
 * Only dashes that stand between clauses are touched: an em or en dash, a
 * spaced hyphen, or a double hyphen. A hyphen with a letter or digit on both
 * sides ("10-day", "well-known") is a compound and stays one word.
 */
export function applyDashes(m: MappedText): MappedText {
  return m
    .replace(/[ \t]*(?:—|–|--+)[ \t]*/g, () => ', ')
    .replace(/[ \t]+-[ \t]+/g, () => ', ')
    // A dash already beside other punctuation adds nothing to it.
    .replace(/,[ \t]*,/g, () => ',')
    .replace(/,[ \t]*([.!?;:])/g, (_m, punct: string) => punct)
    // ...and a leading dialogue dash has nothing before it to pause from.
    .replace(/(^|\n)[ \t]*,[ \t]*/g, (_m, lead: string) => lead)
}

export const softenDashes = (text: string): string => applyDashes(new MappedText(text)).text

/** Words before "lives" that make it the plural of life: "their lives", "saved lives". */
const LIFE_MARKERS = new Set(
  (
    'my your his her its our their whose the these those many few several all both some no any other own ' +
    'daily busy private personal entire whole human innocent countless numerous past future ' +
    'save saved saving lose lost losing risk risked risking change changed changing ruin ruined ' +
    'touch touched transform transformed improve improved live lived living ' +
    'two three four five six seven eight nine ten hundreds thousands millions'
  ).split(' '),
)

/** Words before "live" that make it the adjective: "a live trade", "is live on air", "went live". */
const ON_AIR_MARKERS = new Set(
  (
    'a an the is are was were be been being am go goes going went gone stay stays stayed staying ' +
    'remain remains remained broadcast broadcasting stream streamed streaming trade traded trading ' +
    'play played playing perform performed performing'
  ).split(' '),
)

/** Words after "live" or "lives" that make it the verb, to dwell: "lives between", "live on hope". */
const DWELLING = new Set(
  (
    'in on at between within inside outside near with among amongst under above below beneath beyond ' +
    'by off here there alone together forever close far nearby next where across along around behind through ' +
    'for out'
  ).split(' '),
)

/** Words before "he read" that make it the bare verb, not the past tense: "did he read", "let her read". */
const BARE_VERB_BEFORE = new Set(
  'did does do will would can could should shall may might must let lets make makes made help helps helped watch watched saw see hear heard have has had to'.split(' '),
)

const keepCase = (match: string, said: string) => (/^[A-Z]/.test(match) ? said[0].toUpperCase() + said.slice(1) : said)

/**
 * Words spelt alike and said differently, where the words beside them say
 * which is meant and eSpeak guesses the other.
 *
 * Each was run through the phonemizer first: it already gets "have read",
 * "they object", "to record", "a present" and most others right, so they
 * are not here. What is here is what it got wrong ("he read the letter" in
 * the present tense, "a lead pipe" that leads, "close the door" as near,
 * "tear the paper" as weeping), each matched only in a setting that cannot
 * be the other word, and respelt with a spelling checked to say it.
 */
const RESPELLINGS: [RegExp, (match: string, ...groups: string[]) => string][] = [
  // "he read", with no "s", is the past tense: the present would be "he reads".
  [
    /(?<![\w'’])(?:([A-Za-z]+)[ \t]+)?(he|she|it)[ \t]+read(?![\w'’])/gi,
    (match, before) => (before && BARE_VERB_BEFORE.has(before.toLowerCase()) ? match : `${match.slice(0, -4)}red`),
  ],
  [/(?<![\w'’])(widely|well|little|best|most)[ \t-]read(?![\w'’])/gi, (match) => `${match.slice(0, -4)}red`],
  // The metal.
  [
    /(?<![\w'’])lead(?=[ \t-](?:pipes?|paint|poisoning|bullets?|shot|weights?|acid|ore|mines?|foil|crystal|levels|exposure|contamination|free|lined|based|sheets?|balls?|pellets?|coffin|pencils?)(?![\w'’]))/gi,
    (match) => keepCase(match, 'led'),
  ],
  [/(?<![\w'’])((?:made|full|heavy as|sheets?|traces?|amounts?|pounds?|tons?|pieces?) of )lead(?![\w'’-])/gi, (_m, lead) => `${lead}led`],
  // To turn, not the weather.
  [/(?<![\w'’])((?:roads?|paths?|rivers?|streets?|trails?|streams?|stairs|lanes?|tracks?)[ \t]+)wind(s?)(?![\w'’])/gi, (_m, lead, s) => `${lead}wine${s || 'd'}`],
  [/(?<![\w'’])wind(?=[ \t]+(?:its|their|his|her|our|my|your)[ \t]+way(?![\w'’]))/gi, (match) => keepCase(match, 'wined')],
  [
    /(?<![\w'’])(?<!\b(?:a|the|his|her|my|your|their|flesh|head|chest|gunshot|bullet|stab|knife|open|deep|mortal|fatal|old|fresh|war|entry|exit)[ \t])wound(?=[ \t]+(?:the|his|her|its|a|an|it|them|down|through|back|along|tightly|slowly)(?![\w'’]))/gi,
    (match) => keepCase(match, 'wownd'),
  ],
  // Tiny, not sixty seconds.
  [
    /(?<![\w'’])minute(?=[ \t]+(?:details?|particles?|amounts?|quantit(?:y|ies)|differences?|fractions?|traces?|changes?|scale|proportions?|examination|inspection|scrutiny|adjustments?|variations?)(?![\w'’]))/gi,
    (match) => keepCase(match, 'my-newt'),
  ],
  // To shut, not near.
  [
    /(?<![\w'’])(?<!\b(?:a|the|very|so|too|quite|as|how|that|pretty|really|extremely|fairly|is|are|was|were|be|been|stay|stayed|come|came|get|got|draw|drew)[ \t])close(?=[ \t]+(?:the|a|an|his|her|its|their|my|your|our|this|that|these|those|it|them|up|down|off|out)(?![\w'’]))/gi,
    (match) => keepCase(match, 'cloze'),
  ],
  // To rip, not to weep.
  [
    /(?<![\w'’])(?<!\b(?:a|single|one|every|each|shed|lone)[ \t])tear(?=[ \t]+(?:the|a|an|it|them|up|down|apart|off|out|into|open|through|away|his|her|its|their|my|your|this|that|him|me|us|you)(?![\w'’]))/gi,
    (match) => keepCase(match, 'tare'),
  ],
  // To bend at the waist, and the front of a ship.
  [/(?<![\w'’])((?:take|took|takes|taking|taken)[ \t]+(?:a|his|her|their|another|my|your|our|a final|a deep)[ \t]+)bow(?![\w'’])/gi, (_m, lead) => `${lead}bough`],
  [/(?<![\w'’])bow(?=[ \t]+of[ \t]+(?:the|a|his|her|our|their)[ \t]+(?:ship|boat|vessel|canoe|yacht|ferry)(?![\w'’]))/gi, (match) => keepCase(match, 'bough')],
  // The fish.
  [/(?<![\w'’])((?:sea|striped|largemouth|smallmouth|black|rock|white|spotted)[ \t]+)bass(?![\w'’])/gi, (_m, lead) => `${lead}bas`],
  [/(?<![\w'’])((?:he|she|they|i|we|it)[ \t]+)dove(?![\w'’])/gi, (_m, lead) => `${lead}dohv`],
  // Vegetables, and rubbish.
  [/(?<![\w'’])((?:fresh|local|organic|farm|garden|seasonal|grocery)[ \t]+)produce(?![\w'’])/gi, (_m, lead) => `${lead}proh-duce`],
  [/(?<![\w'’])((?:household|domestic|kitchen|garden)[ \t]+)refuse(?![\w'’])/gi, (_m, lead) => `${lead}ref-use`],
]

function applyRespellings(m: MappedText): MappedText {
  for (const [pattern, said] of RESPELLINGS) m.replace(pattern, said)
  return m
}

/**
 * "live" and "lives" the verb (to dwell) said as the verb.
 *
 * eSpeak guesses from the word before: right after a pronoun or "to" ("it
 * lives", "they live", "to live") but after a noun it says the plural of
 * life and the adjective, so "value lives between these two lines" came
 * out "value lyves" and "prices live above value" rhymed with "five".
 * Respelt "livz" and "liv" where the word after is where something dwells
 * and the word before is not one that makes it a noun ("their lives in
 * the city") or an adjective ("is live on air"). A sentence that opens on
 * "Live with it" is the verb too. Quotes round the word, as in value
 * "lives" between, are allowed for.
 */
export function applyHeteronyms(m: MappedText): MappedText {
  applyRespellings(m)
  return m.replace(/(?<![\w'’])[Ll]ives?(?![\w'’])/g, (match: string, offset: number, full: string) => {
    const after = /^["“”‘’]?[ \t]+([A-Za-z]+)/.exec(full.slice(offset + match.length, offset + match.length + 40))
    if (!after || !DWELLING.has(after[1].toLowerCase())) return match
    const plural = match.endsWith('s')
    const before = /(?<![\w'’])([A-Za-z]+(?:['’]s?)?)[ \t]*["“”‘’]?[ \t]*$/.exec(full.slice(Math.max(0, offset - 40), offset))?.[1]
    if (before) {
      if (plural && /['’]s?$/.test(before)) return match
      if ((plural ? LIFE_MARKERS : ON_AIR_MARKERS).has(before.toLowerCase())) return match
    } else if (plural) {
      // "Lives in the balance": with no subject before it, the noun.
      return match
    }
    const said = plural ? 'livz' : 'liv'
    return match[0] === 'L' ? `L${said.slice(1)}` : said
  })
}

/**
 * A letter "a" said as the letter.
 *
 * eSpeak reads a lone "a" as the article wherever it stands, so a formula's
 * "a squared" was narrated "uh squared". Whatever wrote the words marks the
 * letter (LETTER_MARK); here it is respelt as its name. Unmarked text is
 * untouched, so everything narrated before this normalizes as it did.
 */
export function applyLetterNames(m: MappedText): MappedText {
  return m.replace(new RegExp(`(?<![\\w'’])[Aa]${LETTER_MARK}`, 'g'), () => 'eigh')
}

/**
 * The rules that hold in any language: they only turn punctuation a voice
 * drops into a comma it pauses at. Everything else in applyRules writes
 * English words, so it is all a voice of another language is given.
 */
export function applyPauses(m: MappedText): MappedText {
  applyDashes(m)
  return applySoftenParentheticals(m)
}

/**
 * The whole English rules pipeline over a MappedText, in the order that matters.
 *
 * Units before parentheticals, so a measurement inside an aside is already
 * words by the time the brackets become commas.
 * Addresses FIRST. Every rule after this one reads full stops and digits as
 * punctuation and numbers, and a host is neither: left until later,
 * "example.co.uk" has already been part-rewritten by the abbreviation and
 * number passes.
 * Domain shorthand next, ahead of dashes and numbers: "-DI" and "20-EMA" are
 * read by the dash and number rules as punctuation and quantities, and
 * "R:R" and "P&L" as neither.
 */
export function applyRules(m: MappedText): MappedText {
  applyWebAddresses(m)
  applyDomains(m)
  applyHeteronyms(m)
  applyLetterNames(m)
  applyAbbreviations(m)
  applyRomanNumerals(m)
  // Money before units ("$4m" is four million dollars, not four meters of
  // them), units before numbers (a unit is found by the figure before it),
  // and numbers before dashes: "1939–1945" is a range, said with "to", and
  // the dash rule would make a pause of it.
  applyMoney(m)
  applyUnits(m)
  applyNumbers(m)
  m.replace(/\s&\s/g, () => ' and ')
  // After every rule that reads capitals as what they are (a domain's
  // shorthand, a numeral, a title): what is left is a word or initials.
  applyCapitals(m)
  return applyPauses(m)
}

export class RulesNormalizer implements TextNormalizer {
  readonly id = 'rules'

  async normalize(text: string): Promise<NormalizeResult> {
    // Pure string rewriting with no network and no model: it cannot fail
    // part-way, so it is never degraded.
    if (!text) return { text: '', degraded: false }
    return { text: normalizeRulesWithMap(text).text, degraded: false }
  }
}
