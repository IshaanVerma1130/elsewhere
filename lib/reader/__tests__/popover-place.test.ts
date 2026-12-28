import { describe, it, expect } from 'vitest'
import { placePopover } from '../popover-place'

const screen = { top: 64, bottom: 700, left: 0, right: 375 }
const size = { width: 300, height: 180 }

describe('where the mark popover sits', () => {
  it('goes below a selection near the top rather than over the running head', () => {
    // Reported: marking a line just under the header put the popover on
    // top of the header, and opening the note box pushed it further up.
    const { top } = placePopover({ x: 180, top: 120, bottom: 140 }, size, screen)
    expect(top).toBe(148)
  })

  it('stays wholly on a phone screen for a selection at its edge', () => {
    const { left } = placePopover({ x: 360, top: 500, bottom: 520 }, size, screen)
    expect(left + size.width).toBeLessThanOrEqual(375 - 8)
    expect(left).toBeGreaterThanOrEqual(8)
  })
})
