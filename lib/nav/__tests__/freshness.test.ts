import { describe, it, expect } from 'vitest'
import { createFreshness } from '../freshness'

describe('pages restored by Back', () => {
  // Regression: a book added in the Store, or audio deleted in the Studio,
  // was missing from the Library reached by Back until a reload. Back
  // restores Next's cached copy of the page and asks the server nothing.
  it('are refreshed when something changed since they were last shown, and only then', () => {
    let t = 0
    const f = createFreshness(() => t)
    f.shown('/library')
    t = 1
    f.shown('/store')
    expect(f.restoredNeedsRefresh('/library')).toBe(false) // nothing changed

    t = 2
    f.shown('/store')
    t = 3
    f.changed() // a book added from the Store
    t = 4
    expect(f.restoredNeedsRefresh('/library')).toBe(true)
    // Refreshed now, so a second Back to it is current.
    t = 5
    expect(f.restoredNeedsRefresh('/library')).toBe(false)
  })
})
