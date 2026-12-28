// @vitest-environment jsdom
import { createElement } from 'react'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'

// jsdom never sets isTrusted, so the trust check is stubbed to accept the
// event; the real one is a one-line isTrusted/contains test.
vi.mock('next/link', () => ({ default: () => null }))
vi.mock('../visitorEvent', () => ({ isTrusted: () => true }))

import { FeatureSection } from '../FeatureSection'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('FeatureSection', () => {
  // Regression guard: a visitor clicking inside a demo used to collide with
  // the loop's scripted clicks. A trusted pointerdown must pause the loop,
  // so the next step never runs.
  it('a visitor pressing inside a demo pauses it', async () => {
    vi.useFakeTimers()
    let notify: (e: Partial<IntersectionObserverEntry>) => void = () => {}
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(cb: (entries: IntersectionObserverEntry[]) => void) {
          notify = (e) => cb([e as IntersectionObserverEntry])
        }
        observe() {}
        disconnect() {}
        unobserve() {}
      },
    )
    const step1 = vi.fn()
    const step2 = vi.fn()
    const { getByTestId, getByRole } = render(
      createElement(FeatureSection, {
        id: 'x',
        title: 'T',
        lines: 'l',
        demo: createElement('p', { 'data-testid': 'inside' }, 'demo'),
        steps: [{ run: step1, holdMs: 1000 }, { run: step2, holdMs: 1000 }],
      }),
    )
    act(() => notify({ isIntersecting: true, intersectionRatio: 0.6 }))
    await act(() => vi.advanceTimersByTimeAsync(500))
    expect(step1).toHaveBeenCalledTimes(1)

    act(() => {
      getByTestId('inside').dispatchEvent(new Event('pointerdown', { bubbles: true }))
    })
    await act(() => vi.advanceTimersByTimeAsync(10_000))
    expect(step2).not.toHaveBeenCalled()
    expect(getByRole('button', { name: 'Pause demo' }).getAttribute('aria-pressed')).toBe('true')
  })

  // Regression guard: the Pause demo button sits inside the listened
  // container, so pressing it paused on pointerdown and then the click
  // toggled it straight back to playing. One press must be one toggle.
  it('pressing Pause demo pauses once, not twice', () => {
    vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} unobserve() {} })
    const { getByRole } = render(
      createElement(FeatureSection, {
        id: 'x', title: 'T', lines: 'l', demo: createElement('p', null, 'demo'),
        steps: [{ run: vi.fn(), holdMs: 1000 }],
      }),
    )
    const btn = getByRole('button', { name: 'Pause demo' })
    act(() => {
      btn.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    })
    act(() => btn.click())
    expect(btn.getAttribute('aria-pressed')).toBe('true')
  })
})
