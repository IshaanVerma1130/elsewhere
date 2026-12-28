// @vitest-environment jsdom
import { createElement } from 'react'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import { useDemoLoop, type DemoStep } from '../useDemoLoop'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function Host({ steps }: { steps: DemoStep[] }) {
  const { ref } = useDemoLoop(steps)
  return createElement('div', { ref })
}

describe('useDemoLoop', () => {
  // Regression guard for the contract "a demo never runs off-screen": the
  // loop used to be driven by timers alone, so a section scrolled away
  // mid-step kept firing its next steps for nobody. Leaving view must
  // cancel the pending hold, so step 2 never runs.
  it('a demo loop stops when its section leaves the screen', async () => {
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
    render(createElement(Host, { steps: [{ run: step1, holdMs: 1000 }, { run: step2, holdMs: 1000 }] }))

    act(() => notify({ isIntersecting: true, intersectionRatio: 0.6 }))
    await act(() => vi.advanceTimersByTimeAsync(500)) // mid-step-1
    expect(step1).toHaveBeenCalledTimes(1)

    act(() => notify({ isIntersecting: false, intersectionRatio: 0 }))
    await act(() => vi.advanceTimersByTimeAsync(10_000))
    expect(step2).not.toHaveBeenCalled()
  })
})
