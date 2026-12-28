import { and, eq, isNotNull, isNull } from 'drizzle-orm'
import { db } from '@/lib/db'
import { subscriptions } from '@/lib/db/schema'
import { entitlementsFor } from '@/lib/billing/entitlements'
import type { CleanupNotice } from '@/lib/billing/cleanup-message'

/**
 * The cleanup this reader has not dismissed yet, or null. Null too when the
 * cleanup removed nothing: a banner saying "0 books were removed" is noise.
 * Scoped by userId, and read on the server so the banner is in the first
 * paint rather than arriving from a fetch.
 */
export async function unseenCleanup(userId: string): Promise<CleanupNotice | null> {
  const [row] = await db
    .select({ summary: subscriptions.cleanupSummary })
    .from(subscriptions)
    .where(and(eq(subscriptions.userId, userId), isNotNull(subscriptions.cleanupSummary), isNull(subscriptions.cleanupSeenAt)))
    .limit(1)
  if (!row?.summary) return null
  const { deletedBooks, clearedAudio } = row.summary
  if (deletedBooks.length + clearedAudio.length === 0) return null
  // Worded for the account as it is now: a Member again was not left on Free.
  const member = (await entitlementsFor(userId)).plan === 'member'
  return { deletedBooks, clearedAudio, member }
}

/** Dismisses the banner. Only this user's row can change, and only the first dismissal counts. */
export async function markCleanupSeen(userId: string): Promise<void> {
  await db
    .update(subscriptions)
    .set({ cleanupSeenAt: new Date() })
    .where(and(eq(subscriptions.userId, userId), isNull(subscriptions.cleanupSeenAt)))
}
