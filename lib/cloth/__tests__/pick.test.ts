import { describe, it, expect } from 'vitest'
import { clothFromPixels } from '../pick'

/** A cover as packed RGB: `share` of it in `ink`, the rest in `ground`. */
function cover(ground: [number, number, number], ink: [number, number, number], share: number): Uint8Array {
  const n = 400
  const out = new Uint8Array(n * 3)
  for (let i = 0; i < n; i++) out.set(i < n * share ? ink : ground, i * 3)
  return out
}

describe('clothFromPixels', () => {
  it('binds a mostly-white cover by the colour of its title, not its paper', () => {
    // White paper is most of the pixels; if greys voted, every pale cover
    // would come out the same grey binding.
    expect(clothFromPixels(cover([250, 248, 244], [180, 30, 40], 0.2))).toMatch(/oxblood|madder/)
    expect(clothFromPixels(cover([250, 248, 244], [30, 60, 140], 0.2))).toBe('navy')
  })

  it('binds a cover with almost no colour in a neutral cloth, by how dark it is', () => {
    expect(clothFromPixels(cover([20, 20, 22], [240, 240, 240], 0.3))).toBe('charcoal')
    expect(clothFromPixels(cover([200, 200, 205], [190, 40, 40], 0.05))).toBe('slate')
  })
})
