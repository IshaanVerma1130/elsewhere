/**
 * The playing element's clock, readable without React.
 *
 * The word underline needs the position sixty times a second; the store's
 * `offsetMs` is written on `timeupdate`, four times a second, and a
 * subscription to it re-renders the book. The player registers a reader of
 * whichever element is playing, and the paint loop calls it directly.
 */
let read: (() => number | null) | null = null

export function setNarrationClock(next: (() => number | null) | null): void {
  read = next
}

/** Current playback position in ms of the active element, or null when nothing is registered. */
export function narrationNowMs(): number | null {
  return read ? read() : null
}
