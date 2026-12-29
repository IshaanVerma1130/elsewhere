/** A box on screen, in viewport pixels. */
export type Box = { left: number; top: number; right: number; bottom: number }

const GAP = 12
/** Clear of the window's edge. */
const EDGE = 8

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(v, Math.max(lo, hi)))

/**
 * Where a tour card goes, given the control it points at.
 *
 * Never over the control: the card is there to explain it. A control in a
 * side sheet gets the card in the room beside the sheet, so the panel being
 * explained stays uncovered; otherwise above it, below it, then to either
 * side. Every placement is held inside the window. Only when none of those
 * fits (a window smaller than the card plus the control) does it fall back
 * to the top or the bottom of the window, over as little of it as it can.
 */
export function placeTourCard(
  target: Box,
  size: { width: number; height: number },
  view: { width: number; height: number },
  /** The sheet the control is in, when it is in one. */
  sheet?: Box | null,
): { left: number; top: number } {
  const maxLeft = view.width - EDGE - size.width
  const maxTop = view.height - EDGE - size.height
  const centredX = clamp((target.left + target.right) / 2 - size.width / 2, EDGE, maxLeft)
  const centredY = clamp((target.top + target.bottom) / 2 - size.height / 2, EDGE, maxTop)
  const fitsY = size.height <= view.height - EDGE * 2

  if (sheet && fitsY) {
    if (sheet.left - GAP - size.width >= EDGE) return { left: sheet.left - GAP - size.width, top: centredY }
    if (sheet.right + GAP + size.width <= view.width - EDGE) return { left: sheet.right + GAP, top: centredY }
  }

  const above = target.top - GAP - size.height
  if (above >= EDGE) return { left: centredX, top: above }
  const below = target.bottom + GAP
  if (below <= maxTop) return { left: centredX, top: below }

  if (fitsY) {
    const before = target.left - GAP - size.width
    if (before >= EDGE) return { left: before, top: centredY }
    const after = target.right + GAP
    if (after <= maxLeft) return { left: after, top: centredY }
  }

  // Held to the top or the bottom of the window, whichever covers less of it.
  const covered = (top: number) => Math.max(0, Math.min(top + size.height, target.bottom) - Math.max(top, target.top))
  const high = clamp(above, EDGE, maxTop)
  const low = clamp(below, EDGE, maxTop)
  return { left: centredX, top: covered(high) <= covered(low) ? high : low }
}
