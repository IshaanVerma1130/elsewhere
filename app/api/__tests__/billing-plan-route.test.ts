import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest'
import { inArray } from 'drizzle-orm'

const TEST_DB = process.env.DATABASE_URL_TEST

vi.mock('next-auth', () => ({
  default: () => ({ handlers: {}, auth: async () => null, signIn: async () => {}, signOut: async () => {} }),
}))
const mocks = vi.hoisted(() => ({
  requireUserId: vi.fn(async () => 'user-1'),
  subscriptions: { update: vi.fn(), previewUpdate: vi.fn() },
}))
vi.mock('@/lib/auth', () => ({ requireUserId: mocks.requireUserId }))
vi.mock('@paddle/paddle-node-sdk', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@paddle/paddle-node-sdk')>()),
  Paddle: class {
    subscriptions = mocks.subscriptions
  },
}))

describe.skipIf(!TEST_DB)('/api/billing/plan', () => {
  let db: typeof import('@/lib/db').db
  let schema: typeof import('@/lib/db/schema')
  let route: typeof import('@/app/api/billing/plan/route')
  let createdUserIds: string[]

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB
    Object.assign(process.env, {
      PADDLE_API_KEY: 'pdl_test_key',
      PADDLE_ENV: 'sandbox',
      PADDLE_WEBHOOK_SECRET: 'whsec',
      NEXT_PUBLIC_PADDLE_CLIENT_TOKEN: 'test_token',
      PADDLE_PRICE_MONTHLY: 'pri_month',
      PADDLE_PRICE_YEARLY: 'pri_year',
    })
    ;({ db } = await import('@/lib/db'))
    schema = await import('@/lib/db/schema')
    route = await import('@/app/api/billing/plan/route')
  })

  beforeEach(() => {
    createdUserIds = []
    mocks.subscriptions.update.mockReset()
    mocks.subscriptions.update.mockResolvedValue({})
  })

  afterEach(async () => {
    if (createdUserIds.length > 0) await db.delete(schema.users).where(inArray(schema.users.id, createdUserIds))
  })

  async function member(opts: { interval: 'month' | 'year'; status?: 'active' | 'past_due'; ending?: boolean }): Promise<string> {
    const userId = crypto.randomUUID()
    await db.insert(schema.users).values({ id: userId, email: `${userId}@test.dev` })
    createdUserIds.push(userId)
    await db.insert(schema.subscriptions).values({
      userId,
      providerSubscriptionId: `sub_${userId}`,
      providerCustomerId: 'ctm_1',
      status: opts.status ?? 'active',
      interval: opts.interval,
      scheduledChangeAction: opts.ending ? 'cancel' : null,
      scheduledChangeAt: opts.ending ? new Date('2027-11-03T00:00:00Z') : null,
      lastEventAt: new Date(),
    })
    return userId
  }
  const post = () => route.POST(new Request('http://x/api/billing/plan', { method: 'POST' }), { params: Promise.resolve({}) })

  it('bills the other interval right away on the price the server picks, and refuses a membership that is ending or past due', async () => {
    // The browser names no price: a request body that did would let a member
    // pick any price id. And Paddle cannot change an ending or past-due
    // subscription, so the route must say so rather than send the call.
    const yearly = await member({ interval: 'year' })
    mocks.requireUserId.mockResolvedValue(yearly)
    expect((await post()).status).toBe(200)
    expect(mocks.subscriptions.update).toHaveBeenCalledWith(`sub_${yearly}`, {
      items: [{ priceId: 'pri_month', quantity: 1 }],
      prorationBillingMode: 'prorated_immediately',
      onPaymentFailure: 'prevent_change',
    })

    mocks.subscriptions.update.mockClear()
    const monthly = await member({ interval: 'month' })
    mocks.requireUserId.mockResolvedValue(monthly)
    expect((await post()).status).toBe(200)
    expect(mocks.subscriptions.update.mock.calls[0][1].items).toEqual([{ priceId: 'pri_year', quantity: 1 }])

    mocks.subscriptions.update.mockClear()
    for (const refused of [await member({ interval: 'year', ending: true }), await member({ interval: 'month', status: 'past_due' })]) {
      mocks.requireUserId.mockResolvedValue(refused)
      expect((await post()).status).toBe(409)
    }
    expect(mocks.subscriptions.update).not.toHaveBeenCalled()
  })
})
