import { franc } from 'franc-min'

/**
 * franc answers in ISO 639-3 (`deu`); piper-voices names a language by its
 * ISO 639-1 code (`de`). Only languages the product has a voice for are
 * mapped: any other is "not recognised", which lists every voice.
 */
const ISO3_TO_FAMILY: Record<string, string> = {
  eng: 'en', deu: 'de', fra: 'fr', spa: 'es', ita: 'it', por: 'pt', nld: 'nl', rus: 'ru', ukr: 'uk',
  pol: 'pl', ces: 'cs', slk: 'sk', hun: 'hu', ron: 'ro', ell: 'el', swe: 'sv', nob: 'no', nno: 'no',
  bul: 'bg', cat: 'ca', fin: 'fi', est: 'et', kaz: 'kk', nep: 'ne', ben: 'bn',
}

/** Enough text to be sure of a language, taken from across the book rather than its first pages. */
const SAMPLE_PIECES = 8
const PIECE_CHARS = 400

/**
 * The language a book is written in (`de`, `pt`), from a sample of its own
 * text, or null when it is too little or not one the product has a voice for.
 *
 * Read from the text, not the EPUB's declared language: that is missing from
 * PDFs and wrong in plenty of files, and the text is what is spoken.
 */
export function detectBookLanguage(chunkTexts: readonly string[]): string | null {
  if (chunkTexts.length === 0) return null
  const step = Math.max(1, Math.floor(chunkTexts.length / SAMPLE_PIECES))
  let sample = ''
  for (let i = 0; i < chunkTexts.length && sample.length < SAMPLE_PIECES * PIECE_CHARS; i += step) {
    // The middle of a chunk, away from the heading or the dialogue it may open on.
    const text = chunkTexts[i]
    const from = Math.max(0, Math.floor(text.length / 2) - PIECE_CHARS / 2)
    sample += ' ' + text.slice(from, from + PIECE_CHARS)
  }
  return ISO3_TO_FAMILY[franc(sample, { minLength: 200 })] ?? null
}
