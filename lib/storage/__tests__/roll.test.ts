import { describe, it, expect } from 'vitest'
import { nextRollStep } from '../roll'

describe('nextRollStep', () => {
  it('holds each line, speeds up under backlog, and skips past three', () => {
    expect(nextRollStep(1, 100)).toBeNull()
    expect(nextRollStep(1, 400)).toEqual({ advance: 1, durationMs: 380, skipped: 0 })
    expect(nextRollStep(3, 400)).toEqual({ advance: 1, durationMs: 220, skipped: 0 })
    expect(nextRollStep(15, 400)).toEqual({ advance: 13, durationMs: 220, skipped: 12 })
  })
})
