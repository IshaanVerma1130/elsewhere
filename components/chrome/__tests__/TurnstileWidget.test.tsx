import { describe, it, expect, vi, afterEach } from 'vitest'
import { render } from '@testing-library/react'
import { TurnstileWidget } from '../TurnstileWidget'

vi.mock('next/script', () => ({ default: () => null }))

afterEach(() => {
  delete (window as unknown as { turnstile?: unknown }).turnstile
})

describe('TurnstileWidget', () => {
  it('draws the widget again when a redirect empties its box, so a failed check can be retried', () => {
    // A failed check redirects to /signin without a page load. The component
    // stayed mounted but Turnstile's contents were cleared, and it believed it
    // had already drawn, so the reader was left with no widget and no way in.
    const turnstile = {
      render: vi.fn((el: HTMLElement) => {
        el.append(document.createElement('iframe'))
        return 'widget'
      }),
      remove: vi.fn(),
    }
    ;(window as unknown as { turnstile: unknown }).turnstile = turnstile

    const { container, rerender } = render(<TurnstileWidget siteKey="k" />)
    expect(turnstile.render).toHaveBeenCalledTimes(1)

    container.querySelector('div')!.replaceChildren()
    rerender(<TurnstileWidget siteKey="k" />)
    expect(turnstile.render).toHaveBeenCalledTimes(2)
  })
})
