import type { PaymentRow } from '@/lib/billing/paddle-api'
import { formatMoney } from '@/lib/billing/money'

/** The refund policy's window, from the first payment (and, for a UK yearly plan, from each renewal). */
export const REFUND_WINDOW_DAYS = 14
export const REFUND_REASON_MAX = 2000

const DAY_MS = 86_400_000

/** Whole days between an ISO date and now, never negative. */
export function daysSince(iso: string, now: Date): number {
  return Math.max(0, Math.floor((now.getTime() - Date.parse(iso)) / DAY_MS))
}

const day = (iso: string) => iso.slice(0, 10)

export type RefundFacts = {
  userId: string
  email: string
  subscriptionId: string
  customerId: string
  status: string
  interval: 'month' | 'year'
  /** Newest first, as the account page lists them. Null when Paddle could not be asked. */
  payments: PaymentRow[] | null
  reason: string
  now: Date
}

/**
 * The mail the operator gets when a member asks for a refund. The refund
 * itself is made by hand in Paddle's dashboard, as the policy says ("we ask
 * Paddle to make the refund"), so this carries what is needed to find the
 * payment and to see the 14-day window at a glance, and nothing the
 * operator would have to look up first. Whether the request is inside the
 * window is the operator's call: the UK renewal window and any right the
 * law gives are not something this code can decide.
 */
export function refundRequestMail(f: RefundFacts): { subject: string; text: string } {
  const paid = (f.payments ?? []).filter((p) => p.billedAt)
  const latest = paid[0]
  const oldest = paid[paid.length - 1]
  const line = (label: string, p: PaymentRow) =>
    `${label}: ${day(p.billedAt!)} (${daysSince(p.billedAt!, f.now)} days ago), ${formatMoney(p.total, p.currencyCode)}, ${p.status}, ${p.id}`
  return {
    subject: `Refund request from ${f.email}`,
    text: [
      f.reason.trim() || '(No reason given.)',
      '',
      '--',
      `From: ${f.email} (${f.userId})`,
      `Plan: ${f.interval === 'year' ? 'yearly' : 'monthly'}, ${f.status}`,
      `Subscription: ${f.subscriptionId}`,
      `Customer: ${f.customerId}`,
      f.payments === null ? 'Payments: Paddle could not be reached; look the customer up in the dashboard.' : '',
      latest ? line('Latest payment', latest) : f.payments ? 'Payments: none listed.' : '',
      oldest && oldest !== latest ? line('Oldest listed payment', oldest) : '',
      `Policy: ${REFUND_WINDOW_DAYS} days from the first payment; a UK yearly plan also ${REFUND_WINDOW_DAYS} days after each renewal. Only the last 12 payments are listed here.`,
    ]
      .filter((l, i, all) => l !== '' || all[i - 1] !== '')
      .join('\n'),
  }
}
