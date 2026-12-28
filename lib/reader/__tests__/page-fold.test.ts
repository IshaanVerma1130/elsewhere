import { describe, expect, it } from 'vitest'
import { held, roll, type Pt } from '../page-fold'

const page = { left: 0, top: 0, right: 400, bottom: 800 }
const area = (p: Pt[]) =>
  Math.abs(p.reduce((s, a, i) => s + (a.x * p[(i + 1) % p.length].y - p[(i + 1) % p.length].x * a.y), 0)) / 2
const apply = ([a, b, c, d, e, f]: number[], p: Pt): Pt => ({ x: a * p.x + c * p.y + e, y: b * p.x + d * p.y + f })

describe('roll', () => {
  it('puts the grabbed point at the finger, drawn at the pages height', () => {
    const o = { x: 380, y: 600 }
    const f = { x: 120, y: 560 }
    for (const r of [0, 30]) {
      const flap = roll(page, o, f, r).bands[4]!
      const landed = apply(flap.matrix, o)
      expect(landed.x).toBeCloseTo(f.x)
      // Seen from above, the page held up off the screen is drawn higher by its height.
      expect(landed.y).toBeCloseTo(f.y - 0.4 * 2 * r)
    }
  })
})

describe('held', () => {
  // Regression: a finger dragged low folded the page up from its foot, tearing it from the binding.
  it('keeps the binding flat however the finger is dragged', () => {
    const binding = [{ x: 0, y: 0 }, { x: 0, y: 800 }]
    const o = { x: 380, y: 300 }
    const f = held(binding, o, { x: 250, y: 780 }, () => 30, 700)
    const flat = roll(page, o, f, 30).flat
    for (const y of [0, 800]) expect(flat.some((p) => Math.abs(p.x) < 1 && Math.abs(p.y - y) < 1)).toBe(true)
  })
})

describe('a page barely pulled', () => {
  // Regression: at any slant the corner beyond the grab stood at full size from the first pixel, then snapped flat on let-go.
  it('has almost nothing lifted when the finger has hardly moved, at any angle', () => {
    const binding = [{ x: 0, y: 0 }, { x: 0, y: 800 }]
    const o = { x: 388, y: 500 }
    for (const deg of [5, 20, 45]) {
      const f = held(binding, o, { x: o.x - Math.cos((deg * Math.PI) / 180) * 3, y: o.y + Math.sin((deg * Math.PI) / 180) * 3 }, () => 0, 700)
      const lifted = 390 * 800 - area(roll(page, o, f, 0).flat)
      expect(lifted).toBeLessThan(5000)
    }
  })
})
