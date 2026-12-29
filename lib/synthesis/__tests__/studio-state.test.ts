import { describe, it, expect } from 'vitest'
import { madePercent, studioState } from '../studio-state'

describe('which state the studio shows', () => {
  it('follows where the book stands, one state at a time', () => {
    expect(studioState({ ready: 0, total: 551, running: false })).toBe('setup')
    expect(studioState({ ready: 10, total: 551, running: true })).toBe('making')
    expect(studioState({ ready: 0, total: 551, running: true })).toBe('making')
    expect(studioState({ ready: 10, total: 551, running: false })).toBe('paused')
    expect(studioState({ ready: 551, total: 551, running: false })).toBe('ready')
  })
})


describe('the percent made', () => {
  it('is floored, so the Studio and the player pill cannot disagree by rounding', () => {
    // Regression: 447 of 510 is 87.6%; the pill rounded it to 88, the Studio floored it to 87.
    expect(madePercent(447, 510)).toBe(87)
    // Never 100 while a passage is still to make.
    expect(madePercent(509, 510)).toBe(99)
    expect(madePercent(510, 510)).toBe(100)
  })
})
