import { describe, it, expect } from 'vitest'
import { railPlacement } from '../rail-placement'

describe('railPlacement', () => {
  it('fits the rail into the margin there is, rather than waiting for 1560px', () => {
    // A hard 1560px breakpoint hid the rail at 1280, 1440 and 1512, though
    // the real column (68ch beside the contents list) ends well short of
    // the window there. 1440 wide, column ending at 1150: 290px free.
    expect(railPlacement(1440, 1150)).toEqual({ left: 1166, width: 224, top: 128 })
    // Less room: narrower, still clear of the window edge (1280 - 12).
    expect(railPlacement(1280, 1070)).toEqual({ left: 1086, width: 182, top: 128 })
    // Too little to read a line in: none at all, not a sliver.
    expect(railPlacement(1280, 1110)).toBeNull()
  })

  it('does not rise above the text into the narration strip', () => {
    // At the top of the page the column starts at 240px, under the strip;
    // pinned at 128 the rail sat over the strip's Generate button.
    expect(railPlacement(1440, 1150, 240)?.top).toBe(240)
    // Scrolled, the column's top is above the viewport: back to 128.
    expect(railPlacement(1440, 1150, -3000)?.top).toBe(128)
  })
})
