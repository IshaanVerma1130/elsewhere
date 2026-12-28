import { and, eq, gte, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { narrationUsage, subscriptions, users } from '@/lib/db/schema'
import { isAdminEmail } from '@/lib/admin'
import { limits } from '@/lib/billing/caps'
import { grantsAccess } from '@/lib/billing/paddle-webhook'

// drizzle-orm/postgres-js infers the transaction callback's argument type
// from db.transaction itself - see the identical comment in
// lib/storage/quota.ts, which this type is copied from.
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

export type Plan = 'free' | 'member'

/** What one account is allowed. `null` means unlimited. */
export type Entitlements = {
  plan: Plan
  books: number | null
  narrationMsPerMonth: number | null
  cloudAudioBytes: number
  /** Narration before this instant does not count toward this month. */
  narrationWindowStart: Date
}

/** The 1st of the month, 00:00 UTC. Everyone's month turns over together. */
function monthStartUtc(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
}

/**
 * The operator (ADMIN_EMAILS) gets Member entitlements: the caps protect a
 * shared server from strangers, not the person who runs it.
 * Fails closed like isAdminEmail: no row, no list, an error - free.
 */
async function isAdmin(userId: string, exec: Tx | typeof db): Promise<boolean> {
  try {
    const [row] = await exec.select({ email: users.email }).from(users).where(eq(users.id, userId)).limit(1)
    return isAdminEmail(row?.email, { ADMIN_EMAILS: process.env.ADMIN_EMAILS })
  } catch {
    return false
  }
}

/**
 * `exec` is the caller's transaction when it has one. A caller inside
 * db.transaction (cloudUsage, from reserve) must pass it: the pool is one
 * connection on a pooled deployment and five otherwise, so a query on the
 * global `db` from inside a transaction waits for a connection that the
 * transaction itself is holding.
 */
export async function entitlementsFor(
  userId: string,
  now: Date = new Date(),
  exec: Tx | typeof db = db,
): Promise<Entitlements> {
  const caps = limits()
  const narrationWindowStart = monthStartUtc(now)
  const [sub] = await exec
    .select({ status: subscriptions.status, lapsedAt: subscriptions.lapsedAt })
    .from(subscriptions)
    .where(eq(subscriptions.userId, userId))
    .limit(1)
  if (grantsAccess(sub?.status) || (await isAdmin(userId, exec))) {
    return {
      plan: 'member',
      books: null,
      narrationMsPerMonth: null,
      cloudAudioBytes: caps.memberCloudAudioBytes,
      narrationWindowStart,
    }
  }
  // A member who lapsed mid-month starts the free allowance fresh from the
  // day it lapsed, so hours spent as a Member do not count against Free.
  const lapsedAt = sub?.lapsedAt
  return {
    plan: 'free',
    books: caps.books,
    narrationMsPerMonth: caps.narrationMsPerMonth,
    cloudAudioBytes: caps.cloudAudioBytes,
    narrationWindowStart: lapsedAt && lapsedAt > narrationWindowStart ? lapsedAt : narrationWindowStart,
  }
}

/** Narration the account has done since `since`, from the ledger - which deleting a book does not touch. */
export async function narrationUsedMs(userId: string, since: Date): Promise<number> {
  const [row] = await db
    .select({ total: sql<number>`coalesce(sum(${narrationUsage.durationMs}), 0)::bigint` })
    .from(narrationUsage)
    .where(and(eq(narrationUsage.userId, userId), gte(narrationUsage.createdAt, since)))
  return Number(row?.total ?? 0)
}

/**
 * Notes that a passage was narrated, in the transaction that stores it.
 *
 * Replaces the duration on a repeat of the same (chunk, provider, voice)
 * rather than adding: narrating one passage twice is one passage's work,
 * and a client re-reporting its duration must not double-bill itself.
 * createdAt is kept, so a re-report next month does not re-spend it.
 */
export async function recordNarration(
  tx: Tx,
  userId: string,
  chunkId: string,
  providerId: string,
  voiceId: string,
  durationMs: number,
): Promise<void> {
  await tx
    .insert(narrationUsage)
    .values({ userId, chunkId, providerId, voiceId, durationMs })
    .onConflictDoUpdate({
      target: [narrationUsage.userId, narrationUsage.chunkId, narrationUsage.providerId, narrationUsage.voiceId],
      set: { durationMs },
    })
}
