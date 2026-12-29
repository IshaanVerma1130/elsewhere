import { describe, it, expect } from 'vitest'
import { layoutMarkers, pagesMarkerLeft } from '../marker-layout'

describe('where note markers sit in the margin', () => {
  it('pushes a marker down off the one above it, and leaves clear ones alone', () => {
    // Two notes on neighbouring lines would print on top of each other, and
    // the lower one could not be reached.
    expect(layoutMarkers([100, 105, 300], 24, 4)).toEqual([100, 128, 300])
    expect(layoutMarkers([100, 200, 300], 24, 4)).toEqual([100, 200, 300])
  })
})

describe('where a note marker stands in Pages', () => {
  // Pages lays the whole chapter out as columns and slides it sideways, so a
  // line of another spread has a rect too, off the box. Markers drawn for
  // those stood in the margin beside lines nobody could see.
  const box = { left: 100, width: 1000 }
  it('stands past the right edge of the line\'s own column, and not at all off the spread', () => {
    // Two 480px columns with a 40px gutter.
    expect(pagesMarkerLeft(box, 40, true, 150, 12)).toBe(100 + 480 + 12)
    expect(pagesMarkerLeft(box, 40, true, 700, 12)).toBe(100 + 1000 + 12)
    expect(pagesMarkerLeft(box, 40, false, 150, 12)).toBe(100 + 1000 + 12)
    expect(pagesMarkerLeft(box, 40, true, 50, 12)).toBeNull()
    expect(pagesMarkerLeft(box, 40, true, 1400, 12)).toBeNull()
  })
})
