const CITATION = /\[\s*\d+(?:\s*[,;–—-]\s*\d+)*\s*\]/g

/** Cleaned text, plus where every original index ended up in it. */
export type MappedText = { text: string; map: number[] }

function identity(text: string): MappedText {
  const map = new Array<number>(text.length + 1)
  for (let i = 0; i <= text.length; i += 1) map[i] = i
  return { text, map }
}

/**
 * One replacement, carrying the index map through it.
 *
 * Every character of a match collapses to the start of its replacement.
 * That is the honest answer for a deletion - the text is gone, and the only
 * position left to point at is where it was.
 */
function replaceMapped(
  input: MappedText,
  pattern: RegExp,
  replacer: (match: string) => string,
): MappedText {
  const src = input.text
  const local = new Array<number>(src.length + 1)
  const re = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`)

  let out = ''
  let last = 0
  let match: RegExpExecArray | null
  while ((match = re.exec(src)) !== null) {
    for (let i = last; i < match.index; i += 1) local[i] = out.length + (i - last)
    out += src.slice(last, match.index)

    for (let i = match.index; i < match.index + match[0].length; i += 1) local[i] = out.length
    out += replacer(match[0])

    last = match.index + match[0].length
    // A zero-length match would spin forever otherwise.
    if (match[0].length === 0) re.lastIndex += 1
  }
  for (let i = last; i < src.length; i += 1) local[i] = out.length + (i - last)
  out += src.slice(last)
  local[src.length] = out.length

  return { text: out, map: input.map.map((i) => local[i]) }
}


/**
 * Cleaned text, and where every original character went.
 *
 * URLs are NOT removed. They used to be, which deleted them from the page
 * the reader sees - a link the author put in their sentence simply was not
 * there any more. Whether a URL should be READ ALOUD is a narration
 * question, and it belongs to the normalizer, which speaks the host and
 * drops the path.
 *
 * The map exists because this function CHANGES LENGTHS - it deletes
 * citations and collapses whitespace - and the book's structure is
 * stored as offsets into the text. Cleaning without remapping shifted every
 * block and every emphasis span after the first citation, which showed up as
 * words split mid-syllable and characters disappearing between them.
 *
 * Idempotent: running it on already-cleaned text is the identity, which is
 * what lets the browser clean once and the server clean again harmlessly.
 */
export function cleanupTextWithMap(text: string): MappedText {
  let work = identity(text)
  work = replaceMapped(work, CITATION, () => '')

  // One rule for every run of newlines, deciding by how many there are.
  // Two passes - "collapse blank lines" then "single newlines become
  // spaces" - cannot work: the second eats the paragraph break the first
  // just created, welding every paragraph into one.
  work = replaceMapped(work, /[ \t]*\n[ \t\n]*/g, (match) =>
    (match.match(/\n/g)?.length ?? 0) >= 2 ? '\n\n' : ' ',
  )
  work = replaceMapped(work, /[ \t]{2,}/g, () => ' ')
  // Inline whitespace only: \s+ here would reach back across a paragraph
  // break and pull the next paragraph's opening punctuation up.
  work = replaceMapped(work, /[ \t]+(?=[.,;:!?)\]])/g, () => '')
  work = replaceMapped(work, /^\s+/g, () => '')
  work = replaceMapped(work, /\s+$/g, () => '')
  return work
}

export function cleanupText(text: string): string {
  return cleanupTextWithMap(text).text
}
