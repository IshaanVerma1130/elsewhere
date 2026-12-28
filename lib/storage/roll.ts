export const HOLD_MS = 350
export type RollStep = { advance: number; durationMs: number; skipped: number }

/** backlog: passages confirmed but not yet rolled past. */
export function nextRollStep(backlog: number, sinceLastMs: number): RollStep | null {
  if (backlog <= 0 || sinceLastMs < HOLD_MS) return null
  if (backlog > 3) return { advance: backlog - 2, durationMs: 220, skipped: backlog - 3 }
  return { advance: 1, durationMs: backlog > 1 ? 220 : 380, skipped: 0 }
}
