import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest'
import { inArray } from 'drizzle-orm'

const TEST_DB = process.env.DATABASE_URL_TEST

// lib/auth pulls in next-auth, whose ESM shape a bare Node/Vitest loader
// can't resolve (the same stand-in as cleanup-seen-route.test.ts).
vi.mock('next-auth', () => ({
  default: () => ({ handlers: {}, auth: async () => null, signIn: async () => {}, signOut: async () => {} }),
}))
const mocks = vi.hoisted(() => ({
  requireUserId: vi.fn(async () => 'user-1'),
  transactions: { get: vi.fn(), getInvoicePDF: vi.fn() },
}))
vi.mock('@/lib/auth', () => ({ requireUserId: mocks.requireUserId }))
// paddleClient() builds a real client from the env; give it a fake one.
vi.mock('@paddle/paddle-node-sdk', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@paddle/paddle-node-sdk')>()),
  Paddle: class {
    transactions = mocks.transactions
  },
}))

const MINE = `txn_${'a'.repeat(26)}`
const THEIRS = `txn_${'b'.repeat(26)}`

describe.skipIf(!TEST_DB)('GET /api/billing/invoices/[transactionId]', () => {
  let db: typeof import('@/lib/db').db
  let schema: typeof import('@/lib/db/schema')
  let GET: typeof import('@/app/api/billing/invoices/[transactionId]/route').GET
  let createdUserIds: string[]

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB
    process.env.PADDLE_API_KEY = 'pdl_test_key'
    process.env.PADDLE_ENV = 'sandbox'
    ;({ db } = await import('@/lib/db'))
    schema = await import('@/lib/db/schema')
    ;({ GET } = await import('@/app/api/billing/invoices/[transactionId]/route'))
  })

  beforeEach(() => {
    createdUserIds = []
    mocks.transactions.get.mockReset()
    mocks.transactions.getInvoicePDF.mockReset()
  })

  afterEach(async () => {
    if (createdUserIds.length > 0) await db.delete(schema.users).where(inArray(schema.users.id, createdUserIds))
  })

  it("answers 404, not 403, for a payment that is not the signed-in account's own", async () => {
    // A 403 would confirm that someone else's transaction id exists, and the
    // invoice is a tax document with a name and an address on it.
    const userId = crypto.randomUUID()
    await db.insert(schema.users).values({ id: userId, email: `${userId}@test.dev` })
    createdUserIds.push(userId)
    await db.insert(schema.subscriptions).values({
      userId,
      providerSubscriptionId: `sub_${userId}`,
      providerCustomerId: 'ctm_mine',
      status: 'active',
      interval: 'year',
      lastEventAt: new Date(),
    })
    mocks.requireUserId.mockResolvedValue(userId)
    mocks.transactions.get.mockImplementation(async (id: string) => ({ customerId: id === MINE ? 'ctm_mine' : 'ctm_theirs' }))
    mocks.transactions.getInvoicePDF.mockResolvedValue({ url: 'https://pdf.paddle.test/invoice.pdf' })
    const call = (id: string) =>
      GET(new Request(`http://x/api/billing/invoices/${id}`), { params: Promise.resolve({ transactionId: id }) })

    const theirs = await call(THEIRS)
    expect(theirs.status).toBe(404)
    expect(mocks.transactions.getInvoicePDF).not.toHaveBeenCalled()

    const mine = await call(MINE)
    expect(mine.status).toBe(302)
    expect(mine.headers.get('location')).toBe('https://pdf.paddle.test/invoice.pdf')
    expect(mine.headers.get('cache-control')).toBe('no-store')
  })
})
