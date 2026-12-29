/**
 * A note as one line: whitespace collapsed, cut at `max` characters with an
 * ellipsis. It is what a screen reader hears for the note's glyph, and what
 * a narrow preview can show without the note's line breaks pushing it tall.
 */
export function notePreview(note: string, max = 120): string {
  const line = note.replace(/\s+/g, ' ').trim()
  return line.length > max ? `${line.slice(0, max).trimEnd()}…` : line
}
