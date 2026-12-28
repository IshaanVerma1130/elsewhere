import type { TourName } from './db'

/**
 * Tours finished in this tab. The server's `pending` is the record, but a
 * page restored by Back comes from Next's client cache, rendered before
 * the tour was finished - and said `pending` again. Kept in memory: a
 * reload asks the server afresh, which by then knows.
 */
const seen = new Set<TourName>()

export function markTourSeenHere(name: TourName): void {
  seen.add(name)
}

export function tourSeenHere(name: TourName): boolean {
  return seen.has(name)
}

/** Replay: the server has forgotten them, so this tab does too. */
export function forgetToursHere(): void {
  seen.clear()
}
