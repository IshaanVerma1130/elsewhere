import { describe, it, expect } from 'vitest'
import { alignSegment } from '../kokoro-align'
import type { PhonemeSpan } from '../kokoro-timings'

const word = (text: string, startMs: number, endMs: number): PhonemeSpan => ({ kind: 'word', text, startMs, endMs })
const punct = (text: string, startMs: number, endMs: number): PhonemeSpan => ({ kind: 'punct', text, startMs, endMs })

describe('alignSegment', () => {
  it('gives each word its own phoneme span when the words of a clause agree, ignoring unspoken marks', () => {
    // "Hello,' big world." -> Hello [0,5), big [8,11), world [12,17). The lone ' at 6 is
    // never spoken (no letter or digit). Counted as a word it would make clause two 3 text
    // words against 2 phoneme words and shift big and world.
    // Clauses "Hello" | "big world" on both sides, so every word takes its span verbatim.
    // Character-proportional times would differ: e.g. Hello would end at 5/17 of 1250 = 367.6, not 500.
    const spans = [word("hə'loʊ", 100, 500), punct(',', 500, 600), word('bˈɪɡ', 625, 825), word('wˈɜːld', 850, 1250), punct('.', 1250, 1400)]
    expect(alignSegment("Hello,' big world.", spans)).toEqual([
      { start: 0, end: 5, startMs: 100, endMs: 500 },
      { start: 8, end: 11, startMs: 625, endMs: 825 },
      { start: 12, end: 17, startMs: 850, endMs: 1250 },
    ])
  })

  it('interpolates only the unmatched middle of a clause whose word count differs, anchored around each expansion', () => {
    // "It cost 14,327, then the very well-known man left."
    // It [0,2), cost [3,7), 14,327 [8,14), then [16,20), the [21,24), very [25,29),
    // well-known [30,40), man [41,44), left [45,49).
    // Kokoro deletes the comma inside 14,327 and speaks six words for it, and eSpeak
    // speaks well-known as two, so clause one is 3 text words against 8 phoneme words
    // and clause two 6 against 7. Both are uneven, and each has one expander.
    // Clause one: first = last = 14,327 (index 2), so 2 pairs from the start, 0 from
    // the end (T-1-last = 0): It and cost are exact; 14,327 takes the unmatched
    // phoneme words, from the start of fourteen (425) to the end of the last number word (2300).
    // Clause two: expander at index 3, so 3 pairs from the start (then, the, very),
    // 2 from the end (man, left) = 5 <= k = min(6, 7) - 1 = 5. well-known takes the two
    // phoneme words between: from the start of well (2975) to the end of known (3500).
    // Edge-only digit pairing would pair 2 from the start and 3 from the end here and
    // give well-known the timing of "known".
    const spans = [
      word('ɪt', 0, 100),
      word('kˈɔst', 125, 400),
      word('fˈɔːɹtiːn', 425, 800),
      word('θˈaʊzənd', 825, 1200),
      word('θɹˈiː', 1225, 1400),
      word('hˈʌndɹɪd', 1425, 1700),
      word('twˈɛnti', 1725, 2000),
      word('sˈɛvən', 2025, 2300),
      punct(',', 2300, 2400),
      word('ðˈɛn', 2425, 2600),
      word('ðə', 2625, 2700),
      word('vˈɛɹi', 2725, 2950),
      word('wˈɛl', 2975, 3200),
      word('nˈoʊn', 3225, 3500),
      word('mˈæn', 3525, 3800),
      word('lˈɛft', 3825, 4200),
      punct('.', 4200, 4300),
    ]
    expect(alignSegment('It cost 14,327, then the very well-known man left.', spans)).toEqual([
      { start: 0, end: 2, startMs: 0, endMs: 100 },
      { start: 3, end: 7, startMs: 125, endMs: 400 },
      { start: 8, end: 14, startMs: 425, endMs: 2300 },
      { start: 16, end: 20, startMs: 2425, endMs: 2600 },
      { start: 21, end: 24, startMs: 2625, endMs: 2700 },
      { start: 25, end: 29, startMs: 2725, endMs: 2950 },
      { start: 30, end: 40, startMs: 2975, endMs: 3500 },
      { start: 41, end: 44, startMs: 3525, endMs: 3800 },
      { start: 45, end: 49, startMs: 3825, endMs: 4200 },
    ])
  })
})
