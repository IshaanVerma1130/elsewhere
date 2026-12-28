import { describe, it, expect } from 'vitest'
import { lapseDryRun } from '../lapse'

describe('LAPSE_CLEANUP_DRY_RUN', () => {
  // The only thing that lets the job delete. A typo or an empty value must
  // never be it, and a quoted "false" (docker's --env-file keeps quotes) is
  // not stripped: it stays a dry run, loudly.
  it('deletes only on the exact string false, and says so when a quoted false is ignored', () => {
    expect(lapseDryRun('false')).toEqual({ dryRun: false, warning: null })
    for (const raw of [undefined, '', 'False', '0', 'no', 'true']) {
      expect(lapseDryRun(raw)).toEqual({ dryRun: true, warning: null })
    }
    for (const raw of ['"false"', "'false'"]) {
      const answer = lapseDryRun(raw)
      expect(answer.dryRun).toBe(true)
      expect(answer.warning).toContain('quotes')
    }
  })
})
