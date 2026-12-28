import { describe, it, expect, vi, afterEach } from 'vitest'
import { act, render, screen } from '@testing-library/react'

const mocks = vi.hoisted(() => ({
  openCheckout: vi.fn(async () => {}),
  previewPrices: vi.fn(async () => ({ monthly: { total: '$6.00' }, yearly: { total: '$60.00' } })),
}))
vi.mock('@/lib/billing/checkout-client', () => ({ openCheckout: mocks.openCheckout, previewPrices: mocks.previewPrices }))

import { PricingPlans } from '../PricingPlans'

afterEach(() => vi.clearAllMocks())

const billing = {
  config: { environment: 'production' as const, token: 'live_x', prices: { monthly: 'pri_m', yearly: 'pri_y' } },
  user: { id: 'u1', email: 'a@b.dev' },
  autoCheckout: 'yearly' as const,
}

describe('PricingPlans coming back from sign-in with ?checkout=yearly', () => {
  // Regression: a signed-out visitor pressed "Become a member", signed in
  // with an account that already was one, and was still dropped into the
  // checkout, one click from paying for a second subscription.
  it('opens the checkout for a Free account and tells a Member they are one already', () => {
    const free = render(<PricingPlans signedIn configured plan="free" billing={billing} />)
    expect(mocks.openCheckout).toHaveBeenCalledTimes(1)
    free.unmount()
    mocks.openCheckout.mockClear()

    render(<PricingPlans signedIn configured plan="member" billing={billing} canManageBilling />)

    expect(mocks.openCheckout).not.toHaveBeenCalled()
    expect(screen.getByText(/already a member/i)).toBeDefined()
    expect(screen.getByRole('link', { name: 'Manage billing' }).getAttribute('href')).toBe('/account')
  })
})

describe('PricingPlans while Paddle is still pricing the visitor', () => {
  // Regression: the page painted the USD fallback ($6) first and swapped in
  // Paddle's price for the visitor's country a moment later, so a visitor in
  // India read $6, then a different figure.
  it('shows no USD price until Paddle answers with the local one', async () => {
    let answer: (next: { monthly: { total: string }; yearly: { total: string } }) => void = () => {}
    mocks.previewPrices.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    render(<PricingPlans signedIn configured plan="free" billing={{ config: billing.config, country: 'IN' }} />)

    expect(screen.queryByText('$6')).toBeNull()

    await act(async () => answer({ monthly: { total: '₹800' }, yearly: { total: '₹7,500' } }))
    expect(screen.getByText('₹800')).toBeDefined()
    expect(screen.queryByText('$6')).toBeNull()
  })
})
