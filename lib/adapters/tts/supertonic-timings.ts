/**
 * Word times for Supertonic, which gives none: its duration model predicts
 * one length per sentence. So the words are placed from the audio itself.
 *
 * 1. The speech is the stretch between the first and last loud frame, which
 *    drops the model's padding at both ends.
 * 2. A comma, semicolon, colon or dash makes the voice pause. Each such
 *    boundary in the text is matched to a silence found in the audio, in
 *    order, so every clause starts and ends where it is really spoken.
 * 3. Inside a clause each word takes a share of the time by its syllables
 *    (counted by vowel groups, digits read out), which is what spoken
 *    English time follows most closely.
 *
 * Only step 3 is a guess, over a few words at a time, so a word is typically
 * off by a fraction of a syllable, not by a sentence. A short comma pause can
 * be too faint to find, and a breath can look like a pause that is not in the
 * text, so the pauses and the marks are paired in order by where each falls in
 * the sentence (matchPauses); one left over on either side is ignored, and
 * with none found the whole span is one clause.
 */
export type TimedWord = { start: number; end: number; startMs: number; endMs: number }

type TextWord = { start: number; end: number; breakAfter: boolean }

const SPOKEN = /[\p{L}\p{N}]/u
const CLAUSE_MARK = /[,;:—–]|--/

/** The words of `text`: runs of non-space characters with a letter or digit, trimmed of quotes and brackets, and whether a clause mark follows. */
export function textWords(text: string): TextWord[] {
  const words: Omit<TextWord, 'breakAfter'>[] = []
  // A dash, written `--` or as an em or en dash, splits words even with no space around it.
  for (const m of text.matchAll(/(?:(?!--)[^\s\u2014\u2013])+/g)) {
    let s = m.index!
    let e = s + m[0].length
    while (s < e && !SPOKEN.test(text[s])) s += 1
    while (e > s && !SPOKEN.test(text[e - 1])) e -= 1
    if (s < e) words.push({ start: s, end: e })
  }
  return words.map((w, i) => ({
    ...w,
    // The gap up to the next word, plus any mark glued to this one.
    breakAfter: i < words.length - 1 && CLAUSE_MARK.test(text.slice(w.end, words[i + 1].start)),
  }))
}

export function syllables(word: string): number {
  const s = word.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
  if (!s) return 1
  const digits = s.replace(/\D/g, '').length
  if (digits > 0) return Math.max(1, digits * 1.5)
  let n = (s.match(/[aeiouyà-ÿ]+/g) ?? []).length
  if (n > 1 && /[^aeiouy]e$/.test(s) && !/le$/.test(s)) n -= 1
  return Math.max(1, n)
}

const FRAME_MS = 10
const MIN_PAUSE_MS = 60

type Silence = { startMs: number; endMs: number }

/** Where the speech starts and ends, and the silences inside it that last at least MIN_PAUSE_MS. */
function analyse(audio: Float32Array, sampleRate: number): { speechStartMs: number; speechEndMs: number; silences: Silence[] } {
  const frame = Math.max(1, Math.round((sampleRate * FRAME_MS) / 1000))
  const rms: number[] = []
  for (let i = 0; i + frame <= audio.length; i += frame) {
    let sum = 0
    for (let j = i; j < i + frame; j++) sum += audio[j] * audio[j]
    rms.push(Math.sqrt(sum / frame))
  }
  if (rms.length === 0) return { speechStartMs: 0, speechEndMs: 0, silences: [] }
  const sorted = [...rms].sort((a, b) => a - b)
  const loud = sorted[Math.floor(sorted.length * 0.95)]
  const threshold = Math.max(0.002, loud * 0.06)
  const first = rms.findIndex((r) => r > threshold)
  let last = rms.length - 1
  while (last > 0 && rms[last] <= threshold) last -= 1
  if (first < 0) return { speechStartMs: 0, speechEndMs: rms.length * FRAME_MS, silences: [] }
  const silences: Silence[] = []
  let runStart = -1
  for (let i = first; i <= last + 1; i++) {
    const quiet = i <= last && rms[i] <= threshold
    if (quiet && runStart < 0) runStart = i
    if (!quiet && runStart >= 0) {
      if ((i - runStart) * FRAME_MS >= MIN_PAUSE_MS) silences.push({ startMs: runStart * FRAME_MS, endMs: i * FRAME_MS })
      runStart = -1
    }
  }
  return { speechStartMs: first * FRAME_MS, speechEndMs: (last + 1) * FRAME_MS, silences }
}

/**
 * The audio between `keepMs` before the first speech and `keepMs` after the
 * last. Every clip the model returns carries about 0.45 s of near-silence in
 * front and 0.6 s behind (measured, scripts/bench-browser/probe.ts), so two
 * clips joined as they are leave about a second between sentences before any
 * pause is added; the provider trims them and adds its own, known, silence.
 */
export function trimToSpeech(audio: Float32Array, sampleRate: number, keepMs: number): Float32Array {
  const { speechStartMs, speechEndMs } = analyse(audio, sampleRate)
  if (speechEndMs <= speechStartMs) return audio
  const at = (ms: number) => Math.min(audio.length, Math.max(0, Math.round((sampleRate * ms) / 1000)))
  return audio.subarray(at(speechStartMs - keepMs), at(speechEndMs + keepMs))
}

/**
 * Pairs silences with clause marks, in order, so that each pair sits at about
 * the same fraction of the sentence. `markFractions[k]` is how far through the
 * speech the text puts mark k (by syllable weight), `pauseFractions[j]` how far
 * through the speech (pauses not counted) silence j falls. Whichever list is
 * shorter is matched in full; the other has the extras skipped.
 * Returns [pauseIndex, markIndex] pairs.
 */
export function matchPauses(pauseFractions: number[], markFractions: number[]): [number, number][] {
  const n = pauseFractions.length
  const m = markFractions.length
  if (n === 0 || m === 0) return []
  const cost = (j: number, k: number) => Math.abs(pauseFractions[j] - markFractions[k])
  // best[a][b]: least cost matching the first a pauses with the first b marks,
  // where every pause (when n <= m) or every mark (when n > m) is matched.
  const best: number[][] = Array.from({ length: n + 1 }, () => Array<number>(m + 1).fill(Infinity))
  const from: ('match' | 'skipPause' | 'skipMark' | null)[][] = Array.from({ length: n + 1 }, () => Array(m + 1).fill(null))
  for (let a = 0; a <= n; a++) {
    for (let b = 0; b <= m; b++) {
      if (a === 0 && b === 0) {
        best[0][0] = 0
        continue
      }
      if (a > 0 && b > 0 && best[a - 1][b - 1] + cost(a - 1, b - 1) < best[a][b]) {
        best[a][b] = best[a - 1][b - 1] + cost(a - 1, b - 1)
        from[a][b] = 'match'
      }
      // Skipping is free only on the side that has the extras.
      if (n > m && a > 0 && best[a - 1][b] < best[a][b]) {
        best[a][b] = best[a - 1][b]
        from[a][b] = 'skipPause'
      }
      if (n <= m && b > 0 && best[a][b - 1] < best[a][b]) {
        best[a][b] = best[a][b - 1]
        from[a][b] = 'skipMark'
      }
    }
  }
  const pairs: [number, number][] = []
  let a = n
  let b = m
  while (a > 0 || b > 0) {
    const step = from[a][b]
    if (step === 'match') {
      pairs.push([a - 1, b - 1])
      a -= 1
      b -= 1
    } else if (step === 'skipPause') a -= 1
    else if (step === 'skipMark') b -= 1
    else break
  }
  return pairs.reverse()
}

/** Times (ms from the start of `audio`) for each word of `text`, which `audio` speaks. */
export function estimateWordTimings(text: string, audio: Float32Array, sampleRate: number): TimedWord[] {
  const words = textWords(text)
  if (words.length === 0) return []
  const { speechStartMs, speechEndMs, silences } = analyse(audio, sampleRate)
  const weights = words.map((w) => syllables(text.slice(w.start, w.end)) + (w.end - w.start) / 8)
  const totalWeight = weights.reduce((a, b) => a + b, 0)

  // Where the text puts each clause mark, and where the audio puts each silence,
  // both as a fraction of the speech (silences not counted).
  const markWords: number[] = []
  const markFractions: number[] = []
  let cum = 0
  for (const [i, w] of words.entries()) {
    cum += weights[i]
    if (w.breakAfter) {
      markWords.push(i)
      markFractions.push(cum / totalWeight)
    }
  }
  const pausedMs = silences.reduce((t, s) => t + (s.endMs - s.startMs), 0)
  const spokenMs = Math.max(1, speechEndMs - speechStartMs - pausedMs)
  let before = 0
  const pauseFractions = silences.map((s) => {
    const f = (s.startMs - speechStartMs - before) / spokenMs
    before += s.endMs - s.startMs
    return Math.min(1, Math.max(0, f))
  })
  const pairs = matchPauses(pauseFractions, markFractions)

  // Clause spans: speech start -> first matched pause, pause end -> next matched pause, ... -> speech end.
  const spans: { startMs: number; endMs: number }[] = []
  let from = speechStartMs
  for (const [j] of pairs) {
    spans.push({ startMs: from, endMs: silences[j].startMs })
    from = silences[j].endMs
  }
  spans.push({ startMs: from, endMs: speechEndMs })
  const splitAfter = new Set(pairs.map(([, k]) => markWords[k]))

  const out: TimedWord[] = []
  let clause = 0
  let group: number[] = []
  const flush = () => {
    if (group.length === 0) return
    const span = spans[Math.min(clause, spans.length - 1)]
    const total = group.reduce((t, i) => t + weights[i], 0)
    const length = Math.max(0, span.endMs - span.startMs)
    let at = span.startMs
    for (const i of group) {
      const end = at + (length * weights[i]) / total
      out.push({ start: words[i].start, end: words[i].end, startMs: at, endMs: end })
      at = end
    }
    group = []
  }
  for (const i of words.keys()) {
    group.push(i)
    if (splitAfter.has(i)) {
      flush()
      clause += 1
    }
  }
  flush()
  return out
}
