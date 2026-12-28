import { describe, it, expect } from 'vitest'
import { MappedText } from '../mapped-text'
import {
  applyCapitals,
  RulesNormalizer,
  applyHeteronyms,
  expandRomanNumerals,
  expandAbbreviations,
  expandNumbers,
  expandUnits,
  softenParentheticals,
  softenDashes,
} from '../rules'

const normalizer = new RulesNormalizer()
// Unwraps NormalizeResult so these stay assertions about the text itself.
const run = async (text: string) => (await normalizer.normalize(text)).text

describe('expandAbbreviations', () => {
  it('expands common Latin abbreviations', () => {
    expect(expandAbbreviations('Fruit, e.g. apples.')).toContain('for example')
    expect(expandAbbreviations('Fruit, i.e. apples.')).toContain('that is')
    expect(expandAbbreviations('Apples, etc.')).toContain('and so on')
  })

  it('expands titles', () => {
    expect(expandAbbreviations('Dr. Smith')).toBe('Doctor Smith')
    expect(expandAbbreviations('Mr. Smith')).toBe('Mister Smith')
    expect(expandAbbreviations('Mrs. Smith')).toBe('Missus Smith')
  })

  it('expands vs. and approx.', () => {
    expect(expandAbbreviations('A vs. B')).toBe('A versus B')
    expect(expandAbbreviations('approx. 10')).toContain('approximately')
  })

  it('leaves ordinary words alone', () => {
    expect(expandAbbreviations('The doctor arrived.')).toBe('The doctor arrived.')
    expect(expandAbbreviations('Misters and misses.')).toBe('Misters and misses.')
  })

  it('keeps the period when the abbreviation ends a sentence', () => {
    expect(expandAbbreviations('He lived on Elm St.')).toBe('He lived on Elm Street.')
  })

  it('keeps the period when a closing bracket follows a sentence-ending abbreviation', () => {
    // Regression: a trailing ')' (or other closer) after the abbreviation
    // used to hide the fact that it was a sentence end, dropping the period.
    expect(expandAbbreviations('(see the map, etc.)')).toBe('(see the map, and so on.)')
  })

  it('keeps the period when a closing quote follows a sentence-ending abbreviation', () => {
    expect(expandAbbreviations('She said, "I live on Elm St."')).toBe(
      'She said, "I live on Elm Street."',
    )
  })
})

describe('expandRomanNumerals', () => {
  it('expands a chapter numeral', () => {
    expect(expandRomanNumerals('Chapter IV')).toBe('Chapter Four')
    expect(expandRomanNumerals('Chapter XII')).toBe('Chapter Twelve')
    expect(expandRomanNumerals('Part III')).toBe('Part Three')
  })

  it('only fires after a structural word', () => {
    expect(expandRomanNumerals('I am here.')).toBe('I am here.')
    expect(expandRomanNumerals('Vitamin D')).toBe('Vitamin D')
  })

  it('leaves unknown numerals untouched', () => {
    expect(expandRomanNumerals('Chapter MMXV')).toBe('Chapter MMXV')
  })

  // The rules normalizer is the default (NORMALIZER_PROVIDER=rules), the
  // pronoun "I" is pervasive in prose, and normalization is persisted once —
  // so 'Chapter One am here' would be a permanent corruption costing a
  // re-synthesis to undo. The guard keys on a following LOWERCASE word and is
  // scoped to the single-character numeral, so the three genuine-numeral
  // shapes below are all still expanded.
  it('leaves a lone "I" alone when it is the pronoun', () => {
    expect(expandRomanNumerals('Chapter I am here')).toBe('Chapter I am here')
  })

  it('still expands a multi-character numeral before a lowercase word', () => {
    expect(expandRomanNumerals('Chapter IV begins')).toBe('Chapter Four begins')
  })

  it('still expands a lone "I" at the end of a line', () => {
    expect(expandRomanNumerals('Chapter I')).toBe('Chapter One')
    expect(expandRomanNumerals('Chapter I\nThe story starts')).toBe(
      'Chapter One\nThe story starts',
    )
  })

  it('still expands a lone "I" before a title', () => {
    expect(expandRomanNumerals('Chapter I: The Beginning')).toBe(
      'Chapter One: The Beginning',
    )
  })
})

describe('expandNumbers', () => {
  it('says a year as a year and a quantity as a quantity', () => {
    // Regression: left as digits, "In 1879" was narrated "one thousand
    // eight hundred seventy nine" and 1905 as "nineteen hundred five".
    expect(expandNumbers('In 1879 he was born, and in 1905 and 2008 and 2024.')).toBe(
      'In eighteen seventy-nine he was born, and in nineteen oh five and two thousand eight and twenty twenty-four.',
    )
    // The same figures counting something are not years.
    expect(expandNumbers('He led 1879 horses and 1,879 men.')).toBe(
      'He led one thousand eight hundred seventy-nine horses and one thousand eight hundred seventy-nine men.',
    )
    expect(expandNumbers('The 1990s, the ’90s and the 1800s.')).toBe('The nineteen nineties, the nineties and the eighteen hundreds.')
  })

  it('says a range with "to", never "dash"', () => {
    expect(expandNumbers('From 1914-1918, 1939–45, pages 10-12.')).toBe(
      'From nineteen fourteen to nineteen eighteen, nineteen thirty-nine to forty-five, pages ten to twelve.',
    )
  })

  it('says money as an amount of something, in the order it is said', () => {
    // Regressions: "$1.2 trillion" came out "1.2 dollars trillion", "$1"
    // as "1 dollars", "$0.99" as "0 dollars and 99 cents".
    expect(expandNumbers('$1.2 trillion, $2.5M, $5bn and $10K')).toBe(
      'one point two trillion dollars, two point five million dollars, five billion dollars and ten thousand dollars',
    )
    expect(expandNumbers('$1, $5.99, $0.99 and $1,234.56')).toBe(
      'one dollar, five dollars and ninety-nine cents, ninety-nine cents and one thousand two hundred thirty-four dollars and fifty-six cents',
    )
    expect(expandNumbers('£100, €50, ₹500, C$20, 50p and $5-$10')).toBe(
      'one hundred pounds, fifty euros, five hundred rupees, twenty Canadian dollars, fifty pence and five dollars to ten dollars',
    )
  })

  it('handles thousands-separated and plain amounts without stranding digits', () => {
    // Regressions: '$1,234.56' -> '1 dollars,234.56', and '$1234' -> '123 dollars4'.
    expect(expandNumbers('$1,234')).toBe('one thousand two hundred thirty-four dollars')
    expect(expandNumbers('$12345')).toBe('twelve thousand three hundred forty-five dollars')
    expect(expandNumbers('I paid $7 and $1,500.')).toBe('I paid seven dollars and one thousand five hundred dollars.')
  })

  it('leaves a malformed comma group untouched rather than guessing', () => {
    // A comma not followed by exactly three digits is not a thousands
    // group; part-reading it gave '1 dollars,23' and '1234 dollars5'.
    expect(expandNumbers('$1,23')).toBe('$1,23')
    expect(expandNumbers('$1,2345')).toBe('$1,2345')
  })

  it('says times, ordinals, fractions, percentages and decimals', () => {
    // Each was read as its symbols: "nine zero five", "one hundred th",
    // "one slash two", and ".75" as a sentence end followed by seventy-five.
    expect(expandNumbers('At 9:05 and 12:00, the 21st and 100th.')).toBe("At nine oh five and twelve o'clock, the twenty-first and one hundredth.")
    expect(expandNumbers('Mix 2 1/2 cups, 3/4 full, 24/7.')).toBe('Mix two and a half cups, three quarters full, twenty-four seven.')
    expect(expandNumbers('Up 3.5%, -5% or 5-10%; 3.14 and .75.')).toBe(
      'Up three point five percent, minus five percent or five to ten percent; three point one four and point seven five.',
    )
  })

  it('leaves digits that are part of a name alone', () => {
    expect(expandNumbers('H2O, CO2, B2B and an MP3.')).toBe('H2O, CO2, B2B and an MP3.')
  })
})

describe('abbreviations beside a figure', () => {
  it('reads an abbreviation before a number as its word, not as the end of a sentence', async () => {
    // "No. 5" was narrated "no." and then "five" as a new sentence; "Jan. 5"
    // and "pp. 12-15" broke the same way, and "9 AM" was the word "am".
    expect(await run('See No. 5 on Jan. 5 at 9 AM, pp. 12-15.')).toBe(
      'See Number five on January five at nine eigh-em, pages twelve to fifteen.',
    )
  })
})

describe('applyCapitals', () => {
  const say = (t: string) => applyCapitals(new MappedText(t)).text

  it('says a short word in capitals as the word', () => {
    // Regression: "the only way is to WIN" was narrated "W, I, N". eSpeak
    // spells out any two- or three-letter word in capitals among lowercase.
    expect(say('The only way is to WIN. It is NOT so, said JOE.')).toBe('The only way is to win. It is not so, said joe.')
  })

  it('writes an initialism as its letters, so it reads the same wherever it stands', () => {
    // Bare, eSpeak said "the CEO" as letters and "the EMA, and" as "emma".
    expect(say('The CEO of IBM, the SEC, and the USA.')).toBe('The see-ee-oh of eye-bee-em, the ess-ee-see, and the you-ess-eigh.')
    // Longer capitals are words already: emphasis, or an acronym said as one.
    expect(say('A burning DESIRE at NASA.')).toBe('A burning DESIRE at NASA.')
  })

  it('tells the pronoun from the department, and us from the country', () => {
    expect(say('Do IT now. Call the IT department.')).toBe('Do it now. Call the eye-tee department.')
    expect(say('IT IS UP TO US. The US economy.')).toBe('it is up to us. The you-ess economy.')
  })
})

describe('RulesNormalizer', () => {
  it('identifies itself', () => {
    expect(normalizer.id).toBe('rules')
  })

  it('applies every rule together', async () => {
    const out = await run('Ch. IV cost $2.5M, i.e. a lot.')
    expect(out).toContain('Chapter Four')
    expect(out).toContain('two point five million dollars')
    expect(out).toContain('that is')
  })

  it('never returns less than the guardrail would reject', async () => {
    const input = 'The quick brown fox jumps over the lazy dog. '.repeat(5)
    const out = await run(input)
    expect(out.length).toBeGreaterThanOrEqual(input.length * 0.7)
  })

  it('preserves paragraph breaks', async () => {
    expect(await run('One.\n\nTwo.')).toBe('One.\n\nTwo.')
  })

  it('returns empty for empty input', async () => {
    expect(await run('')).toBe('')
  })

  it('is idempotent', async () => {
    const once = await run('Dr. Smith paid $5 for Ch. II.')
    expect(await run(once)).toBe(once)
  })
})


describe('expandUnits', () => {
  it('speaks a measurement instead of spelling its abbreviation', () => {
    // Reported from a real book: "14,327 ft" was narrated as the letters
    // "ft", which is not how anyone reads that sentence aloud.
    expect(expandUnits('14,327 ft')).toBe('14,327 feet')
    expect(expandUnits('4,367 m')).toBe('4,367 meters')
  })

  it('covers the units a book of travel and measurement actually uses', () => {
    expect(expandUnits('5 km')).toBe('5 kilometers')
    expect(expandUnits('30 cm')).toBe('30 centimeters')
    expect(expandUnits('12 mm')).toBe('12 millimeters')
    expect(expandUnits('26 mi')).toBe('26 miles')
    expect(expandUnits('100 yd')).toBe('100 yards')
    expect(expandUnits('70 kg')).toBe('70 kilograms')
    expect(expandUnits('150 lbs')).toBe('150 pounds')
    expect(expandUnits('8 oz')).toBe('8 ounces')
    expect(expandUnits('60 mph')).toBe('60 miles per hour')
  })

  it('agrees in number with the quantity', () => {
    expect(expandUnits('1 ft')).toBe('1 foot')
    expect(expandUnits('1 mi')).toBe('1 mile')
    expect(expandUnits('2 ft')).toBe('2 feet')
    // A decimal is never singular, even when it rounds to one.
    expect(expandUnits('1.5 km')).toBe('1.5 kilometers')
  })

  it('reads degrees', () => {
    expect(expandUnits('98.6 °F')).toBe('98.6 degrees Fahrenheit')
    expect(expandUnits('21°C')).toBe('21 degrees Celsius')
    expect(expandUnits('a 45° angle')).toBe('a 45 degrees angle')
  })

  it('keeps the sentence-ending period when the abbreviation carries one', () => {
    // The period is not consumed, so a measurement at the end of a sentence
    // does not silently splice it into the next one - the same class of bug
    // the abbreviation expander guards against.
    expect(expandUnits('It rose 14,327 ft.')).toBe('It rose 14,327 feet.')
  })

  it('leaves words that merely begin with a unit alone', () => {
    // The tell is a word boundary: without it "5 minutes" becomes
    // "5 meterinutes", and the damage is persisted.
    expect(expandUnits('5 minutes')).toBe('5 minutes')
    expect(expandUnits('3 miles')).toBe('3 miles')
    expect(expandUnits('10 games')).toBe('10 games')
    expect(expandUnits('2 kilometres')).toBe('2 kilometres')
  })

  it('needs a number in front, so prose is untouched', () => {
    // "m" and "mi" are ordinary fragments; only a quantity makes them units.
    expect(expandUnits('the m in maybe')).toBe('the m in maybe')
    expect(expandUnits('ft was unclear')).toBe('ft was unclear')
  })

  it('does not touch "in", which is a preposition far more often than an inch', () => {
    expect(expandUnits('6 in the morning')).toBe('6 in the morning')
  })
})

describe('softenParentheticals', () => {
  it('gives a bracketed aside the pause a reader would give it', () => {
    // Reported from a real book. Kokoro's phonemizer drops brackets, so the
    // aside ran straight on with no break at all; a comma is what a human
    // reader does with the same text.
    expect(softenParentheticals('Mount Giluwe (14,327 ft or 4,367 m), and')).toBe(
      'Mount Giluwe, 14,327 ft or 4,367 m, and',
    )
  })

  it('never leaves a comma stranded against other punctuation', () => {
    expect(softenParentheticals('He climbed it (twice).')).toBe('He climbed it, twice.')
    expect(softenParentheticals('He climbed it (twice); then rested.')).toBe(
      'He climbed it, twice; then rested.',
    )
  })

  it('does not open a sentence or a paragraph with a comma', () => {
    expect(softenParentheticals('(Later, he returned.)')).toBe('Later, he returned.')
    expect(softenParentheticals('One.\n\n(Then two.)')).toBe('One.\n\nThen two.')
  })

  it('keeps paragraph breaks intact', () => {
    // The segment planner splits on these, so eating one would merge two
    // paragraphs into a single unbroken stretch of narration.
    expect(softenParentheticals('First (aside) one.\n\nSecond one.')).toBe(
      'First, aside, one.\n\nSecond one.',
    )
  })

  it('leaves text with no brackets exactly as it was', () => {
    expect(softenParentheticals('Nothing to do here.')).toBe('Nothing to do here.')
  })
})

describe('the normalizer end to end', () => {
  it('handles the sentence that prompted all of this', async () => {
    expect(
      await run('Papua New Guinea while climbing Mount Giluwe (14,327 ft or 4,367 m), and then'),
    ).toBe(
      'Papua New Guinea while climbing Mount Giluwe, fourteen thousand three hundred twenty-seven feet or four thousand three hundred sixty-seven meters, and then',
    )
  })
})

// "World War II" was narrated as "World War roman two" because only
// Chapter/Part/Book-style labels were recognised.
describe('expandRomanNumerals: wars and rulers', () => {
  it('speaks wars and regnal names, and leaves letters that merely look like numerals', () => {
    expect(expandRomanNumerals('World War II ended in 1945.')).toBe('World War Two ended in 1945.')
    expect(expandRomanNumerals('King Henry VIII was fat.')).toBe('King Henry the Eighth was fat.')
    expect(expandRomanNumerals('Malcolm X and Vitamin D.')).toBe('Malcolm X and Vitamin D.')
  })
})

// Piper drops dashes, so "good—we" ran on with no pause.
describe('softenDashes', () => {
  it('pauses at clause dashes but keeps hyphenated compounds whole', () => {
    expect(softenDashes("That's good—we want it - now -- truly.")).toBe("That's good, we want it, now, truly.")
    expect(softenDashes('A 10-day, well-known trip.')).toBe('A 10-day, well-known trip.')
  })
})

describe('applyHeteronyms', () => {
  const say = (t: string) => applyHeteronyms(new MappedText(t)).text

  it('respells a word spelt like another only where the words beside it settle which', () => {
    // Each of these eSpeak read as the other word: "he read" in the present
    // tense, a "lead pipe" that leads, "close the door" as near, "tear the
    // paper" as weeping. The second of each pair must stay as written.
    expect(say('He read the letter. Did he read it?')).toBe('He red the letter. Did he read it?')
    expect(say('A lead pipe; they lead the way.')).toBe('A led pipe; they lead the way.')
    expect(say('Close the door; a close friend.')).toBe('Cloze the door; a close friend.')
    expect(say('Tear the paper; shed a tear.')).toBe('Tare the paper; shed a tear.')
    expect(say('The roads wind through hills; the wind blew.')).toBe('The roads wined through hills; the wind blew.')
  })

  it('says "lives" as the verb where something dwells, and leaves the plural of life alone', () => {
    // Regression: eSpeak said "value lives between" as "value lyves".
    expect(say('I believe that value “lives” between these two lines.')).toBe(
      'I believe that value “livz” between these two lines.',
    )
    expect(say('The price lives above the average.')).toBe('The price livz above the average.')
    expect(say('Their lives in the city changed.')).toBe('Their lives in the city changed.')
    expect(say("Traders' lives on the floor were short.")).toBe("Traders' lives on the floor were short.")
    expect(say('Many lives were lost.')).toBe('Many lives were lost.')
  })

  it('says "live" as the verb where something dwells, and leaves the adjective alone', () => {
    // Regression: after a noun eSpeak read the verb as the adjective,
    // so "prices live above value" rhymed with "five".
    expect(say('Prices live above value.')).toBe('Prices liv above value.')
    expect(say('Many live alone.')).toBe('Many liv alone.')
    expect(say('Live with the result.')).toBe('Liv with the result.')
    expect(say('The feed is live on air.')).toBe('The feed is live on air.')
    expect(say('A live trade in the pit.')).toBe('A live trade in the pit.')
  })
})
