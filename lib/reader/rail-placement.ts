/** The gap between the text column and the rail, in px. */
const RAIL_GAP = 16
/** Room kept free past the rail's right edge: the gap again, less a little. */
const RAIL_EDGE = 12
const RAIL_MAX = 224
/** Narrower than this, the "Current line" label and a line of text do not fit. */
const RAIL_MIN = 168
/** Phones: there is no margin, only the pill. */
const RAIL_MIN_VIEWPORT = 640
/** Where the rail sits once the page is scrolled: clear of the running head. */
const RAIL_TOP = 128

export type RailPlacement = { left: number; width: number; top: number }

/**
 * Where the rail goes, from the room that is actually there.
 *
 * It used to be a breakpoint - hidden below 1560px, and anchored to a
 * column 64rem wide - which hid it at 1280, 1440 and 1512 though the real
 * column (68ch, beside a contents list) left a margin wide enough for it.
 * Measured instead: beside the column's right edge, as wide as the margin
 * allows up to 224px, and not at all once that is too narrow to read.
 */
/**
 * Never higher than the column's own top, either. Fixed at 128px, near the
 * top of the page the rail rose above the text into the narration strip and
 * sat over its Generate button; it now waits beside the first line of the
 * text until the page scrolls past it.
 */
export function railPlacement(
  viewportWidth: number,
  columnRight: number,
  columnTop = 0,
): RailPlacement | null {
  if (viewportWidth < RAIL_MIN_VIEWPORT) return null
  const free = viewportWidth - columnRight
  const width = Math.min(RAIL_MAX, Math.max(0, free - RAIL_GAP - RAIL_EDGE))
  if (width < RAIL_MIN) return null
  return {
    left: Math.round(columnRight + RAIL_GAP),
    width: Math.round(width),
    top: Math.max(RAIL_TOP, Math.round(columnTop)),
  }
}
