import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest'
import { eq, inArray } from 'drizzle-orm'

const TEST_DB = process.env.DATABASE_URL_TEST

// lib/auth pulls in next-auth, whose ESM shape a bare Node/Vitest loader
// can't resolve (the same stand-in as audio-delete-route.test.ts).
vi.mock('next-auth', () => ({
  default: () => ({ handlers: {}, auth: async () => null, signIn: async () => {}, signOut: async () => {} }),
}))
const mocks = vi.hoisted(() => ({ requireUserId: vi.fn(async () => 'user-1') }))
vi.mock('@/lib/auth', () => ({ requireUserId: mocks.requireUserId }))

describe.skipIf(!TEST_DB)('POST /api/account/cleanup-seen', () => {
  let db: typeof import('@/lib/db').db
  let schema: typeof import('@/lib/db/schema')
  let notice: typeof import('@/lib/billing/cleanup-notice')
  let POST: typeof import('@/app/api/account/cleanup-seen/route').POST
  let createdUserIds: string[]

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB
    ;({ db } = await import('@/lib/db'))
    schema = await import('@/lib/db/schema')
    notice = await import('@/lib/billing/cleanup-notice')
    ;({ POST } = await import('@/app/api/account/cleanup-seen/route'))
  })

  beforeEach(() => {
    createdUserIds = []
  })

  afterEach(async () => {
    if (createdUserIds.length > 0) await db.delete(schema.users).where(inArray(schema.users.id, createdUserIds))
  })

  async function cleaned(): Promise<string> {
    const userId = crypto.randomUUID()
    await db.insert(schema.users).values({ id: userId, email: `${userId}@test.dev` })
    createdUserIds.push(userId)
    await db.insert(schema.subscriptions).values({
      userId,
      providerSubscriptionId: `sub_${userId}`,
      providerCustomerId: 'ctm_1',
      status: 'canceled',
      interval: 'month',
      lapsedAt: new Date(),
      cleanedAt: new Date(),
      cleanupSummary: { deletedBooks: ['A', 'B'], clearedAudio: ['C'] },
      lastEventAt: new Date(),
    })
    return userId
  }

  it('dismisses the signed-in user\'s banner and nobody else\'s', async () => {
    const mine = await cleaned()
    const theirs = await cleaned()
    expect(await notice.unseenCleanup(mine)).toEqual({ deletedBooks: ['A', 'B'], clearedAudio: ['C'], member: false })

    mocks.requireUserId.mockResolvedValueOnce(mine)
    const res = await POST(new Request('http://x/api/account/cleanup-seen', { method: 'POST' }), { params: Promise.resolve({}) })

    expect(res.status).toBe(204)
    expect(await notice.unseenCleanup(mine)).toBeNull()
    expect(await notice.unseenCleanup(theirs)).toEqual({ deletedBooks: ['A', 'B'], clearedAudio: ['C'], member: false })
    const [row] = await db.select().from(schema.subscriptions).where(eq(schema.subscriptions.userId, theirs))
    expect(row.cleanupSeenAt).toBeNull()
  })
})
