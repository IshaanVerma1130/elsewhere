import { describe, it, expect } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { LandingFaq } from '../LandingFaq'
import { FAQS } from '../faq-content'

describe('LandingFaq', () => {
  it('opens a closed question on click and links button to answer region', () => {
    render(<LandingFaq />)
    expect(screen.getByRole('heading', { level: 2, name: /Frequently Asked Questions/i })).toBeDefined()

    // The first question starts open, so toggle the second, which starts closed.
    const { q, a } = FAQS[1]
    const button = screen.getByRole('button', { name: q })
    expect(button.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('region', { name: q })).toBeNull()

    fireEvent.click(button)

    expect(button.getAttribute('aria-expanded')).toBe('true')
    const region = screen.getByRole('region', { name: q })
    expect(region.textContent).toBe(a)
    expect(button.getAttribute('aria-controls')).toBe(region.id)
  })
})
