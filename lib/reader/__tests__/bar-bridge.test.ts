import { describe, it, expect } from 'vitest'
import { bridgeExtensions } from '../bar-bridge'

describe('one passage, one bar', () => {
  it('bridges the gap between the parts of a passage', () => {
    // A chunk is ~900 characters and regularly spans three paragraphs.
    // Drawn as three bars it read as three passages, and clicking the
    // third looked like it played the wrong one.
    const out = bridgeExtensions([
      { chunkId: 'a', top: 0, bottom: 100 },
      { chunkId: 'a', top: 130, bottom: 200 },
      { chunkId: 'a', top: 220, bottom: 260 },
    ])
    expect(out.get(0)).toBe(30)
    expect(out.get(1)).toBe(20)
    // The last part ends the passage: nothing to reach.
    expect(out.has(2)).toBe(false)
  })

  it('leaves a different passage alone', () => {
    const out = bridgeExtensions([
      { chunkId: 'a', top: 0, bottom: 100 },
      { chunkId: 'b', top: 130, bottom: 200 },
    ])
    expect(out.size).toBe(0)
  })
})
