import { and, eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { subscriptions } from '@/lib/db/schema'

/**
 * Whether this account's membership is behind on a payment Paddle is still
 * retrying (`past_due`). Scoped by userId and read on the server, so the
 * notice is in the first paint of the pages that show it.
 */
export async function paymentFailed(userId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: subscriptions.userId })
    .from(subscriptions)
    .where(and(eq(subscriptions.userId, userId), eq(subscriptions.status, 'past_due')))
    .limit(1)
  return Boolean(row)
}
