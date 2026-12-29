import { splitClauses, type Espeak } from './piper-phonemize'
import { PIPER_PUNCTUATION, type Glyph } from './piper-timings'

/** A word of the sentence text and when it is spoken, in the sentence's own audio clock. */
export type SentenceWord = { start: number; end: number; startMs: number; endMs: number }

const SPOKEN = /[\p{L}\p{N}]/u
/** An em or en dash or an ellipsis splits two spoken words without being a pause. */
const SEPARATORS = '—–…'
const STRESS = 'ˈˌ'

export type TextWord = { start: number; end: number }

/** Words of text[from, to): runs of non-space characters with a letter or digit in them, trimmed of quotes and brackets. */
function wordsIn(text: string, from: number, to: number): TextWord[] {
  const words: TextWord[] = []
  let i = from
  while (i < to) {
    if (/\s/.test(text[i]) || SEPARATORS.includes(text[i])) {
      i += 1
      continue
    }
    let j = i
    while (j < to && !/\s/.test(text[j]) && !SEPARATORS.includes(text[j])) j += 1
    let s = i
    let e = j
    while (s < e && !SPOKEN.test(text[s])) s += 1
    while (e > s && !SPOKEN.test(text[e - 1])) e -= 1
    if (s < e) words.push({ start: s, end: e })
    i = j
  }
  return words
}

/** The glyphs between clause marks, each run as the phoneme words it holds. */
export type GlyphClause = { glyphs: Glyph[]; words: Glyph[][] }

export function glyphClauses(glyphs: Glyph[]): GlyphClause[] {
  const clauses: GlyphClause[] = []
  let cur: Glyph[] = []
  const flush = () => {
    if (cur.some((g) => g.ch !== ' ')) {
      const words: Glyph[][] = [[]]
      for (const g of cur) {
        if (g.ch === ' ') {
          if (words[words.length - 1].length > 0) words.push([])
        } else words[words.length - 1].push(g)
      }
      if (words[words.length - 1].length === 0) words.pop()
      clauses.push({ glyphs: cur, words })
    }
    cur = []
  }
  for (const g of glyphs) {
    if (PIPER_PUNCTUATION.includes(g.ch)) flush()
    else cur.push(g)
  }
  flush()
  return clauses
}

/**
 * How many phonemes each word is expected to take, for the clauses where
 * eSpeak fused words and the phoneme words can no longer be counted back to
 * text words ("that a" -> one word, "of a" -> one word, a number -> several).
 * Each word is phonemized ALONE, which loses its context (stress, flapping)
 * but not its length to within a phoneme or two; stress and length marks
 * are not counted because the model gives them almost no time.
 *
 * Only for timing. The audio is always made from the whole clause. Cached
 * per language, so a word costs one eSpeak call once.
 */
const weightCache = new Map<string, number>()
export async function wordWeights(words: string[], espeak: Espeak, language: string): Promise<Map<string, number>> {
  const out = new Map<string, number>()
  for (const w of new Set(words)) {
    const key = `${language}\u0000${w}`
    let n = weightCache.get(key)
    if (n === undefined) {
      const ipa = (await espeak(w, language)).join('')
      n = [...ipa].filter((c) => c !== ' ' && !STRESS.includes(c) && c !== 'ː').length
      weightCache.set(key, n)
    }
    out.set(w, Math.max(1, n))
  }
  return out
}

/** The text words of the clauses that will need weights, so the caller can fetch them in one go. */
export function wordsNeedingWeights(text: string, glyphs: Glyph[]): string[] {
  const t = textClauses(text)
  const g = glyphClauses(glyphs)
  if (t.length !== g.length) return []
  const need: string[] = []
  t.forEach((words, k) => {
    if (words.length !== g[k].words.length) for (const w of words) need.push(text.slice(w.start, w.end))
  })
  return need
}

export function textClauses(text: string): TextWord[][] {
  return splitClauses(text)
    .map((c) => wordsIn(text, c.start, c.end))
    .filter((w) => w.length > 0)
}

/** Time at the start of the n-th non-stress, non-length glyph of a clause (n = count for the end). */
function timeAtGlyph(glyphs: Glyph[], n: number): number {
  let seen = 0
  for (const g of glyphs) {
    if (g.ch === ' ' || STRESS.includes(g.ch) || g.ch === 'ː') continue
    if (seen === n) return g.startMs
    seen += 1
  }
  return glyphs[glyphs.length - 1].endMs
}

/**
 * Divides a clause's phoneme time among its words by expected phoneme count.
 * Exported so the spike can score it against clauses whose true times are
 * known.
 */
export function spreadWeighted(
  text: string,
  words: TextWord[],
  glyphs: Glyph[],
  weights: ReadonlyMap<string, number>,
): SentenceWord[] {
  const w = words.map((x) => weights.get(text.slice(x.start, x.end)) ?? Math.max(1, x.end - x.start))
  const total = w.reduce((a, b) => a + b, 0)
  const spoken = glyphs.filter((g) => g.ch !== ' ' && !STRESS.includes(g.ch) && g.ch !== 'ː').length
  const out: SentenceWord[] = []
  let before = 0
  words.forEach((x, i) => {
    const from = timeAtGlyph(glyphs, Math.round((before / total) * spoken))
    before += w[i]
    const to =
      i === words.length - 1
        ? glyphs[glyphs.length - 1].endMs
        : timeAtGlyph(glyphs, Math.round((before / total) * spoken))
    out.push({ ...x, startMs: from, endMs: Math.max(from, to) })
  })
  return out
}

/**
 * Times every word of one sentence from the model's phoneme durations.
 *
 * The text and the phonemes are split at the same clause marks (the
 * phonemizer was fed those clauses), so clause k of one is clause k of the
 * other. Inside a clause:
 *
 * - When the phoneme words can be counted one-to-one with the text words,
 *   each word takes its own phoneme word's exact time.
 * - When they cannot, eSpeak merged or expanded words. The clause's phoneme
 *   time is then divided among its words in proportion to how many phonemes
 *   each is expected to take (`weights`, from wordWeights), which places a
 *   boundary within a phoneme or two of the truth instead of the half a
 *   second a character-proportional split can be off by.
 *
 * If the clause counts disagree (a clause that produced no phonemes), or
 * there are no durations at all, the whole sentence is spread by character
 * position over the speech (or over `audioMs`), and the result is flagged
 * inexact. Never throws.
 */
export function alignPiperSentence(
  text: string,
  glyphs: Glyph[],
  audioMs: number,
  weights: ReadonlyMap<string, number> = new Map(),
): { words: SentenceWord[]; exact: boolean } {
  const tc = textClauses(text)
  const gc = glyphClauses(glyphs)
  if (glyphs.length === 0 || tc.length === 0 || tc.length !== gc.length) {
    return { words: interpolate(text, glyphs.length > 0 ? glyphs[0].startMs : 0, glyphs.length > 0 ? glyphs[glyphs.length - 1].endMs : audioMs), exact: false }
  }
  const out: SentenceWord[] = []
  tc.forEach((words, k) => {
    const clause = gc[k]
    if (words.length === clause.words.length) {
      words.forEach((w, i) => {
        const g = clause.words[i]
        out.push({ ...w, startMs: g[0].startMs, endMs: g[g.length - 1].endMs })
      })
      return
    }
    out.push(...spreadWeighted(text, words, clause.glyphs, weights))
  })
  return { words: out, exact: true }
}

/** Character-proportional spread over the speech, for a sentence nothing better can be said about. */
function interpolate(text: string, t0: number, t1: number): SentenceWord[] {
  const words = splitClauses(text).flatMap((c) => wordsIn(text, c.start, c.end))
  if (words.length === 0) return []
  const origin = words[0].start
  const length = words[words.length - 1].end - origin
  return words.map((w) => ({
    ...w,
    startMs: t0 + ((w.start - origin) / length) * (t1 - t0),
    endMs: t0 + ((w.end - origin) / length) * (t1 - t0),
  }))
}
