import { describe, it, expect } from 'vitest'
import { bandSegments } from '../band'

describe('bandSegments', () => {
  it('draws the part of a book that does not fit past the end of the band', () => {
    const { segments, fits, shortBy } = bandSegments(
      { quotaBytes: 1000, storedBytes: 600, reservedBytes: 170, freeBytes: 230 },
      300
    )
    expect(fits).toBe(false)
    expect(shortBy).toBe(70)
    expect(segments.at(-2)).toEqual({ kind: 'preview', from: 0.77, to: 1 })
    expect(segments.at(-1)).toEqual({ kind: 'overflow', from: 1, to: 1.07 })
  })
})
