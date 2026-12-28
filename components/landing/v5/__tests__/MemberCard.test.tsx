import { describe, it, expect, vi, afterEach } from 'vitest'
import { act, render, screen } from '@testing-library/react'

const mocks = vi.hoisted(() => ({ previewPrices: vi.fn() }))
vi.mock('@/lib/billing/checkout-client', () => ({ previewPrices: mocks.previewPrices }))

import { MemberCard } from '../MemberCard'

afterEach(() => vi.clearAllMocks())

const billing = { config: { environment: 'production' as const, token: 'live_x', prices: { monthly: 'pri_m', yearly: 'pri_y' } }, country: 'IN' }

describe('the home page Member card', () => {
  // Regression: the card quoted the USD list price from fixed copy, so a
  // visitor in India read $6 on the home page and was charged $3 at checkout.
  // It now shows what Paddle prices that visitor, and nothing until it does.
  it("shows Paddle's price for the visitor, never the USD list price first", async () => {
    let answer: (next: unknown) => void = () => {}
    mocks.previewPrices.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    render(<MemberCard items={['Unlimited books']} configured billing={billing} />)

    expect(screen.queryByText('$6')).toBeNull()

    await act(async () => answer({ monthly: { total: '$3' }, yearly: { total: '$30' } }))
    expect(screen.getByText('$3')).toBeDefined()
    expect(screen.getByText('Or $30 a year: two months free')).toBeDefined()
  })

  it('keeps the USD list price when Paddle is off', () => {
    render(<MemberCard items={['Unlimited books']} configured={false} />)
    expect(screen.getByText('$6')).toBeDefined()
    expect(mocks.previewPrices).not.toHaveBeenCalled()
  })
})
