import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { eq } from 'drizzle-orm'

const TEST_DB = process.env.DATABASE_URL_TEST

describe.skipIf(!TEST_DB)('the account usage the profile menu reads', () => {
  let db: typeof import('@/lib/db').db
  let schema: typeof import('@/lib/db/schema')
  let usage: typeof import('../usage')
  let userId: string

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB
    ;({ db } = await import('@/lib/db'))
    schema = await import('@/lib/db/schema')
    usage = await import('../usage')
  })

  beforeEach(async () => {
    userId = crypto.randomUUID()
    await db.insert(schema.users).values({ id: userId, email: `${userId}@test.dev` })
  })

  afterEach(async () => {
    delete process.env.ADMIN_EMAILS
    await db.delete(schema.users).where(eq(schema.users.id, userId))
  })

  it('does not offer billing to a Member who has no subscription (the operator)', async () => {
    // ADMIN_EMAILS makes the operator a Member with no subscription row, so
    // /api/billing/portal answers 404 for them. The menu's Billing row
    // followed the plan and so always ended in "Couldn't open billing";
    // it has to follow whether there is a portal to open.
    process.env.ADMIN_EMAILS = `${userId}@test.dev`
    const operator = await usage.accountUsage(userId)
    expect(operator.plan).toBe('member')
    expect(operator.canManageBilling).toBe(false)

    await db.insert(schema.subscriptions).values({
      userId,
      providerSubscriptionId: `sub_${userId}`,
      providerCustomerId: `ctm_${userId}`,
      status: 'active',
      interval: 'month',
      lastEventAt: new Date(),
    })
    expect((await usage.accountUsage(userId)).canManageBilling).toBe(true)
  })
})
