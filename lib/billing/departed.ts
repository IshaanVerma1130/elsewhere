import { createHash } from 'node:crypto'
import { eq, lt, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { accounts, departedAccounts, narrationUsage } from '@/lib/db/schema'
import { entitlementsFor, narrationUsedMs } from '@/lib/billing/entitlements'

/** The ledger row a carried-over month is written as; real rows never use this chunk id. */
const CARRY_CHUNK = 'carried-over'

/** Not reversible to the Google id, stable across sign-ups. */
export function identityHash(provider: string, providerAccountId: string): string {
  return createHash('sha256').update(`${provider}:${providerAccountId}`).digest('hex')
}

/** Rows from an earlier month do nothing and are not kept: the privacy policy says they go when the month turns over. */
async function purgeStale(now: Date): Promise<void> {
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
  await db.delete(departedAccounts).where(lt(departedAccounts.windowStart, monthStart))
}

/**
 * Remember what a Free account narrated this month, before it is deleted.
 * Members are unmetered and a lapsed member's earlier hours do not count
 * against Free (see entitlementsFor), so only what the Free window holds is
 * kept. Greatest wins on a repeat: a second delete in the same month
 * already includes what the first one carried over.
 */
export async function recordDeparture(userId: string, now: Date = new Date()): Promise<void> {
  await purgeStale(now)
  const ent = await entitlementsFor(userId, now)
  if (ent.plan !== 'free') return
  const usedMs = await narrationUsedMs(userId, ent.narrationWindowStart)
  if (usedMs <= 0) return
  const rows = await db
    .select({ provider: accounts.provider, id: accounts.providerAccountId })
    .from(accounts)
    .where(eq(accounts.userId, userId))
  for (const row of rows) {
    await db
      .insert(departedAccounts)
      .values({
        identityHash: identityHash(row.provider, row.id),
        windowStart: ent.narrationWindowStart,
        usedMs,
      })
      .onConflictDoUpdate({
        target: departedAccounts.identityHash,
        set: {
          windowStart: ent.narrationWindowStart,
          usedMs: sql`greatest(${departedAccounts.usedMs}, ${usedMs})`,
          deletedAt: new Date(),
        },
      })
  }
}

/**
 * A new account on a Google identity that deleted an account earlier this
 * month starts with that month's hours already spent. Called once, when the
 * provider account is first linked. A row from an earlier month is ignored
 * (the allowance has turned over for everyone).
 */
export async function carryOverUsage(
  userId: string,
  provider: string,
  providerAccountId: string,
  now: Date = new Date(),
): Promise<void> {
  await purgeStale(now)
  const [row] = await db
    .select()
    .from(departedAccounts)
    .where(eq(departedAccounts.identityHash, identityHash(provider, providerAccountId)))
    .limit(1)
  if (!row || row.usedMs <= 0) return
  await db
    .insert(narrationUsage)
    .values({
      userId,
      chunkId: CARRY_CHUNK,
      providerId: CARRY_CHUNK,
      voiceId: CARRY_CHUNK,
      durationMs: row.usedMs,
    })
    .onConflictDoNothing()
}
