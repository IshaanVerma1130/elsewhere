import { describe, it, expect } from 'vitest'
import { barReducer, type BarState } from '../useBarVisibility'

const hidden: BarState = { shown: false, pointerInZone: false, focusInside: false, travel: 0, byScroll: false }
const shown: BarState = { ...hidden, shown: true }

describe('when the reader’s bar shows', () => {
  it('hides on scrolling down and shows on a real scroll up or Esc', () => {
    expect(barReducer(shown, { kind: 'scroll', dy: 120 }, false).shown).toBe(false)
    expect(barReducer(hidden, { kind: 'scroll', dy: -20 }, false).shown).toBe(false) // reading jitter, not a request
    expect(barReducer(hidden, { kind: 'scroll', dy: -60 }, false).shown).toBe(true)
    expect(barReducer(hidden, { kind: 'escape' }, false).shown).toBe(true)
  })

  it('never hides while a panel holds it open', () => {
    expect(barReducer(shown, { kind: 'scroll', dy: 300 }, true).shown).toBe(true)
    expect(barReducer(shown, { kind: 'idle' }, true).shown).toBe(true)
  })

  // A keyboard user tabbing into the bar must see where focus went.
  it('shows while focus is inside it, and does not idle or scroll away under the focus', () => {
    const focused = barReducer(hidden, { kind: 'focus', inside: true }, false)
    expect(focused.shown).toBe(true)
    expect(barReducer(focused, { kind: 'idle' }, false).shown).toBe(true)
    expect(barReducer(focused, { kind: 'scroll', dy: 200 }, false).shown).toBe(true)
  })

  it('idles away only once the pointer has left the top', () => {
    const hovering = barReducer(hidden, { kind: 'pointerTop', inZone: true }, false)
    expect(hovering.shown).toBe(true)
    expect(barReducer(hovering, { kind: 'idle' }, false).shown).toBe(true)
    const left = barReducer(hovering, { kind: 'pointerTop', inZone: false }, false)
    expect(barReducer(left, { kind: 'idle' }, false).shown).toBe(false)
  })

  it('shows on a phone’s scroll up, and stays until the reader scrolls down again', () => {
    // Regression: on a phone the Library button popped in for a moment and
    // vanished. A touch scroll arrives as many small steps, so the 40px had
    // to come in one event; and once shown, the idle timer or the bounce at
    // the end of the fling took it away while the reader was still looking.
    const run = (s: BarState, events: Parameters<typeof barReducer>[1][]) =>
      events.reduce((acc, e) => barReducer(acc, e, false), s)
    const up = run(hidden, Array.from({ length: 6 }, () => ({ kind: 'scroll' as const, dy: -8 })))
    expect(up.shown).toBe(true)
    expect(run(up, [{ kind: 'scroll', dy: 6 }, { kind: 'idle' }]).shown).toBe(true)
    expect(run(up, [{ kind: 'scroll', dy: 30 }]).shown).toBe(false)
  })
})
