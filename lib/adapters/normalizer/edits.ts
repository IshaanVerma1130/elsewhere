/**
 * The edit map and its lookup, apart from the rules that produce it.
 *
 * The browser needs only this (read-along word timings map spoken words back
 * to raw text), and mapped-text.ts imports the narration rules, whose
 * lookbehind regexes throw at load on Safari before 16.4. Keep this file
 * free of imports so the client bundle never reaches them.
 */

/**
 * [normStart, normEnd, rawStart, rawEnd]: a normalized range produced by
 * rewriting a raw range. Everything outside the listed ranges is copied 1:1.
 * Sorted by normalized position and non-overlapping in normalized text (the
 * raw ranges of two edits may overlap when a later rule rewrote part of an
 * earlier rule's output).
 */
export type TextEdit = [number, number, number, number]

/** Raw range covering normalized [start, end). Inside an edit, the whole edit's raw range. */
export function toRawRange(edits: TextEdit[], start: number, end: number): [number, number] {
  // Copied text after an edit is 1:1 from that edit's raw end, so only the
  // nearest edit before a position matters, not the sum of them all.
  const shift = (pos: number, includeEmptyAtPos: boolean): number => {
    for (let i = edits.length - 1; i >= 0; i--) {
      const [ns, ne, , re] = edits[i]
      if (ne < pos || (ne === pos && (includeEmptyAtPos || ns < ne))) return pos + (re - ne)
    }
    return pos
  }
  const inside = (pos: number, atEnd: boolean): TextEdit | undefined =>
    edits.find(([ns, ne]) => (atEnd ? ns < pos && pos <= ne : ns <= pos && pos < ne))

  const s = inside(start, false)
  const e = inside(end, true)
  const rawStart = s ? s[2] : shift(start, true)
  const rawEnd = e ? e[3] : shift(end, false)
  return [rawStart, Math.max(rawStart, rawEnd)]
}
