import { eq, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { books } from '@/lib/db/schema'
import { entitlementsFor, narrationUsedMs } from '@/lib/billing/entitlements'

export { limits } from '@/lib/billing/caps'

export type LimitReason = 'books' | 'hours'

/**
 * Refused because the account has reached a cap, not because anything is
 * broken. Routes answer 429, which the browser runner already understands
 * as "park this run" rather than "this chunk failed". `reason` says which
 * cap, so the client can say what to do about it.
 */
export class LimitExceededError extends Error {
  constructor(message: string, readonly reason: LimitReason) {
    super(message)
    this.name = 'LimitExceededError'
  }
}

/** Books the account holds right now. */
export async function bookCount(userId: string): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(books)
    .where(eq(books.userId, userId))
  return Number(row?.n ?? 0)
}

export async function assertCanCreateBook(userId: string): Promise<void> {
  const cap = (await entitlementsFor(userId)).books
  if (cap === null) return
  if ((await bookCount(userId)) >= cap) {
    throw new LimitExceededError(
      `This account holds its limit of ${cap} books. Delete one to add another.`,
      'books',
    )
  }
}

/**
 * Narration this calendar month (UTC), against the account's hours.
 *
 * Metered in the ledger (narration_usage), not by counting renditions: a
 * rendition row goes with its book, and deleting a book must not refund
 * hours. Called AFTER the cache check, so replaying finished audio costs
 * nothing - only work not yet done is work the cap is about. `now` is for
 * tests; callers leave it out.
 */
export async function assertCanNarrate(userId: string, now: Date = new Date()): Promise<void> {
  const ent = await entitlementsFor(userId, now)
  if (ent.narrationMsPerMonth === null) return
  const used = await narrationUsedMs(userId, ent.narrationWindowStart)
  if (used >= ent.narrationMsPerMonth) {
    const hours = Math.round((ent.narrationMsPerMonth / 3_600_000) * 10) / 10
    const resets = new Date(
      Date.UTC(ent.narrationWindowStart.getUTCFullYear(), ent.narrationWindowStart.getUTCMonth() + 1, 1),
    ).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' })
    throw new LimitExceededError(
      `This account has used its ${hours} hours of narration this month. It resets on ${resets} (UTC).`,
      'hours',
    )
  }
}
