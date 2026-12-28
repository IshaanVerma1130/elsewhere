import { describe, it, expect } from 'vitest'
import { refundRequestMail } from '../refund-request'

const payment = (id: string, billedAt: string, total = '10000') => ({
  id,
  billedAt,
  status: 'completed',
  description: 'Member yearly',
  total,
  currencyCode: 'USD',
})

const base = {
  userId: 'u1',
  email: 'reader@example.com',
  subscriptionId: 'sub_1',
  customerId: 'ctm_1',
  status: 'active',
  interval: 'year' as const,
  reason: 'Bought by mistake.',
  now: new Date('2026-11-10T12:00:00Z'),
}

describe('refundRequestMail', () => {
  it('tells the operator how old the latest payment is and which payment to refund', () => {
    // The refund is made by hand in Paddle. A mail that cannot name the payment
    // or its age sends the operator back to the dashboard to look it up first.
    const mail = refundRequestMail({ ...base, payments: [payment('txn_new', '2026-11-03T12:00:00Z')] })

    expect(mail.text).toContain('Latest payment: 2026-11-03 (7 days ago), $100, completed, txn_new')
    expect(mail.text).toContain('Bought by mistake.')
    expect(mail.text).toContain('sub_1')
  })

  it('says so when Paddle could not be asked, instead of printing no payments', () => {
    const mail = refundRequestMail({ ...base, payments: null })

    expect(mail.text).toContain('Paddle could not be reached')
    expect(mail.text).not.toContain('none listed')
  })
})
