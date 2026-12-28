import { describe, it, expect, beforeAll, afterEach } from 'vitest'
import { eq, inArray } from 'drizzle-orm'

const TEST_DB = process.env.DATABASE_URL_TEST
const HOUR_MS = 3_600_000
const SUB = 'departed-test-google-sub'

describe.skipIf(!TEST_DB)('narration hours across deleting an account', () => {
  let db: typeof import('@/lib/db').db
  let schema: typeof import('@/lib/db/schema')
  let departed: typeof import('../departed')
  let ent: typeof import('../entitlements')
  let account: typeof import('@/lib/pipeline/account')
  let created: string[] = []

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB
    ;({ db } = await import('@/lib/db'))
    schema = await import('@/lib/db/schema')
    departed = await import('../departed')
    ent = await import('../entitlements')
    account = await import('@/lib/pipeline/account')
  })

  afterEach(async () => {
    if (created.length) await db.delete(schema.users).where(inArray(schema.users.id, created))
    await db.delete(schema.departedAccounts).where(eq(schema.departedAccounts.identityHash, departed.identityHash('google', SUB)))
    created = []
  })

  async function newUser(spentHours = 0) {
    const id = crypto.randomUUID()
    created.push(id)
    await db.insert(schema.users).values({ id, email: `${id}@test.dev` })
    await db.insert(schema.accounts).values({ userId: id, type: 'oidc', provider: 'google', providerAccountId: SUB })
    if (spentHours) {
      await db.insert(schema.narrationUsage).values({
        userId: id, chunkId: 'c1', providerId: 'p', voiceId: 'v', durationMs: spentHours * HOUR_MS,
      })
    }
    return id
  }

  // Regression: the ledger cascaded with the user, so deleting the account and
  // signing up again with the same Google login started the free allowance over.
  it('a re-created account on the same Google login starts the month where the deleted one stopped', async () => {
    const first = await newUser(3)
    await account.deleteAccount(first)

    const second = await newUser()
    await departed.carryOverUsage(second, 'google', SUB)

    const { narrationWindowStart } = await ent.entitlementsFor(second)
    expect(await ent.narrationUsedMs(second, narrationWindowStart)).toBe(3 * HOUR_MS)
  })

  it('does not carry last month over: the allowance turns over for everyone', async () => {
    const first = await newUser(3)
    await account.deleteAccount(first)

    const nextMonth = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() + 1, 2))
    const second = await newUser()
    await departed.carryOverUsage(second, 'google', SUB, nextMonth)

    expect(await ent.narrationUsedMs(second, new Date(0))).toBe(0)
  })
})
