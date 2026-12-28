/**
 * Supertonic's text front end, ported from Supertone's reference
 * implementation (MIT): normalise, wrap in a language tag, map each UTF-16
 * code unit through the model's indexer. Pure, so the worker and a test share it.
 */
import { respellForSupertonic } from './supertonic-lingo'

const EMOJI =/[\u{1F600}-\u{1FAFF}\u{2600}-\u{27BF}\u{1F1E6}-\u{1F1FF}]+/gu
const REPLACEMENTS: [string, string][] = [
  ['–', '-'], ['‑', '-'], ['—', '-'], ['_', ' '],
  ['“', '"'], ['”', '"'], ['‘', "'"], ['’', "'"], ['´', "'"], ['`', "'"],
  ['[', ' '], [']', ' '], ['|', ' '], ['/', ' '], ['#', ' '], ['→', ' '], ['←', ' '],
]
const EXPRESSIONS: [string, string][] = [['@', ' at '], ['e.g.,', 'for example, '], ['i.e.,', 'that is, ']]

export function preprocessText(input: string, lang = 'en'): string {
  let text = respellForSupertonic(input).normalize('NFKD').replace(EMOJI, '')
  for (const [from, to] of REPLACEMENTS) text = text.replaceAll(from, to)
  text = text.replace(/[♥☆♡©\\]/g, '')
  for (const [from, to] of EXPRESSIONS) text = text.replaceAll(from, to)
  text = text.replace(/ ,/g, ',').replace(/ \./g, '.').replace(/ !/g, '!').replace(/ \?/g, '?').replace(/ ;/g, ';').replace(/ :/g, ':').replace(/ '/g, "'")
  while (text.includes('""')) text = text.replace('""', '"')
  while (text.includes("''")) text = text.replace("''", "'")
  text = text.replace(/\s+/g, ' ').trim()
  if (!/[.!?;:,'")\]}…。」』】〉》›»]$/.test(text)) text += '.'
  return `<${lang}>${text}</${lang}>`
}

/** Model ids for already-preprocessed text. An unknown character is the model's own padding id, 0. */
export function textToIds(processed: string, indexer: ArrayLike<number | null | undefined>): BigInt64Array {
  const ids = new BigInt64Array(processed.length)
  for (let i = 0; i < processed.length; i++) ids[i] = BigInt(indexer[processed.charCodeAt(i)] ?? 0)
  return ids
}
