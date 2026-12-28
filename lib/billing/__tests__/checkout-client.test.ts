// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest'

const open = vi.fn()
vi.mock('@paddle/paddle-js', () => ({ initializePaddle: async () => ({ Checkout: { open } }) }))

describe('openCheckout', () => {
  // Regression guard: Paddle's overlay lets the buyer switch to another
  // email by default. A subscription under a different email is one the
  // lapse job cannot find for this account, so the overlay must not allow it.
  it('does not let the buyer change the checkout email', async () => {
    const { openCheckout } = await import('../checkout-client')

    await openCheckout(
      { environment: 'sandbox', token: 't', prices: { monthly: 'pri_m', yearly: 'pri_y' } },
      'yearly',
      { id: 'u1', email: 'a@b.dev' },
    )

    expect(open).toHaveBeenCalledWith(expect.objectContaining({ settings: expect.objectContaining({ allowLogout: false }) }))
  })
})
