import { eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { subscriptions, type SubscriptionStatus } from '@/lib/db/schema'
import { entitlementsFor, type Plan } from '@/lib/billing/entitlements'
import {
  PADDLE_CALL_MS,
  getNextCharge,
  getPayments,
  getSavedCard,
  within,
  type CardOf,
  type NextCharge,
  type NextChargeOf,
  type PaymentRow,
  type PaymentsOf,
  type SavedCard,
} from '@/lib/billing/paddle-api'
import { getLogger } from '@/lib/log'

/** How many payments the account page lists. */
const PAYMENTS_SHOWN = 12

/** Everything the account page says about an account's membership. */
export type BillingOverview = {
  plan: Plan
  /** Null: no subscription row (Free, or the operator's own Member limits). */
  status: SubscriptionStatus | null
  interval: 'month' | 'year' | null
  /** ISO. The end of the paid period, from our row. */
  renewsOn: string | null
  /** ISO. Set only while a cancel is scheduled. */
  endsOn: string | null
  /** ISO. When access last ended (a lapse or a cancel took effect), from our row; null while the subscription is live. */
  endedOn: string | null
  nextCharge: NextCharge | null
  card: SavedCard | null
  payments: PaymentRow[]
  /** False when any Paddle read failed, so the page can say the card and history are missing, not empty. */
  paddleOk: boolean
}

type Deps = {
  nextChargeOf: NextChargeOf
  cardOf: CardOf
  paymentsOf: PaymentsOf
  boundMs: number
}

/**
 * What the account page shows. The plan, status and dates come from our own
 * row; the next charge, the card and the payments are Paddle's, each read
 * under a time bound and on its own, so a slow or failing Paddle costs those
 * blocks and nothing else. The customer id is always the row's, never the
 * request's. An account with no row asks Paddle nothing.
 */
export async function getBillingOverview(userId: string, deps: Partial<Deps> = {}): Promise<BillingOverview> {
  const { nextChargeOf = getNextCharge, cardOf = getSavedCard, paymentsOf = getPayments, boundMs = PADDLE_CALL_MS } = deps
  const [row] = await db.select().from(subscriptions).where(eq(subscriptions.userId, userId)).limit(1)
  const { plan } = await entitlementsFor(userId)
  if (!row) {
    return { plan, status: null, interval: null, renewsOn: null, endsOn: null, endedOn: null, nextCharge: null, card: null, payments: [], paddleOk: true }
  }

  const cancelScheduled = row.scheduledChangeAction === 'cancel'
  // A subscription that is ending or already over has no next renewal to price.
  const renews = !cancelScheduled && (row.status === 'active' || row.status === 'trialing' || row.status === 'past_due')
  const [charge, card, payments] = await Promise.allSettled([
    renews ? within(nextChargeOf(row.providerSubscriptionId), boundMs) : Promise.resolve(null),
    within(cardOf(row.providerCustomerId), boundMs),
    within(paymentsOf(row.providerCustomerId, PAYMENTS_SHOWN), boundMs),
  ])

  const reads = { nextCharge: charge, card, payments } as const
  const failed = Object.entries(reads).filter(([, r]) => r.status === 'rejected').map(([which]) => which)
  if (failed.length > 0) {
    getLogger().log({ level: 'warn', event: 'account.billing.paddle_failed', which: failed.join(',') })
  }

  return {
    plan,
    status: row.status,
    interval: row.interval,
    renewsOn: row.currentPeriodEnd?.toISOString() ?? null,
    endsOn: cancelScheduled ? (row.scheduledChangeAt?.toISOString() ?? null) : null,
    endedOn: row.status === 'canceled' ? (row.lapsedAt?.toISOString() ?? null) : null,
    nextCharge: charge.status === 'fulfilled' ? charge.value : null,
    card: card.status === 'fulfilled' ? card.value : null,
    payments: payments.status === 'fulfilled' ? payments.value : [],
    paddleOk: failed.length === 0,
  }
}
