// @vitest-environment jsdom
import { afterEach, describe, it, expect } from 'vitest'
import { createRef } from 'react'
import { render, screen } from '@testing-library/react'
import { NotePopover } from '../BookNote'
import { ScrollRootContext } from '@/lib/reader/scroll-root'

describe('NotePopover in a reader stage', () => {
  const width = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth')
  afterEach(() => {
    if (width) Object.defineProperty(HTMLElement.prototype, 'offsetWidth', width)
    document.body.innerHTML = ''
  })

  it('a footnote opened near the stage edge is kept to the stage', () => {
    // The note was portalled to the body and kept to the window, so on the
    // landing a note opened near the stage's right edge hung past it, over
    // the section's copy beside the stage.
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => 300 })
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
        <NotePopover anchor={{ x: 600, top: 500, bottom: 520 }} note="A note." owner={null} onClose={() => {}} />
      </ScrollRootContext.Provider>,
      { container: scroller },
    )

    // Centred on x = 600 it would end at 750; kept to the stage it ends
    // 8px inside its right edge (700 - 8 - 300 = 392), less the stage's
    // left at 100, since the stage is what `fixed` resolves against.
    const note = screen.getByRole('note')
    expect(outer.contains(note)).toBe(true)
    expect(note.style.left).toBe('292px')
  })
})
