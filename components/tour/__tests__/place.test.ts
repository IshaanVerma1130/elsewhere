import { describe, it, expect } from 'vitest'
import { placeTourCard, type Box } from '../place'

const size = { width: 320, height: 360 }
const overlaps = (a: Box, b: Box) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
const cardBox = (p: { left: number; top: number }): Box => ({ ...p, right: p.left + size.width, bottom: p.top + size.height })

describe('placeTourCard', () => {
  // Regression: the Studio's "More options", at the foot of a phone's bottom
  // sheet, got its card clamped down over it and past the window's edge.
  it('keeps the card inside the window and off the control it explains', () => {
    const view = { width: 390, height: 844 }
    for (const target of [
      { left: 20, top: 800, right: 370, bottom: 836 }, // at the very bottom
      { left: 20, top: 8, right: 370, bottom: 44 }, // at the very top
      { left: 20, top: 380, right: 370, bottom: 420 }, // mid-screen
    ]) {
      const card = cardBox(placeTourCard(target, size, view))
      expect(overlaps(card, target)).toBe(false)
      expect(card.top).toBeGreaterThanOrEqual(0)
      expect(card.bottom).toBeLessThanOrEqual(view.height)
    }
  })

  it('puts the card beside a side sheet rather than over the panel it explains', () => {
    const sheet = { left: 1024, top: 0, right: 1440, bottom: 900 }
    const target = { left: 1044, top: 820, right: 1420, bottom: 856 }
    const card = cardBox(placeTourCard(target, size, { width: 1440, height: 900 }, sheet))
    expect(card.right).toBeLessThanOrEqual(sheet.left)
  })
})
