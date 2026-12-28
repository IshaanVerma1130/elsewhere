import { eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { subscriptions } from '@/lib/db/schema'
import { entitlementsFor, narrationUsedMs, type Plan } from '@/lib/billing/entitlements'
import { bookCount } from '@/lib/limits'
import { cloudUsage } from '@/lib/storage/quota'
import { billingConfigured } from '@/lib/billing/config'

/** What the profile menu shows: the plan, and how much of each allowance is spent. `null` limits are unlimited. */
export type AccountUsage = {
  plan: Plan
  narration: { usedMs: number; limitMs: number | null; resetsAt: string }
  /** usedBytes includes in-flight reservations (stored + reserved). */
  cloud: { usedBytes: number; quotaBytes: number }
  books: { count: number; limit: number | null }
  /**
   * Whether Paddle has a portal to open for this account: a subscription row
   * exists. Not the same as being a Member - the operator (ADMIN_EMAILS) is
   * a Member with no subscription, and a lapsed subscriber has a row but is
   * Free - so the menu's Billing row follows this, not the plan.
   */
  canManageBilling: boolean
  /**
   * Whether Member can be bought at all (billingConfigured(), decided on the
   * server). The limit sheet offers membership only when it can.
   */
  billingConfigured: boolean
}

export async function accountUsage(userId: string): Promise<AccountUsage> {
  const ent = await entitlementsFor(userId)
  const [usedMs, cloud, count, subscription] = await Promise.all([
    narrationUsedMs(userId, ent.narrationWindowStart),
    cloudUsage(userId),
    bookCount(userId),
    db.select({ id: subscriptions.userId }).from(subscriptions).where(eq(subscriptions.userId, userId)).limit(1),
  ])
  // The window starts on the 1st (UTC), so the next one starts a month on.
  // Stays the 1st of next month even when Task 8 moves narrationWindowStart
  // to a lapse date: the month still turns over for everyone together.
  const resetsAt = new Date(
    Date.UTC(ent.narrationWindowStart.getUTCFullYear(), ent.narrationWindowStart.getUTCMonth() + 1, 1),
  )
  return {
    plan: ent.plan,
    narration: { usedMs, limitMs: ent.narrationMsPerMonth, resetsAt: resetsAt.toISOString() },
    // Reserved bytes are spoken for, so they count as used - the same sum
    // that decides whether the next reservation fits.
    cloud: { usedBytes: cloud.storedBytes + cloud.reservedBytes, quotaBytes: ent.cloudAudioBytes },
    books: { count, limit: ent.books },
    canManageBilling: subscription.length > 0,
    billingConfigured: billingConfigured(),
  }
}
