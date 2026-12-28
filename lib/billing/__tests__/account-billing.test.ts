import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { inArray } from 'drizzle-orm'
import type { CardOf, NextChargeOf, PaymentRow, PaymentsOf } from '../paddle-api'

const TEST_DB = process.env.DATABASE_URL_TEST

const card = { brand: 'visa', last4: '4242', expiryMonth: 8, expiryYear: 2028 }
const payment: PaymentRow = {
  id: 'txn_1',
  billedAt: '2026-11-03T00:00:00Z',
  status: 'completed',
  description: 'Member',
  total: '9600',
  currencyCode: 'USD',
}

describe.skipIf(!TEST_DB)('getBillingOverview', () => {
  let db: typeof import('@/lib/db').db
  let schema: typeof import('@/lib/db/schema')
  let getBillingOverview: typeof import('../account-billing').getBillingOverview
  let createdUserIds: string[]

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB
    ;({ db } = await import('@/lib/db'))
    schema = await import('@/lib/db/schema')
    ;({ getBillingOverview } = await import('../account-billing'))
  })

  beforeEach(() => {
    createdUserIds = []
  })

  afterEach(async () => {
    if (createdUserIds.length > 0) await db.delete(schema.users).where(inArray(schema.users.id, createdUserIds))
  })

  async function user(subscription?: Partial<typeof schema.subscriptions.$inferInsert>): Promise<string> {
    const userId = crypto.randomUUID()
    await db.insert(schema.users).values({ id: userId, email: `${userId}@test.dev` })
    createdUserIds.push(userId)
    if (subscription) {
      await db.insert(schema.subscriptions).values({
        userId,
        providerSubscriptionId: `sub_${userId}`,
        providerCustomerId: 'ctm_1',
        status: 'active',
        interval: 'year',
        currentPeriodEnd: new Date('2027-11-03T00:00:00Z'),
        lastEventAt: new Date(),
        ...subscription,
      })
    }
    return userId
  }

  const never = () => new Promise<never>(() => {})
  const charge: NextChargeOf = async () => ({ total: '9600', currencyCode: 'USD' })

  it("reads the card and payments by the row's customer id", async () => {
    // The customer id must come from this user's own row: a request-supplied
    // id would let anyone read another buyer's card and invoices.
    const asked: string[] = []
    const cardOf: CardOf = async (id) => (asked.push(id), card)
    const paymentsOf: PaymentsOf = async (id) => (asked.push(id), [payment])
    const userId = await user({ providerCustomerId: 'ctm_mine' })

    const overview = await getBillingOverview(userId, { nextChargeOf: charge, cardOf, paymentsOf })

    expect(asked).toEqual(['ctm_mine', 'ctm_mine'])
    expect(overview).toMatchObject({
      plan: 'member',
      status: 'active',
      interval: 'year',
      renewsOn: '2027-11-03T00:00:00.000Z',
      endsOn: null,
      nextCharge: { total: '9600', currencyCode: 'USD' },
      card,
      payments: [payment],
      paddleOk: true,
    })
  })

  it('still answers from our row when Paddle fails or hangs', async () => {
    // The page must open with Paddle down: plan, status and dates are ours.
    const userId = await user({})
    const overview = await getBillingOverview(userId, {
      nextChargeOf: never,
      cardOf: async () => {
        throw new Error('paddle down')
      },
      paymentsOf: never,
      boundMs: 20,
    })

    expect(overview).toMatchObject({ plan: 'member', status: 'active', nextCharge: null, card: null, payments: [], paddleOk: false })
  })

  it('names the end date and prices no renewal while a cancel is scheduled', async () => {
    const asked: string[] = []
    const userId = await user({ scheduledChangeAction: 'cancel', scheduledChangeAt: new Date('2027-11-03T00:00:00Z') })

    const overview = await getBillingOverview(userId, {
      nextChargeOf: async (id) => (asked.push(id), null),
      cardOf: async () => card,
      paymentsOf: async () => [],
    })

    expect(asked).toEqual([])
    expect(overview).toMatchObject({ endsOn: '2027-11-03T00:00:00.000Z', nextCharge: null })
  })

  it('asks Paddle nothing for an account with no subscription row', async () => {
    const boom = async () => {
      throw new Error('no Paddle call expected')
    }
    const userId = await user()

    const overview = await getBillingOverview(userId, { nextChargeOf: boom, cardOf: boom, paymentsOf: boom })

    expect(overview).toMatchObject({ plan: 'free', status: null, card: null, payments: [], paddleOk: true })
  })
})
