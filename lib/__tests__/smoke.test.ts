import { describe, it, expect } from 'vitest'

describe('test tooling', () => {
  it('runs', () => {
    expect(1 + 1).toBe(2)
  })

  it('has Intl.Segmenter available for sentence segmentation', () => {
    expect(typeof Intl.Segmenter).toBe('function')
  })
})
