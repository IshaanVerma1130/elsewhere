/**
 * Where each note marker goes down the margin, given where its line is.
 *
 * `tops` are the lines' tops in document order. Two notes on one line, or on
 * neighbouring lines closer than a marker is tall, would print on top of each
 * other, and the lower would be unreachable - so a marker closer than
 * `size + gap` to the one above it is pushed down to that distance. Pushing
 * cascades: a run of close notes becomes an evenly spaced column.
 */
export function layoutMarkers(tops: number[], size: number, gap: number): number[] {
  const placed: number[] = []
  for (let i = 0; i < tops.length; i += 1) {
    placed.push(i === 0 ? tops[i] : Math.max(tops[i], placed[i - 1] + size + gap))
  }
  return placed
}

/**
 * Where a marker stands, in viewport px, for a line in Pages - or null when
 * the line is not on the spread showing.
 *
 * Pages lays the chapter out in columns and slides it sideways, so every
 * line of the chapter has a rect and only the two columns inside `box` are on
 * screen. A marker stands past the right edge of the column its line is in:
 * in the gutter for the first column of a spread, in the margin for the
 * second (or the only) one. `lineLeft` is the line's own left edge, which
 * says which column that is.
 */
export function pagesMarkerLeft(
  box: { left: number; width: number },
  gap: number,
  double: boolean,
  lineLeft: number,
  offset: number,
): number | null {
  if (lineLeft < box.left - 1 || lineLeft > box.left + box.width) return null
  const column = double ? (box.width - gap) / 2 : box.width
  const second = double && lineLeft >= box.left + column + gap / 2
  return box.left + (second ? column + gap : 0) + column + offset
}
