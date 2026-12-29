import { describe, it, expect } from 'vitest'
import { bucketFor, expiresAt } from '../window'

describe('fixed windows', () => {
  it('puts a whole window into one bucket', () => {
    // A fixed window is one row per (key, bucket). Two requests in the
    // same window must land on the same row or the count never adds up.
    const w = 60
    expect(bucketFor(0, w)).toBe(0)
    expect(bucketFor(59_999, w)).toBe(0)
    expect(bucketFor(60_000, w)).toBe(1)
  })

  it('expires a bucket at the end of its own window', () => {
    // Cleanup deletes on this column, so an expiry inside the window
    // would delete rows that are still counting.
    expect(expiresAt(1, 60).getTime()).toBe(120_000)
  })
})
