import { describe, it, expect, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ list: vi.fn() }))
vi.mock('@paddle/paddle-node-sdk', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@paddle/paddle-node-sdk')>()),
  Paddle: class {
    transactions = { list: mocks.list }
  },
}))

import { getPayments } from '../paddle-api'
import { refundRequestMail } from '../refund-request'

const txn = (id: string, grandTotal: string, billedAt: string) => ({
  id,
  status: 'completed',
  billedAt,
  details: { totals: { grandTotal, currencyCode: 'USD' }, lineItems: [{ product: { name: 'Member' } }] },
})

describe('getPayments', () => {
  it('leaves out a switch that was settled from credit, so it is neither listed nor called the latest payment', async () => {
    // Regression: switching yearly to monthly creates a $0 transaction. The
    // account page listed it as "$0 Paid", and the refund mail named it as the
    // latest payment, sending the operator to a transaction with nothing to refund.
    process.env.PADDLE_API_KEY = 'pdl_test_key'
    process.env.PADDLE_ENV = 'sandbox'
    mocks.list.mockReturnValue(
      (async function* () {
        yield txn('txn_switch', '0', '2026-11-02T10:00:00Z')
        yield txn('txn_year', '10000', '2026-10-27T10:00:00Z')
      })(),
    )

    const payments = await getPayments('ctm_1', 12)
    expect(payments.map((p) => p.id)).toEqual(['txn_year'])

    const mail = refundRequestMail({
      userId: 'u1',
      email: 'sam@example.com',
      subscriptionId: 'sub_1',
      customerId: 'ctm_1',
      status: 'active',
      interval: 'month',
      payments,
      reason: '',
      now: new Date('2026-11-03T12:00:00Z'),
    })
    expect(mail.text).toContain('Latest payment: 2026-10-27')
    expect(mail.text).toContain('txn_year')
  })
})
