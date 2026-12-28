/** The one state the Audio Studio shows for a book (spec §3). */
export type StudioState = 'setup' | 'making' | 'paused' | 'ready'

/**
 * Which of the four the book is in. A live run wins over everything: a
 * book being made is "making" whether it has audio yet or not.
 */
export function studioState(s: { ready: number; total: number; running: boolean }): StudioState {
  if (s.running) return 'making'
  if (s.total > 0 && s.ready >= s.total) return 'ready'
  return s.ready > 0 ? 'paused' : 'setup'
}

/**
 * Whole percent of the book made, the one way every surface says it:
 * floored, so it never claims more than exists, and 100 only once all of
 * it does. The Studio floored while the player's pill rounded, so the same
 * run read 87% in one and 88% in the other.
 */
export function madePercent(ready: number, total: number): number {
  if (total <= 0) return 0
  if (ready >= total) return 100
  return Math.min(99, Math.floor((ready / total) * 100))
}
