import { Environment, Paddle } from '@paddle/paddle-node-sdk'

/**
 * The server's Paddle client. Environment and key come from env vars and
 * there is no default: a missing or unknown PADDLE_ENV throws, so a typo
 * cannot quietly point sandbox work at the production account.
 */
export function paddleClient(env: Record<string, string | undefined> = process.env): Paddle {
  const apiKey = env.PADDLE_API_KEY?.trim()
  if (!apiKey) throw new Error('PADDLE_API_KEY is not set')
  const name = env.PADDLE_ENV?.trim()
  if (name !== 'sandbox' && name !== 'production') throw new Error('PADDLE_ENV must be "sandbox" or "production"')
  return new Paddle(apiKey, { environment: name === 'sandbox' ? Environment.sandbox : Environment.production })
}

/** Paddle gives a webhook five seconds; the cancel and the lookup after it each get four. */
export const PADDLE_CALL_MS = 4_000

/** Rejects if `work` has not settled in `ms`, so a hung Paddle call cannot hold a transaction or a request open. */
export async function within<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Paddle did not answer within ${ms}ms`)), ms)
  })
  try {
    return await Promise.race([work, timeout])
  } finally {
    clearTimeout(timer)
  }
}

export type SubscriptionState = { status: string; scheduledCancel: boolean }
export type SubscriptionStateOf = (id: string) => Promise<SubscriptionState>

/** Paddle's own current state for a subscription, for when our copy might be behind. */
export const getSubscriptionState: SubscriptionStateOf = async (id) => {
  const sub = await paddleClient().subscriptions.get(id)
  return { status: sub.status, scheduledCancel: sub.scheduledChange?.action === 'cancel' }
}

export type SubscriptionRef = { id: string; status: string }
/** Every subscription Paddle holds for a customer, by the stored customer id and by the account's email. */
export type CustomerSubscriptionsOf = (customerId: string, email: string) => Promise<SubscriptionRef[]>

/**
 * All of a buyer's subscriptions at Paddle, whatever row of ours they hang
 * off. A new checkout makes a NEW subscription, and Paddle reuses the
 * customer record by email, so the subscription our row names can be
 * canceled while the buyer is paying on another. Asked two ways on purpose:
 * the stored customer id, and every customer Paddle has under the account's
 * email (a second customer record is possible too).
 *
 * Throws on any Paddle error; the caller treats that as "do not delete".
 */
export async function listCustomerSubscriptions(
  customerId: string,
  email: string,
  client: Pick<Paddle, 'customers' | 'subscriptions'> = paddleClient(),
): Promise<SubscriptionRef[]> {
  const customerIds = new Set([customerId])
  for await (const customer of client.customers.list({ email: [email], status: ['active', 'archived'] })) customerIds.add(customer.id)
  const found: SubscriptionRef[] = []
  for await (const sub of client.subscriptions.list({ customerId: [...customerIds] })) {
    found.push({ id: sub.id, status: sub.status })
  }
  return found
}

/** What Paddle will charge at the next renewal: the total in the smallest currency unit, as Paddle writes it. */
export type NextCharge = { total: string; currencyCode: string }
export type NextChargeOf = (subscriptionId: string) => Promise<NextCharge | null>

/** Paddle's own figure for the next renewal (discounts and tax included), or null when it names none. */
export const getNextCharge: NextChargeOf = async (id) => {
  const sub = await paddleClient().subscriptions.get(id, { include: ['next_transaction'] })
  const totals = sub.nextTransaction?.details.totals
  return totals ? { total: totals.total, currencyCode: totals.currencyCode } : null
}

export type CancelSubscription = (id: string, when: 'immediately' | 'next_billing_period') => Promise<void>

/**
 * Ends a subscription at Paddle, now or at the end of the paid period. The
 * caller decides which: a refund and an account deletion both mean now, and
 * the buyer's own cancel in the portal means the period end.
 */
export const cancelSubscription: CancelSubscription = async (id, when) => {
  await paddleClient().subscriptions.cancel(id, { effectiveFrom: when })
}

/**
 * Cancels now and resolves once the subscription will not bill again. If the
 * cancel fails or times out that may still be true - a retry finds it
 * already cancelled, and a slow answer may have landed - so Paddle is asked,
 * and canceled, or active with a cancel scheduled, counts as done. Anything
 * else, or no answer, rethrows the cancel's own error.
 */
export async function cancelNow(
  id: string,
  { cancel = cancelSubscription, stateOf = getSubscriptionState }: { cancel?: CancelSubscription; stateOf?: SubscriptionStateOf } = {},
): Promise<void> {
  try {
    await within(cancel(id, 'immediately'), PADDLE_CALL_MS)
  } catch (err) {
    const state = await within(stateOf(id), PADDLE_CALL_MS).catch(() => null)
    const stops = state && (state.status === 'canceled' || (state.status === 'active' && state.scheduledCancel))
    if (!stops) throw err
  }
}

/** The card a customer pays with, as Paddle holds it. Never the whole number. */
export type SavedCard = { brand: string; last4: string; expiryMonth: number; expiryYear: number }
export type CardOf = (customerId: string) => Promise<SavedCard | null>

type PaymentAttempt = {
  status: string
  methodDetails: { card: { type: string; last4: string; expiryMonth: number; expiryYear: number } | null } | null
}

/**
 * The card on the newest payment that went through. `transactions` must be
 * newest first. A failed attempt, a PayPal payment and a transaction with no
 * attempts are skipped, so a declined retry never replaces the card that paid.
 */
export function cardFromPayments(transactions: { payments: PaymentAttempt[] }[]): SavedCard | null {
  for (const txn of transactions) {
    for (const attempt of txn.payments) {
      const card = attempt.status === 'captured' ? attempt.methodDetails?.card : null
      if (card) return { brand: card.type, last4: card.last4, expiryMonth: card.expiryMonth, expiryYear: card.expiryYear }
    }
  }
  return null
}

/**
 * The card this customer pays with. Paddle lists saved payment methods only
 * when the buyer chose to save one at checkout, which is off here, so a
 * subscriber who paid by card usually has none saved. The card on their most
 * recent payment is the one a renewal will use, so it is the fallback.
 */
export const getSavedCard: CardOf = async (customerId) => {
  const client = paddleClient()
  for await (const method of client.paymentMethods.list(customerId)) {
    if (method.card) {
      const { type, last4, expiryMonth, expiryYear } = method.card
      return { brand: type, last4, expiryMonth, expiryYear }
    }
  }
  const recent: Awaited<ReturnType<typeof client.transactions.get>>[] = []
  const list = client.transactions.list({ customerId: [customerId], status: ['completed'], orderBy: 'billed_at[DESC]', perPage: 5 })
  for await (const txn of list) {
    recent.push(txn)
    if (recent.length >= 5) break
  }
  return cardFromPayments(recent)
}

/** One payment as the account page lists it. `total` is in the currency's lowest unit, as Paddle writes it. */
export type PaymentRow = {
  id: string
  billedAt: string | null
  status: string
  description: string
  total: string
  currencyCode: string
}
export type PaymentsOf = (customerId: string, limit: number) => Promise<PaymentRow[]>

/**
 * The customer's most recent payments, newest first. A canceled transaction was never charged, and
 * one Paddle has not priced yet has no amount: both are left out. So is a transaction that charged
 * nothing: a switch between monthly and yearly is settled from the unused time's credit, and
 * Paddle records it as a $0 transaction. Listing it shows a "$0 Paid" row, and the refund mail
 * would name it as the latest payment when the money to give back is on an earlier one.
 */
export const getPayments: PaymentsOf = async (customerId, limit) => {
  const rows: PaymentRow[] = []
  const list = paddleClient().transactions.list({
    customerId: [customerId],
    status: ['completed', 'billed', 'past_due'],
    orderBy: 'billed_at[DESC]',
    perPage: limit,
  })
  for await (const txn of list) {
    const totals = txn.details?.totals
    if (!totals || !(Number(totals.grandTotal) > 0)) continue
    rows.push({
      id: txn.id,
      billedAt: txn.billedAt,
      status: txn.status,
      description: txn.details?.lineItems[0]?.product?.name ?? 'Membership',
      total: totals.grandTotal,
      currencyCode: totals.currencyCode,
    })
    if (rows.length >= limit) break
  }
  return rows
}

/** Where in Paddle's portal a link lands: its front page, the card form, or the cancel form. */
export type PortalAction = 'overview' | 'update_payment_method' | 'cancel'
export type PortalLinkOf = (customerId: string, subscriptionId: string, action: PortalAction) => Promise<string>

/**
 * A signed-in link into Paddle's portal. Minted per request and never kept.
 * A subscription that is paused or already canceled has no deep links, so
 * those actions land on the overview instead of failing.
 */
export const getPortalLink: PortalLinkOf = async (customerId, subscriptionId, action) => {
  const session = await paddleClient().customerPortalSessions.create(customerId, [subscriptionId])
  const links = session.urls.subscriptions[0]
  if (action === 'cancel') return links?.cancelSubscription ?? session.urls.general.overview
  if (action === 'update_payment_method') return links?.updateSubscriptionPaymentMethod ?? session.urls.general.overview
  return session.urls.general.overview
}

/** A temporary link to the PDF invoice of one of this customer's transactions, or null when it is not theirs or does not exist. */
export type InvoiceUrlOf = (customerId: string, transactionId: string) => Promise<string | null>

export const getInvoiceUrl: InvoiceUrlOf = async (customerId, transactionId) => {
  const client = paddleClient()
  let owner: string | null
  try {
    owner = (await client.transactions.get(transactionId)).customerId
  } catch (err) {
    if ((err as { code?: string }).code === 'not_found' || (err as { code?: string }).code === 'entity_not_found') return null
    throw err
  }
  if (owner !== customerId) return null
  return (await client.transactions.getInvoicePDF(transactionId)).url
}

/** Takes back a scheduled cancel, so the subscription renews as before. */
export const resumeSubscription = async (id: string): Promise<void> => {
  await paddleClient().subscriptions.update(id, { scheduledChange: null })
}

/** What moving a subscription to the other billing interval would do, in Paddle's own figures. */
export type PlanChangePreview = {
  /** Charged to the card the moment the change is confirmed. Null when nothing is. */
  chargeNow: NextCharge | null
  /** What Paddle nets out: pay (`charge`) or end up owed (`credit`), after the unused time is credited. */
  result: { action: 'charge' | 'credit'; amount: string; currencyCode: string }
  /** ISO. When the new interval next bills. */
  nextBilledAt: string | null
}
export type PlanChangeOf = (subscriptionId: string, priceId: string) => Promise<PlanChangePreview>
export type ChangePlan = (subscriptionId: string, priceId: string) => Promise<void>

/**
 * A change of billing interval can only be prorated now or not billed at
 * all (Paddle refuses the "next billing period" modes for it). Prorated
 * now is the honest one: the unused time on the old interval is credited
 * and the new interval starts today. If the card is refused the change is
 * not applied, so a member never ends up on a plan that did not bill.
 */
const PLAN_CHANGE = { prorationBillingMode: 'prorated_immediately', onPaymentFailure: 'prevent_change' } as const

export const previewPlanChange: PlanChangeOf = async (id, priceId) => {
  const preview = await paddleClient().subscriptions.previewUpdate(id, {
    items: [{ priceId, quantity: 1 }],
    ...PLAN_CHANGE,
  })
  const now = preview.immediateTransaction?.details.totals
  const result = preview.updateSummary?.result
  if (!result) throw new Error('Paddle returned no summary for the plan change')
  return {
    chargeNow: now ? { total: now.grandTotal, currencyCode: now.currencyCode } : null,
    result: { action: result.action, amount: result.amount, currencyCode: result.currencyCode },
    nextBilledAt: preview.nextBilledAt,
  }
}

export const changePlan: ChangePlan = async (id, priceId) => {
  await paddleClient().subscriptions.update(id, { items: [{ priceId, quantity: 1 }], ...PLAN_CHANGE })
}
