import { describe, it, expect } from 'vitest'
import pkg from '../../../package.json'
import { RELEASES } from '../entries'

const parts = (v: string) => v.split('.').map(Number)
const newer = (a: string, b: string) => {
  const [x, y] = [parts(a), parts(b)]
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]
  return false
}

describe('the changelog', () => {
  it('has an entry for the version being released, newest first', () => {
    // A release PR bumps package.json and must add its entry in the same
    // change; this is what notices when it forgets, or lists it out of order.
    expect(RELEASES[0].version).toBe(pkg.version)
    for (let i = 1; i < RELEASES.length; i++) {
      expect(newer(RELEASES[i - 1].version, RELEASES[i].version), RELEASES[i].version).toBe(true)
    }
  })
})
