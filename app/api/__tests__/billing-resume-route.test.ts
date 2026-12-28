import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest'
import { inArray } from 'drizzle-orm'

const TEST_DB = process.env.DATABASE_URL_TEST

vi.mock('next-auth', () => ({
  default: () => ({ handlers: {}, auth: async () => null, signIn: async () => {}, signOut: async () => {} }),
}))
const mocks = vi.hoisted(() => ({
  requireUserId: vi.fn(async () => 'user-1'),
  subscriptions: { update: vi.fn() },
}))
vi.mock('@/lib/auth', () => ({ requireUserId: mocks.requireUserId }))
vi.mock('@paddle/paddle-node-sdk', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@paddle/paddle-node-sdk')>()),
  Paddle: class {
    subscriptions = mocks.subscriptions
  },
}))

describe.skipIf(!TEST_DB)('POST /api/billing/resume', () => {
  let db: typeof import('@/lib/db').db
  let schema: typeof import('@/lib/db/schema')
  let POST: typeof import('@/app/api/billing/resume/route').POST
  let createdUserIds: string[]

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB
    process.env.PADDLE_API_KEY = 'pdl_test_key'
    process.env.PADDLE_ENV = 'sandbox'
    ;({ db } = await import('@/lib/db'))
    schema = await import('@/lib/db/schema')
    ;({ POST } = await import('@/app/api/billing/resume/route'))
  })

  beforeEach(() => {
    createdUserIds = []
    mocks.subscriptions.update.mockReset()
    mocks.subscriptions.update.mockResolvedValue({})
  })

  afterEach(async () => {
    if (createdUserIds.length > 0) await db.delete(schema.users).where(inArray(schema.users.id, createdUserIds))
  })

  async function member(scheduledChangeAction: 'cancel' | null): Promise<string> {
    const userId = crypto.randomUUID()
    await db.insert(schema.users).values({ id: userId, email: `${userId}@test.dev` })
    createdUserIds.push(userId)
    await db.insert(schema.subscriptions).values({
      userId,
      providerSubscriptionId: `sub_${userId}`,
      providerCustomerId: 'ctm_1',
      status: 'active',
      interval: 'year',
      scheduledChangeAction,
      scheduledChangeAt: scheduledChangeAction ? new Date('2027-11-03T00:00:00Z') : null,
      lastEventAt: new Date(),
    })
    return userId
  }
  const call = () => POST(new Request('http://x/api/billing/resume', { method: 'POST' }), { params: Promise.resolve({}) })

  it('clears a scheduled cancel at Paddle, and refuses when none is scheduled', async () => {
    // Without the refusal, a stale page could send a scheduledChange of null
    // for a subscription that was never ending, or for someone else's state.
    const ending = await member('cancel')
    mocks.requireUserId.mockResolvedValue(ending)
    expect((await call()).status).toBe(200)
    expect(mocks.subscriptions.update).toHaveBeenCalledWith(`sub_${ending}`, { scheduledChange: null })

    mocks.subscriptions.update.mockClear()
    mocks.requireUserId.mockResolvedValue(await member(null))
    expect((await call()).status).toBe(409)
    expect(mocks.subscriptions.update).not.toHaveBeenCalled()
  })
})
