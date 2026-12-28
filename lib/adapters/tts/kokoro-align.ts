import { KOKORO_PUNCTUATION, type PhonemeSpan } from './kokoro-timings'

/** A word of the segment text and when it is spoken. Chars are offsets into that segment text; ms from the start of the untrimmed segment audio. */
export type SegmentWord = { start: number; end: number; startMs: number; endMs: number }

type TextWord = { start: number; end: number }
type PhonemeWord = { startMs: number; endMs: number }

const SPOKEN = /[\p{L}\p{N}]/u
const isDigit = (c: string | undefined) => c !== undefined && c >= '0' && c <= '9'

/**
 * Words of the text, split the way kokoro-js splits before phonemizing.
 * A `,` or `.` between two digits stays inside the word: kokoro's own text
 * normalization deletes digit-group commas and reads `3.5` as `3 point 5`, so
 * no punctuation reaches the phoneme string there.
 */
function textWords(text: string): TextWord[] {
  const isWordChar = (i: number) => {
    const c = text[i]
    if (/\s/.test(c)) return false
    if (!KOKORO_PUNCTUATION.includes(c)) return true
    return (c === ',' || c === '.') && isDigit(text[i - 1]) && isDigit(text[i + 1])
  }
  const words: TextWord[] = []
  for (let i = 0; i < text.length; i += 1) {
    if (!isWordChar(i)) continue
    const start = i
    while (i + 1 < text.length && isWordChar(i + 1)) i += 1
    // A run with no letter or digit (a lone quote, `--`, `&`, `* * *`) is
    // never spoken and is not a boundary either: drop it.
    if (SPOKEN.test(text.slice(start, i + 1))) words.push({ start, end: i + 1 })
  }
  return words
}

/**
 * Splits words into clauses at boundaries: a boundary is any punctuation
 * between two consecutive words. Leading and trailing punctuation would only
 * make empty clauses, so it is simply never seen.
 */
function clausesOf<W>(words: W[], hasBoundaryBefore: (index: number) => boolean): W[][] {
  const clauses: W[][] = []
  words.forEach((word, i) => {
    if (i === 0 || hasBoundaryBefore(i)) clauses.push([])
    clauses[clauses.length - 1].push(word)
  })
  return clauses
}

/** Spreads [t0, t1] over the words in proportion to where they sit in the characters they span. */
function spread(words: TextWord[], t0: number, t1: number): SegmentWord[] {
  const origin = words[0].start
  const length = words[words.length - 1].end - origin
  return words.map((w) => ({
    ...w,
    startMs: t0 + ((w.start - origin) / length) * (t1 - t0),
    endMs: t0 + ((w.end - origin) / length) * (t1 - t0),
  }))
}

/**
 * Times one clause whose text and phoneme word counts differ (the phonemizer
 * expanded or merged something).
 *
 * Words at the clause's edges are paired 1:1 with the phoneme words at the
 * same edge and take their exact times; only the unmatched middle is spread
 * by character position over the time of the unmatched phoneme words. Pairing
 * is positional, so it is only sound up to the first word that changed the
 * count. An expander is a text word with a digit (a number is read out as
 * several words: the rules normalizer leaves them for Kokoro) or a hyphen
 * (eSpeak reads `well-known` as two words). Abbreviations are expanded
 * upstream and rarely change counts.
 *
 * - With expanders: pair from the start up to, not including, the first
 *   expander, and from the end back to, not including, the last one; the
 *   middle is everything between.
 * - Without: split the pairs evenly, floor(k/2) from the start and the rest
 *   from the end, where k = min(T, P) - 1.
 *
 * Either way at least one text word and one phoneme word stay unmatched; if
 * the cap bites, the end side gives way first.
 */
function alignUneven(text: string, words: TextWord[], phonemes: PhonemeWord[]): SegmentWord[] {
  const isExpander = (w: TextWord) => /[\d-]/.test(text.slice(w.start, w.end))
  const k = Math.min(words.length, phonemes.length) - 1
  const first = words.findIndex(isExpander)
  const last = words.length - 1 - [...words].reverse().findIndex(isExpander)
  let startPairs = Math.floor(k / 2)
  let endPairs = k - startPairs
  if (first !== -1) {
    startPairs = first
    endPairs = words.length - 1 - last
  }
  endPairs = Math.max(0, Math.min(endPairs, k - startPairs))
  startPairs = Math.min(startPairs, k)

  const lead = words.slice(0, startPairs).map((w, i) => ({ ...w, startMs: phonemes[i].startMs, endMs: phonemes[i].endMs }))
  const trail = words.slice(words.length - endPairs).map((w, i) => {
    const p = phonemes[phonemes.length - endPairs + i]
    return { ...w, startMs: p.startMs, endMs: p.endMs }
  })
  // The middle takes the time of the phoneme words nobody was paired with.
  // Pairs never exceed min(T, P) - 1, so at least one is left; the neighbours'
  // gap is only a guard.
  const unmatched = phonemes.slice(startPairs, phonemes.length - endPairs)
  const t0 = unmatched.length > 0 ? unmatched[0].startMs : phonemes[startPairs - 1].endMs
  const t1 = unmatched.length > 0 ? unmatched[unmatched.length - 1].endMs : phonemes[phonemes.length - endPairs].startMs
  const middle = spread(words.slice(startPairs, words.length - endPairs), t0, t1)
  return [...lead, ...middle, ...trail]
}

/**
 * Attributes each word of `text` a time range using kokoro's phoneme spans.
 *
 * Punctuation is the anchor: kokoro phonemizes text between punctuation runs
 * separately and passes the punctuation through, so both sides split into
 * clauses at the same places. Words inside a clause whose counts agree take
 * the phoneme times exactly; a clause that does not agree is interpolated
 * (see alignUneven) without disturbing its neighbours. If the clause counts
 * themselves differ, kokoro's normalization added or removed punctuation (for
 * example `3.5` becoming `3 point 5`) and the whole segment is one clause.
 */
export function alignSegment(text: string, spans: PhonemeSpan[]): SegmentWord[] {
  const words = textWords(text)
  const spanIndex: number[] = []
  spans.forEach((s, i) => {
    if (s.kind === 'word') spanIndex.push(i)
  })
  const phonemes = spanIndex.map((i) => spans[i])

  const hasPunctuation = (gap: string) => [...gap].some((c) => KOKORO_PUNCTUATION.includes(c))
  const textClauses = clausesOf(words, (i) => hasPunctuation(text.slice(words[i - 1].end, words[i].start)))
  const phonemeClauses = clausesOf(phonemes, (i) => spanIndex[i] - spanIndex[i - 1] > 1)
  const aligned = textClauses.length === phonemeClauses.length
  const pairs: [TextWord[], PhonemeWord[]][] = aligned
    ? textClauses.map((t, i) => [t, phonemeClauses[i]])
    : [[words, phonemes]]

  const out: SegmentWord[] = []
  for (const [t, p] of pairs) {
    if (t.length === 0) continue
    if (p.length === 0) {
      // No phoneme words at all, so nothing was spoken: zero-length at 0.
      // (Clause counts only agree when every clause has phonemes, and the
      // one-clause fallback has none only when there are none anywhere, so
      // there is never a previous clause end to inherit.)
      for (const w of t) out.push({ ...w, startMs: 0, endMs: 0 })
      continue
    }
    if (t.length === p.length) t.forEach((w, i) => out.push({ ...w, startMs: p[i].startMs, endMs: p[i].endMs }))
    else out.push(...alignUneven(text, t, p))
  }
  return out
}

/**
 * Times every word of `text` by character position across [t0, t1], for a
 * segment the model gave no usable durations for. Same formula as an
 * interpolated clause, with the whole text as one.
 */
export function interpolateSegment(text: string, t0: number, t1: number): SegmentWord[] {
  const words = textWords(text)
  return words.length === 0 ? [] : spread(words, t0, t1)
}
