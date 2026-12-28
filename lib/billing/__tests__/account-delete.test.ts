import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest'
import { eq } from 'drizzle-orm'

const TEST_DB = process.env.DATABASE_URL_TEST

describe.skipIf(!TEST_DB)('deleting an account that has a live subscription', () => {
  let db: typeof import('@/lib/db').db
  let schema: typeof import('@/lib/db/schema')
  let account: typeof import('@/lib/pipeline/account')
  const created: string[] = []

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB
    ;({ db } = await import('@/lib/db'))
    schema = await import('@/lib/db/schema')
    account = await import('@/lib/pipeline/account')
  })

  afterEach(async () => {
    for (const id of created.splice(0)) await db.delete(schema.users).where(eq(schema.users.id, id))
  })

  // Deleting first and cancelling second would leave Paddle billing a
  // person who no longer has an account to cancel from. So when Paddle
  // cannot be reached, nothing is deleted and the owner is told to retry.
  async function memberWithBook() {
    const userId = crypto.randomUUID()
    created.push(userId)
    await db.insert(schema.users).values({ id: userId, email: `${userId}@test.dev` })
    await db.insert(schema.books).values({ userId, title: 'Kept', sourceFilename: 'k.epub' })
    await db.insert(schema.subscriptions).values({
      userId,
      providerSubscriptionId: `sub_${userId}`,
      providerCustomerId: 'ctm_1',
      status: 'active',
      interval: 'month',
      lastEventAt: new Date(),
    })
    return userId
  }

  it('deletes nothing when the subscription cannot be cancelled', async () => {
    const userId = await memberWithBook()
    const cancel = vi.fn().mockRejectedValue(new Error('paddle is down'))
    // Paddle cannot be asked either: with no proof it is cancelled, refuse.
    const stateOf = vi.fn().mockRejectedValue(new Error('paddle is down'))

    await expect(account.deleteAccount(userId, { cancel, stateOf })).rejects.toBeInstanceOf(account.SubscriptionCancelError)

    expect(cancel).toHaveBeenCalledWith(`sub_${userId}`, 'immediately')
    expect(await db.select().from(schema.books).where(eq(schema.books.userId, userId))).toHaveLength(1)
    expect(await db.select().from(schema.users).where(eq(schema.users.id, userId))).toHaveLength(1)
  })

  // Regression: a delete that failed after the cancel succeeded left our
  // row 'active' until the webhook landed, and every retry then failed on
  // Paddle refusing to cancel twice. Paddle saying the subscription has
  // stopped billing - canceled, or active with a cancel scheduled - is success.
  it.each([
    { status: 'canceled', scheduledCancel: false },
    { status: 'active', scheduledCancel: true },
  ])('carries on deleting when the cancel fails but Paddle says it will not bill again ($status)', async (state) => {
    const userId = await memberWithBook()
    const cancel = vi.fn().mockRejectedValue(new Error('subscription is already canceled'))
    const stateOf = vi.fn().mockResolvedValue(state)

    await account.deleteAccount(userId, { cancel, stateOf })

    expect(await db.select().from(schema.users).where(eq(schema.users.id, userId))).toHaveLength(0)
  })
})
