import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest'
import { eq } from 'drizzle-orm'

const TEST_DB = process.env.DATABASE_URL_TEST

describe.skipIf(!TEST_DB)('mirroring Paddle subscription events', () => {
  let db: typeof import('@/lib/db').db
  let schema: typeof import('@/lib/db/schema')
  let hook: typeof import('../paddle-webhook')
  let ent: typeof import('../entitlements')
  let userId: string
  const created: string[] = []

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB
    ;({ db } = await import('@/lib/db'))
    schema = await import('@/lib/db/schema')
    hook = await import('../paddle-webhook')
    ent = await import('../entitlements')
  })

  afterEach(async () => {
    for (const id of created.splice(0)) await db.delete(schema.users).where(eq(schema.users.id, id))
  })

  async function newUser() {
    userId = crypto.randomUUID()
    await db.insert(schema.users).values({ id: userId, email: `${userId}@test.dev` })
    created.push(userId)
  }

  const event = (id: string, type: string, at: string, status: string, extra: object = {}) => ({
    // paddle_events has no owner to cascade from, so ids must not repeat across tests.
    eventId: `${userId}:${id}`,
    eventType: type,
    occurredAt: at,
    data: { id: `sub_${userId}`, customerId: 'ctm_1', status, customData: { userId }, billingCycle: { interval: 'month' }, ...extra },
  })

  // Regression guard: Paddle delivers at least once and out of order. A
  // past_due that was sent first but arrives after the active that followed
  // it must not take a paying member's access away.
  it('drops a late event that is older than the state already held', async () => {
    await newUser()
    expect(await hook.applyPaddleEvent(event('e2', 'subscription.updated', '2026-10-27T10:05:00Z', 'active'))).toBe('applied')
    expect(await hook.applyPaddleEvent(event('e1', 'subscription.past_due', '2026-10-27T10:00:00Z', 'past_due'))).toBe('stale')
    expect((await ent.entitlementsFor(userId)).plan).toBe('member')
  })

  // Regression guard: a new checkout makes a NEW subscription and the row
  // follows it. The old subscription's cancel can arrive late, after that,
  // and must not drag a paying member's row back to the canceled one.
  it('ignores a late non-granting event for an old subscription once the row follows a paying one', async () => {
    await newUser()
    await hook.applyPaddleEvent(event('e1', 'subscription.created', '2026-10-27T10:00:00Z', 'active'))

    const outcome = await hook.applyPaddleEvent(
      event('e2', 'subscription.canceled', '2026-10-27T10:05:00Z', 'canceled', { id: 'sub_old_checkout' }),
    )

    expect(outcome).toBe('ignored')
    const [row] = await db.select().from(schema.subscriptions).where(eq(schema.subscriptions.userId, userId))
    expect(row).toMatchObject({ status: 'active', providerSubscriptionId: `sub_${userId}`, lapsedAt: null })
    expect((await ent.entitlementsFor(userId)).plan).toBe('member')
  })

  // Regression guard: the old subscription's own "updated" can still say
  // active (with a cancel scheduled) after the row moved to the new one. A
  // granting event is no reason to move a paying member's row back.
  it('ignores a granting event for an old subscription once the row follows a newer paying one', async () => {
    await newUser()
    await hook.applyPaddleEvent(event('e1', 'subscription.created', '2026-10-27T10:00:00Z', 'active'))

    const outcome = await hook.applyPaddleEvent(
      event('e2', 'subscription.updated', '2026-10-27T10:05:00Z', 'active', {
        id: 'sub_old_checkout',
        scheduledChange: { action: 'cancel', effectiveAt: '2026-11-27T00:00:00Z' },
      }),
    )

    expect(outcome).toBe('ignored')
    const [row] = await db.select().from(schema.subscriptions).where(eq(schema.subscriptions.userId, userId))
    expect(row).toMatchObject({ providerSubscriptionId: `sub_${userId}`, status: 'active', scheduledChangeAction: null })
  })

  // The other side of that rule: a buyer who cancelled and subscribes again
  // gets a NEW subscription, and it must replace the row that went canceled.
  it('lets a new subscription replace a row whose own subscription has been canceled', async () => {
    await newUser()
    await hook.applyPaddleEvent(event('e1', 'subscription.created', '2026-10-27T10:00:00Z', 'active'))
    await hook.applyPaddleEvent(event('e2', 'subscription.canceled', '2026-10-28T10:00:00Z', 'canceled'))
    expect((await ent.entitlementsFor(userId)).plan).toBe('free')

    const outcome = await hook.applyPaddleEvent(
      event('e3', 'subscription.created', '2026-10-29T10:00:00Z', 'active', { id: 'sub_second_checkout' }),
    )

    expect(outcome).toBe('applied')
    const [row] = await db.select().from(schema.subscriptions).where(eq(schema.subscriptions.userId, userId))
    expect(row).toMatchObject({ providerSubscriptionId: 'sub_second_checkout', status: 'active', lapsedAt: null })
    expect((await ent.entitlementsFor(userId)).plan).toBe('member')
  })

  // A buyer who has cancelled the first subscription at period end (it still
  // grants access) and buys a second one is moving to the second.
  it('lets a new subscription replace a row whose own is scheduled to end', async () => {
    await newUser()
    await hook.applyPaddleEvent(
      event('e1', 'subscription.updated', '2026-10-27T10:00:00Z', 'active', {
        scheduledChange: { action: 'cancel', effectiveAt: '2026-11-27T00:00:00Z' },
      }),
    )

    const outcome = await hook.applyPaddleEvent(
      event('e2', 'subscription.created', '2026-10-28T10:00:00Z', 'active', { id: 'sub_second_checkout' }),
    )

    expect(outcome).toBe('applied')
    const [row] = await db.select().from(schema.subscriptions).where(eq(schema.subscriptions.userId, userId))
    expect(row).toMatchObject({ providerSubscriptionId: 'sub_second_checkout', scheduledChangeAction: null })
  })

  // ...but a newcomer that is itself scheduled to end is no reason to leave a
  // row that already has a way forward.
  it('does not replace a row that is scheduled to end with a subscription that is scheduled to end too', async () => {
    await newUser()
    const ending = { scheduledChange: { action: 'cancel', effectiveAt: '2026-11-27T00:00:00Z' } }
    await hook.applyPaddleEvent(event('e1', 'subscription.updated', '2026-10-27T10:00:00Z', 'active', ending))

    const outcome = await hook.applyPaddleEvent(
      event('e2', 'subscription.created', '2026-10-28T10:00:00Z', 'active', { id: 'sub_second_checkout', ...ending }),
    )

    expect(outcome).toBe('ignored')
    const [row] = await db.select().from(schema.subscriptions).where(eq(schema.subscriptions.userId, userId))
    expect(row.providerSubscriptionId).toBe(`sub_${userId}`)
  })

  // Regression guard: once the row follows a newer subscription, a refund of
  // the OLD one named no row and was dropped, so it kept billing. It is still
  // cancelled at Paddle, and the row (which is not its) is left alone.
  it('cancels a refunded subscription the row no longer names, and leaves the row alone', async () => {
    await newUser()
    await hook.applyPaddleEvent(event('e1', 'subscription.created', '2026-10-27T10:00:00Z', 'active'))
    const cancel = vi.fn(async (_id: string, _when: string) => {})

    const outcome = await hook.applyPaddleEvent(
      {
        eventId: `${userId}:refund-old`,
        eventType: 'adjustment.updated',
        occurredAt: '2026-10-27T11:00:00Z',
        data: { id: 'adj_old', action: 'refund', type: 'full', status: 'approved', subscriptionId: 'sub_old_checkout', items: [] },
      },
      { cancel },
    )

    expect(outcome).toBe('applied')
    expect(cancel).toHaveBeenCalledWith('sub_old_checkout', 'immediately')
    const [row] = await db.select().from(schema.subscriptions).where(eq(schema.subscriptions.userId, userId))
    expect(row).toMatchObject({ status: 'active', providerSubscriptionId: `sub_${userId}`, lapsedAt: null })
  })

  it('applies a repeated delivery once', async () => {
    await newUser()
    const e = event('e1', 'subscription.created', '2026-10-27T10:00:00Z', 'active')
    expect(await hook.applyPaddleEvent(e)).toBe('applied')
    expect(await hook.applyPaddleEvent(e)).toBe('duplicate')
  })

  // A scheduled cancel means "ends at period end", not "ended". Access stays
  // until Paddle flips the status itself, and returns to Free then.
  it('keeps access through a scheduled cancel and drops it on canceled', async () => {
    await newUser()
    await hook.applyPaddleEvent(
      event('e1', 'subscription.updated', '2026-10-27T10:00:00Z', 'active', {
        scheduledChange: { action: 'cancel', effectiveAt: '2026-11-27T00:00:00Z' },
      }),
    )
    expect((await ent.entitlementsFor(userId)).plan).toBe('member')
    await hook.applyPaddleEvent(event('e2', 'subscription.canceled', '2026-11-27T00:00:00Z', 'canceled'))
    expect((await ent.entitlementsFor(userId)).plan).toBe('free')
  })

  // Paddle sends adjustment.created as pending_approval and adjustment.updated
  // once the refund is approved. Only the approval may end the membership:
  // acting on the request would cancel someone whose refund is then declined.
  // And only a full refund: a partial one is goodwill, not a return. But
  // Paddle defaults the adjustment's own type to partial, so a refund built
  // from items in the dashboard is full when its items are.
  // An approval is also never "stale": it arrives after later subscription
  // events routinely, and dropping it would leave a refunded buyer billed.
  it('cancels on an approved full refund, not a pending or partial one, and never drops it as stale', async () => {
    await newUser()
    await hook.applyPaddleEvent(event('e1', 'subscription.created', '2026-10-27T10:00:00Z', 'active'))
    const cancel = vi.fn(async (_id: string, _when: string) => {})
    const refund = (id: string, at: string, status: string, type = 'full', items: { type: string }[] = []) => ({
      eventId: `${userId}:${id}`,
      eventType: 'adjustment.updated',
      occurredAt: at,
      data: { id: 'adj_1', action: 'refund', type, status, subscriptionId: `sub_${userId}`, items },
    })
    const row = async () => (await db.select().from(schema.subscriptions).where(eq(schema.subscriptions.userId, userId)))[0]

    expect(await hook.applyPaddleEvent(refund('e2', '2026-10-27T11:00:00Z', 'pending_approval'), { cancel })).toBe('ignored')
    // A partial refund is goodwill: the member keeps the membership.
    expect(await hook.applyPaddleEvent(refund('e2b', '2026-10-27T11:30:00Z', 'approved', 'partial', [{ type: 'partial' }]), { cancel })).toBe('ignored')
    expect(cancel).not.toHaveBeenCalled()
    expect((await row()).status).toBe('active')

    // A later subscription event arrives first; the earlier approval still acts.
    await hook.applyPaddleEvent(event('e4', 'subscription.updated', '2026-10-27T13:00:00Z', 'active'))
    expect(
      await hook.applyPaddleEvent(refund('e3', '2026-10-27T12:00:00Z', 'approved', 'partial', [{ type: 'full' }, { type: 'tax' }]), { cancel }),
    ).toBe('applied')
    expect(cancel.mock.calls).toEqual([[`sub_${userId}`, 'immediately']])
    const after = await row()
    expect(after.status).toBe('canceled')
    expect(after.lapsedAt?.toISOString()).toBe('2026-10-27T12:00:00.000Z')
    // It never moves lastEventAt backwards.
    expect(after.lastEventAt.toISOString()).toBe('2026-10-27T13:00:00.000Z')
    expect((await ent.entitlementsFor(userId)).plan).toBe('free')

    // Paddle's own subscription.canceled follows; the lapse stays at the refund.
    await hook.applyPaddleEvent(event('e5', 'subscription.canceled', '2026-10-27T14:00:00Z', 'canceled'))
    expect((await row()).lapsedAt?.toISOString()).toBe('2026-10-27T12:00:00.000Z')

    // A second approval on a lapsed row neither re-cancels nor moves the lapse.
    expect(await hook.applyPaddleEvent(refund('e6', '2026-10-27T15:00:00Z', 'approved'), { cancel })).toBe('applied')
    expect(cancel).toHaveBeenCalledTimes(1)
    expect((await row()).lapsedAt?.toISOString()).toBe('2026-10-27T12:00:00.000Z')
  })
})
