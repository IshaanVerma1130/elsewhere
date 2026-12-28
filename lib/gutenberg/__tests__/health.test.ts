import { describe, it, expect } from 'vitest'
import { createGutenbergMonitor } from '../health'

describe('the Gutenberg monitor', () => {
  // The Store's notice must not flap on one slow answer, and must clear by
  // itself once Gutenberg answers again; a check that only ever said "down"
  // would leave the notice up for good.
  it('says down only after two failed answers in a row, and clears when it answers again', async () => {
    let clock = 0
    const answers = [false, true, false, false, true]
    const m = createGutenbergMonitor(async () => answers.shift()!, {
      now: () => clock,
      sleep: async () => {},
    })

    expect(m.isDown()).toBe(false) // nothing known yet, and the first check has started
    await m.settled() // false then true on the retry: a slow moment
    expect(m.isDown()).toBe(false)

    clock += 60_000
    m.isDown() // starts the next check
    await m.settled() // false, false: down
    expect(m.isDown()).toBe(true)

    clock += 60_000
    m.isDown()
    await m.settled() // true: back
    expect(m.isDown()).toBe(false)
  })
})
