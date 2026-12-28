import { eq, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { paddleEvents, subscriptions, users, type SubscriptionStatus } from '@/lib/db/schema'
import { cancelNow, type CancelSubscription, type SubscriptionStateOf } from '@/lib/billing/paddle-api'
import { getLogger } from '@/lib/log'

/** The part of a verified Paddle event this module reads. The SDK's own types satisfy it. */
export interface PaddleEvent {
  eventId: string
  eventType: string
  occurredAt: string
  data: unknown
}

type SubscriptionData = {
  id: string
  customerId: string
  status: SubscriptionStatus
  customData?: { userId?: unknown } | null
  billingCycle?: { interval: string } | null
  currentBillingPeriod?: { endsAt: string } | null
  scheduledChange?: { action: string; effectiveAt: string } | null
}

type AdjustmentData = {
  id: string
  action: string
  type: string
  status: string
  subscriptionId: string | null
  items?: { type: string }[]
}

export type Outcome = 'applied' | 'duplicate' | 'stale' | 'ignored'

/**
 * Whether a subscription's state grants Member access. A scheduled cancel or
 * pause does not: the buyer has paid through the period, and Paddle says
 * when that ends by moving the status itself.
 */
export function grantsAccess(status: SubscriptionStatus | null | undefined): boolean {
  return status === 'active' || status === 'trialing'
}

/**
 * Whether a subscription is still live at Paddle, which is when deleting
 * the account has to end it first. Paused counts: it is not billing now,
 * but it resumes, and a deleted account could not stop that. Only a
 * canceled one has nothing left to stop.
 */
export function isBilling(status: SubscriptionStatus | null | undefined): boolean {
  return status === 'active' || status === 'trialing' || status === 'past_due' || status === 'paused'
}

// customer.* and transaction.completed are deliberately absent. Every
// subscription event already carries the customer id and the state, and
// access follows the subscription alone; a transaction says money moved,
// not whether the subscription stands.
const SUBSCRIPTION_EVENTS = new Set([
  'subscription.created',
  'subscription.activated',
  'subscription.trialing',
  'subscription.updated',
  'subscription.past_due',
  'subscription.paused',
  'subscription.resumed',
  'subscription.canceled',
])

const ADJUSTMENT_EVENTS = new Set(['adjustment.created', 'adjustment.updated'])

/**
 * Paddle defaults an adjustment's own type to partial, and a refund built
 * from items in the dashboard can arrive that way, so the items are read
 * too: it is full when every item that is not tax or proration is.
 */
function isFullRefund(a: AdjustmentData): boolean {
  if (a.type === 'full') return true
  const lines = (a.items ?? []).filter((i) => i.type !== 'tax' && i.type !== 'proration')
  return lines.length > 0 && lines.every((i) => i.type === 'full')
}

/** Cancels a refunded subscription now. If that cannot be confirmed it throws, so the webhook answers 5xx and Paddle redelivers. */
async function cancelRefunded(
  subscriptionId: string,
  adjustmentId: string,
  deps: { cancel?: CancelSubscription; stateOf?: SubscriptionStateOf },
): Promise<void> {
  try {
    await cancelNow(subscriptionId, deps)
  } catch (err) {
    getLogger().log({
      level: 'error',
      event: 'billing.refund.cancel_failed',
      adjustmentId,
      subscriptionId,
      err: err instanceof Error ? { name: err.name, message: err.message } : { name: 'Error', message: String(err) },
    })
    throw err
  }
}

/**
 * An approved full refund ends the membership now: the buyer has been paid
 * back, so leaving the subscription to renew would bill them for what they
 * just returned. A partial refund is goodwill, not a return of the product,
 * and the member keeps what they have. A refund Paddle has not approved yet
 * (pending_approval) changes nothing; the adjustment.updated that approves
 * it is the one that acts.
 *
 * An approval is a one-way fact, so unlike a subscription event it is never
 * dropped as stale (the dedupe by event id still applies), and it only ever
 * moves lastEventAt forward and keeps an earlier lapsedAt - in SQL, so a
 * concurrent subscription.canceled cannot be overwritten by a stale read.
 *
 * The cancel runs inside the transaction on purpose. If it cannot be
 * confirmed, it throws, the transaction rolls back with the dedupe row, the
 * webhook answers 5xx and Paddle redelivers - rather than recording the
 * event as handled and never cancelling.
 */
async function applyRefund(event: PaddleEvent, deps: { cancel?: CancelSubscription; stateOf?: SubscriptionStateOf }): Promise<Outcome> {
  const adjustment = event.data as AdjustmentData
  if (
    adjustment.action !== 'refund' ||
    adjustment.status !== 'approved' ||
    !adjustment.subscriptionId ||
    !isFullRefund(adjustment)
  ) {
    return 'ignored'
  }
  const subscriptionId = adjustment.subscriptionId

  return db.transaction(async (tx) => {
    const [current] = await tx.select().from(subscriptions).where(eq(subscriptions.providerSubscriptionId, subscriptionId)).limit(1)

    const fresh = await tx.insert(paddleEvents).values({ eventId: event.eventId }).onConflictDoNothing().returning()
    if (fresh.length === 0) return 'duplicate'

    // A subscription no row names (an old one, once the row follows a newer
    // checkout) is still one that was refunded and must not keep billing.
    // There is no row to lapse, and the row that exists is not its.
    if (!current) {
      await cancelRefunded(subscriptionId, adjustment.id, deps)
      return 'applied'
    }

    // Paddle refuses to cancel what is already canceled.
    if (current.status !== 'canceled') await cancelRefunded(subscriptionId, adjustment.id, deps)

    const at = new Date(event.occurredAt).toISOString()
    await tx
      .update(subscriptions)
      .set({
        status: 'canceled',
        lapsedAt: sql`coalesce(${subscriptions.lapsedAt}, ${at}::timestamp)`,
        scheduledChangeAction: null,
        scheduledChangeAt: null,
        lastEventAt: sql`greatest(${subscriptions.lastEventAt}, ${at}::timestamp)`,
        updatedAt: new Date(),
      })
      .where(eq(subscriptions.userId, current.userId))
    return 'applied'
  })
}

/**
 * Mirrors one verified event into `subscriptions`. Safe to call twice with
 * the same event, and safe out of order: a repeat is recorded once in
 * paddle_events, and an event older than the row's lastEventAt is dropped
 * rather than allowed to roll the state back.
 */
export async function applyPaddleEvent(
  event: PaddleEvent,
  deps: { cancel?: CancelSubscription; stateOf?: SubscriptionStateOf } = {},
): Promise<Outcome> {
  if (ADJUSTMENT_EVENTS.has(event.eventType)) return applyRefund(event, deps)
  if (!SUBSCRIPTION_EVENTS.has(event.eventType)) return 'ignored'
  const sub = event.data as SubscriptionData
  const userId = typeof sub.customData?.userId === 'string' ? sub.customData.userId : null
  if (!userId) return 'ignored'

  return db.transaction(async (tx) => {
    const [owner] = await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).limit(1)
    if (!owner) return 'ignored'

    const fresh = await tx.insert(paddleEvents).values({ eventId: event.eventId }).onConflictDoNothing().returning()
    if (fresh.length === 0) return 'duplicate'

    const occurredAt = new Date(event.occurredAt)
    const [current] = await tx.select().from(subscriptions).where(eq(subscriptions.userId, userId)).limit(1)
    if (current && current.lastEventAt > occurredAt) return 'stale'
    // A new checkout is a NEW subscription, and our row follows it. Events
    // about any OTHER subscription must not pull a paying member's row
    // elsewhere: an old subscription's late cancel, or its late "updated"
    // that still says active with a cancel scheduled. A subscription that is
    // not the row's current one replaces it only when the current one has
    // stopped granting access, or is itself scheduled to end and the
    // newcomer grants access without ending too.
    if (
      current &&
      current.providerSubscriptionId !== sub.id &&
      grantsAccess(current.status) &&
      (!grantsAccess(sub.status) || current.scheduledChangeAction !== 'cancel' || sub.scheduledChange?.action === 'cancel')
    ) {
      return 'ignored'
    }

    const interval = sub.billingCycle?.interval === 'year' ? 'year' : 'month'
    const lapsedAt = grantsAccess(sub.status) ? null : (current?.lapsedAt ?? occurredAt)
    const values = {
      providerSubscriptionId: sub.id,
      providerCustomerId: sub.customerId,
      status: sub.status,
      interval,
      currentPeriodEnd: sub.currentBillingPeriod ? new Date(sub.currentBillingPeriod.endsAt) : null,
      scheduledChangeAction: sub.scheduledChange?.action ?? null,
      scheduledChangeAt: sub.scheduledChange ? new Date(sub.scheduledChange.effectiveAt) : null,
      lapsedAt,
      // A return to active ends the lapse, so the next one starts a fresh
      // notice sequence and can be cleaned again: the stamps, the announced
      // plan and cleanedAt all go. cleanupSummary and cleanupSeenAt stay,
      // because the banner about the last cleanup has to outlive a
      // resubscribe; the next cleanup overwrites them.
      ...(grantsAccess(sub.status)
        ? { warned0At: null, warned7At: null, warned13At: null, warned13Plan: null, cleanedAt: null }
        : {}),
      lastEventAt: occurredAt,
      updatedAt: new Date(),
    } as const
    await tx.insert(subscriptions).values({ userId, ...values }).onConflictDoUpdate({ target: subscriptions.userId, set: values })
    return 'applied'
  })
}
