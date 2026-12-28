import { describe, it, expect } from 'vitest'
import { listCustomerSubscriptions } from '../paddle-api'

const pages = <T>(items: T[]) => ({
  async *[Symbol.asyncIterator]() {
    for (const item of items) yield item
  },
})

describe('listCustomerSubscriptions', () => {
  // Paddle reuses a customer record by email, so a buyer's new checkout can
  // land on a customer id our row has never seen: the stored one has gone
  // stale. Asking by email as well finds the subscription that is paying.
  it('asks for the subscriptions of the stored customer and of every customer under the email', async () => {
    let asked: string[] = []
    let customerQuery: unknown
    const client = {
      customers: {
        list: (q: unknown) => {
          customerQuery = q
          return pages([{ id: 'ctm_other' }])
        },
      },
      subscriptions: {
        list: (q: { customerId: string[] }) => {
          asked = q.customerId
          return pages([{ id: 'sub_1', status: 'canceled' }, { id: 'sub_2', status: 'active' }])
        },
      },
    }

    const found = await listCustomerSubscriptions('ctm_stored', 'a@b.dev', client as never)

    expect(customerQuery).toEqual({ email: ['a@b.dev'], status: ['active', 'archived'] })
    expect(asked.slice().sort()).toEqual(['ctm_other', 'ctm_stored'])
    expect(found).toEqual([{ id: 'sub_1', status: 'canceled' }, { id: 'sub_2', status: 'active' }])
  })
})
