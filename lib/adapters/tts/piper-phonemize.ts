import { PIPER_PUNCTUATION } from './piper-timings'

/**
 * eSpeak NG as the `phonemizer` package exposes it (already a dependency,
 * for kokoro-js): returns one IPA string per clause, WITHOUT the punctuation
 * that ended it.
 */
export type Espeak = (text: string, language: string) => Promise<string[]>

/** Piper's phoneme -> id table, from the voice's `.onnx.json` (`phoneme_id_map`). */
export type PhonemeIdMap = Record<string, number[]>

/**
 * Where a sentence ends inside one input. Piper writes these as EOS then BOS
 * (a boundary the model was trained on), not as a space; the other
 * terminators are followed by a space. A newline stands for the boundary
 * between piperPhonemes and phonemesToIds, which has no other use for it.
 */
const SENTENCE_END = '.!?'
const SENTENCE_BREAK = '\n'

const isDigit = (c: string | undefined) => c !== undefined && c >= '0' && c <= '9'
const isLetter = (c: string | undefined) => c !== undefined && /[A-Za-z]/.test(c)

/**
 * Whether the mark at `i` ends a clause. A '.' or ',' or ':' between two
 * digits is part of a number ("3.5", "1,200", "10:30"), and a '.' after a
 * lone letter belongs to an initial or a dotted abbreviation ("J. R.",
 * "p.m.", "U.S.A."): espeak reads those whole, and cutting there would speak
 * the letters as separate sentences.
 */
export function endsClause(text: string, i: number): boolean {
  const c = text[i]
  if (!PIPER_PUNCTUATION.includes(c)) return false
  if (isDigit(text[i - 1]) && isDigit(text[i + 1])) return false
  if (c === '.' && isLetter(text[i - 1]) && !isLetter(text[i - 2])) return false
  return true
}

/** A stretch of text between two clause ends, and the mark that ended it. */
export type Clause = { start: number; end: number; mark: string | null }

/**
 * Splits text at clause ends. A run of marks (with spaces between) is one
 * end, "?!" and "..." each a single pause, and its first mark is the one
 * kept, as in Piper. Marks with no clause before them are dropped.
 *
 * Shared by the phonemizer and the aligner, so the phoneme stream and the
 * text always have the same clauses in the same order.
 */
export function splitClauses(text: string): Clause[] {
  const clauses: Clause[] = []
  let prev = 0
  let i = 0
  while (i < text.length) {
    if (!endsClause(text, i)) {
      i += 1
      continue
    }
    let j = i + 1
    while (j < text.length && (/\s/.test(text[j]) || endsClause(text, j))) j += 1
    const hasBody = text.slice(prev, i).trim().length > 0
    if (hasBody) clauses.push({ start: prev, end: i, mark: text[i] })
    prev = j
    i = j
  }
  if (text.slice(prev).trim().length > 0) clauses.push({ start: prev, end: text.length, mark: null })
  return clauses
}

/**
 * IPA for one sentence, the way Piper's own phonemizer writes it: each
 * clause's phonemes followed by its terminator.
 *
 * Why not run piper_phonemize (the 17MB WASM + data that piper-tts-web
 * ships): it is the same espeak-ng with the same voice, and it returned
 * identical phonemes to this on every sentence tried (see the spike
 * README). It only differs in re-attaching punctuation, which this does by
 * splitting the text on it first, as kokoro-js does.
 */
export async function piperPhonemes(text: string, espeak: Espeak, language: string): Promise<string> {
  let out = ''
  // What goes between the mark just written and the next clause, written
  // only if a next clause exists, so a sentence never ends in a stray gap.
  let gap = ''
  for (const clause of splitClauses(text)) {
    // eSpeak marks words in another language, "(en)" before and "(de)" after;
    // they are not phonemes, and Piper drops them before the model sees them.
    const ipa = (await espeak(text.slice(clause.start, clause.end), language)).join(' ').replace(/\([^)]+\)/g, '').trim()
    if (ipa.length === 0) continue
    out += gap + ipa
    gap = ''
    if (clause.mark) {
      out += clause.mark
      gap = SENTENCE_END.includes(clause.mark) ? SENTENCE_BREAK : ' '
    }
  }
  return out
}

/**
 * Voices made with Piper 1.5 list vowel clusters, such as a and ɪ, that
 * their id map holds as one symbol ("aɪ"). The model was trained on the
 * cluster as one token, so the two letters are joined before ids are looked
 * up, longest cluster first, as Piper does. A voice with none is unchanged.
 */
export function mergeVowelClusters(chars: string[], clusters?: readonly (readonly string[])[]): string[] {
  if (!clusters || clusters.length === 0) return chars
  const longest = Math.max(...clusters.map((c) => c.length))
  const known = new Set(clusters.map((c) => c.join('\u0000')))
  const out: string[] = []
  for (let i = 0; i < chars.length; ) {
    let merged = 0
    for (let n = Math.min(longest, chars.length - i); n > 1 && !merged; n -= 1) {
      if (known.has(chars.slice(i, i + n).join('\u0000'))) merged = n
    }
    out.push(merged ? chars.slice(i, i + merged).join('') : chars[i])
    i += merged || 1
  }
  return out
}

/**
 * Token ids for the model: BOS, pad, then every phoneme followed by a pad,
 * then EOS. That is the layout piper_phonemize emits (checked against its
 * output). `symbols[i]` is the phoneme character behind `ids[i]`, '' for
 * markers and pads, and is what lets the model's per-token durations be
 * read back as words.
 *
 * Characters the voice has no id for are skipped, as Piper does.
 */
export function phonemesToIds(
  phonemes: string,
  idMap: PhonemeIdMap,
  vowelClusters?: readonly (readonly string[])[],
): { ids: number[]; symbols: string[] } {
  const bos = idMap['^'][0]
  const pad = idMap['_'][0]
  const eos = idMap['$'][0]
  const ids = [bos, pad]
  const symbols = ['', '']
  for (const ch of mergeVowelClusters(Array.from(phonemes.normalize('NFD')), vowelClusters)) {
    if (ch === SENTENCE_BREAK) {
      ids.push(eos, bos, pad)
      symbols.push('', '', '')
      continue
    }
    const mapped = idMap[ch]
    if (!mapped) continue
    mapped.forEach((id, k) => {
      ids.push(id)
      symbols.push(k === 0 ? ch : '')
      ids.push(pad)
      symbols.push('')
    })
  }
  ids.push(eos)
  symbols.push('')
  return { ids, symbols }
}

/**
 * What a voice made on plain text (`phoneme_type: "text"`) is given instead
 * of phonemes: the letters themselves, decomposed, as one sentence.
 */
export function textPhonemes(text: string): string {
  return text.normalize('NFD')
}
