// @vitest-environment jsdom
import { describe, it, expect } from 'vitest'
import { createRef } from 'react'
import { render, screen } from '@testing-library/react'
import { MarkPopover } from '../MarkPopover'
import { ScrollRootContext } from '@/lib/reader/scroll-root'

describe('MarkPopover in a reader stage', () => {
  it('a popover inside a reader stage is placed relative to the stage', () => {
    // The landing's stage is transformed, which makes it the box
    // `position: fixed` resolves against. The popover was placed in window
    // coordinates, so on the landing it landed offset by wherever the stage
    // sat on the page, and the stage's paint containment clipped it.
    const outer = document.createElement('div')
    outer.className = 'reader-stage'
    outer.getBoundingClientRect = () =>
      ({ left: 100, top: 300, right: 700, bottom: 700, width: 600, height: 400, x: 100, y: 300 }) as DOMRect
    const scroller = document.createElement('div')
    outer.append(scroller)
    document.body.append(outer)
    const ref = createRef<HTMLElement | null>() as { current: HTMLElement | null }
    ref.current = scroller

    render(
      <ScrollRootContext.Provider value={ref}>
        <MarkPopover
          target={{ x: 400, top: 500, bottom: 520 }}
          onPick={() => {}}
          onNote={() => {}}
          onDelete={() => {}}
          onDismiss={() => {}}
        />
      </ScrollRootContext.Provider>,
      { container: scroller },
    )

    // Above the words (500 - 8px gap, at jsdom's zero height), centred on
    // x = 400 - each less the stage's corner at (100, 300).
    const pop = screen.getByRole('dialog')
    expect(pop.style.left).toBe('300px')
    expect(pop.style.top).toBe('192px')
  })
})
