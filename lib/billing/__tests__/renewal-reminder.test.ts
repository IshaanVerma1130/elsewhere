import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { eq, inArray } from 'drizzle-orm'

const TEST_DB = process.env.DATABASE_URL_TEST
const DAY = 86_400_000
const NOW = new Date('2026-11-20T04:30:00Z')
const inDays = (n: number) => new Date(NOW.getTime() + n * DAY)

describe.skipIf(!TEST_DB)('the yearly renewal reminder', () => {
  let db: typeof import('@/lib/db').db
  let schema: typeof import('@/lib/db/schema')
  let remind: typeof import('../renewal-reminder')
  let createdUserIds: string[]
  let mails: { to: string; subject: string; text: string }[]
  const send = async (to: string, subject: string, text: string) => {
    mails.push({ to, subject, text })
  }
  let askedAbout: string[] = []
  const charge = async (id: string) => {
    askedAbout.push(id)
    return { total: '9600', currencyCode: 'USD' }
  }
  /** Only the accounts this test made, so rows in the shared database cannot matter. */
  const only = () => ({ onlyUserIds: createdUserIds })

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB
    ;({ db } = await import('@/lib/db'))
    schema = await import('@/lib/db/schema')
    remind = await import('../renewal-reminder')
  })

  beforeEach(() => {
    createdUserIds = []
    mails = []
    askedAbout = []
    delete process.env.ADMIN_EMAILS
  })

  afterEach(async () => {
    if (createdUserIds.length > 0) await db.delete(schema.users).where(inArray(schema.users.id, createdUserIds))
  })

  async function member(over: Partial<typeof schema.subscriptions.$inferInsert> = {}) {
    const userId = crypto.randomUUID()
    await db.insert(schema.users).values({ id: userId, email: `${userId}@test.dev` })
    createdUserIds.push(userId)
    await db.insert(schema.subscriptions).values({
      userId,
      providerSubscriptionId: `sub_${userId}`,
      providerCustomerId: 'ctm_1',
      status: 'active',
      interval: 'year',
      currentPeriodEnd: inDays(20),
      lastEventAt: NOW,
      ...over,
    })
    return userId
  }

  it('sends one reminder per billing period, and another for the next one', async () => {
    const userId = await member()
    await member({ currentPeriodEnd: inDays(45) }) // outside the 30 days: not yet

    expect(await remind.sendRenewalReminders(NOW, send, charge, only())).toBe(1)
    expect(await remind.sendRenewalReminders(NOW, send, charge, only())).toBe(0)
    expect(await remind.sendRenewalReminders(inDays(5), send, charge, only())).toBe(0)
    expect(mails).toHaveLength(1)
    expect(mails[0].text).toContain('choose Account')
    // Paddle was asked about this member's own subscription.
    expect(askedAbout).toEqual([`sub_${userId}`])

    // The year turns over: the period end moves, and the next renewal gets its own.
    await db.update(schema.subscriptions).set({ currentPeriodEnd: inDays(20 + 365) }).where(eq(schema.subscriptions.userId, userId))
    expect(await remind.sendRenewalReminders(inDays(365), send, charge, only())).toBe(1)
    expect(mails).toHaveLength(2)
  })

  it('sends nothing to a monthly member', async () => {
    await member({ interval: 'month' })
    expect(await remind.sendRenewalReminders(NOW, send, charge, only())).toBe(0)
    expect(mails).toHaveLength(0)
  })

  it('sends nothing to a member who has scheduled a cancel or a pause, or has already cancelled', async () => {
    await member({ scheduledChangeAction: 'cancel', scheduledChangeAt: inDays(20) })
    await member({ scheduledChangeAction: 'pause', scheduledChangeAt: inDays(20) })
    await member({ status: 'canceled' })
    expect(await remind.sendRenewalReminders(NOW, send, charge, only())).toBe(0)
    expect(mails).toHaveLength(0)
  })

  // Regression guard: the reminder used to print "$96" whatever the member
  // was actually going to be charged. The figure is Paddle's, and when
  // Paddle cannot give one the mail says so in words, never a stale number.
  it('states the amount Paddle will charge, and no number when Paddle cannot say', async () => {
    await member()
    await remind.sendRenewalReminders(NOW, send, async () => ({ total: '7200', currencyCode: 'USD' }), only())
    expect(mails[0].text).toContain('$72.00')
    expect(mails[0].text).not.toContain('$96')

    await member()
    await remind.sendRenewalReminders(
      NOW,
      send,
      async () => {
        throw new Error('Paddle did not answer')
      },
      only(),
    )
    expect(mails[1].text).toContain('renews on')
    expect(mails[1].text).not.toMatch(/[$€£]\s?\d/)
  })

  it('states no amount for a renewal Paddle prices at zero', async () => {
    await member()
    await remind.sendRenewalReminders(NOW, send, async () => ({ total: '0', currencyCode: 'USD' }), only())
    expect(mails).toHaveLength(1)
    expect(mails[0].text).toContain('renews on')
    expect(mails[0].text).not.toMatch(/[$€£]\s?\d|will be charged/)
  })

  // Regression guard: the stamp used to be written before the send, so a
  // crash between them lost a reminder the law requires. Now it is invisible
  // until the mail has gone, and a failed send leaves it unset.
  it('stamps the period only after the reminder was sent, so a failed send is retried', async () => {
    const userId = await member()
    const seenWhileSending: (Date | null)[] = []
    const flaky = (fail: boolean) => async (to: string, subject: string, text: string) => {
      const [row] = await db.select().from(schema.subscriptions).where(eq(schema.subscriptions.userId, userId))
      seenWhileSending.push(row.renewalRemindedFor)
      if (fail) throw new Error('Resend is down')
      mails.push({ to, subject, text })
    }

    expect(await remind.sendRenewalReminders(NOW, flaky(true), charge, only())).toBe(0)
    const [after] = await db.select().from(schema.subscriptions).where(eq(schema.subscriptions.userId, userId))
    expect(after.renewalRemindedFor).toBeNull()

    expect(await remind.sendRenewalReminders(inDays(1), flaky(false), charge, only())).toBe(1)
    expect(mails).toHaveLength(1)
    expect(seenWhileSending.every((stamp) => stamp === null)).toBe(true)
  })
})
