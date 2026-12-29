/** The part of the viewport nothing sits over: below the running head, above the transport. */
export type Bounds = { top: number; bottom: number; left: number; right: number }

const GAP = 8

/**
 * Where the mark popover goes, given the selection it belongs to.
 *
 * Above the selection when it fits, so the words being marked stay in
 * view; below it when it does not - near the top of the screen "above"
 * meant over the running head, or off the screen entirely once the note
 * box opened and the popover grew upward. Centred on the selection, then
 * clamped by its OWN width: clamping the centre point alone let half of it
 * hang off a phone's edge.
 */
export function placePopover(
  anchor: { x: number; top: number; bottom: number },
  size: { width: number; height: number },
  bounds: Bounds,
): { left: number; top: number } {
  const maxLeft = bounds.right - GAP - size.width
  const left = Math.max(bounds.left + GAP, Math.min(anchor.x - size.width / 2, maxLeft))

  const above = anchor.top - GAP - size.height
  if (above >= bounds.top + GAP) return { left, top: above }

  const below = anchor.bottom + GAP
  // Neither side has room (a very short window): keep it inside the
  // bounds rather than off them, even if that covers the selection.
  const maxTop = bounds.bottom - GAP - size.height
  return { left, top: Math.max(bounds.top + GAP, Math.min(below, maxTop)) }
}
