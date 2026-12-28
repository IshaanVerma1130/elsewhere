import { describe, it, expect } from 'vitest'
import { billingConfigured } from '../config'

const ALL = {
  PADDLE_ENV: 'sandbox',
  PADDLE_API_KEY: 'k',
  PADDLE_WEBHOOK_SECRET: 's',
  NEXT_PUBLIC_PADDLE_CLIENT_TOKEN: 't',
  PADDLE_PRICE_MONTHLY: 'pri_m',
  PADDLE_PRICE_YEARLY: 'pri_y',
}

describe('billingConfigured', () => {
  it('is on only when all six values are set', () => {
    expect(billingConfigured(ALL)).toBe(true)
    for (const name of Object.keys(ALL)) {
      expect(billingConfigured({ ...ALL, [name]: '' }), `${name} empty`).toBe(false)
      expect(billingConfigured({ ...ALL, [name]: undefined }), `${name} missing`).toBe(false)
    }
  })

  // A typo like "prod" must not read as configured: the environment picks
  // which Paddle the checkout talks to.
  it('treats an unknown PADDLE_ENV as not configured', () => {
    expect(billingConfigured({ ...ALL, PADDLE_ENV: 'prod' })).toBe(false)
    expect(billingConfigured({ ...ALL, PADDLE_ENV: 'production' })).toBe(true)
  })
})
