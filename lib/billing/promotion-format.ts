import type { Interval } from '@/lib/billing/checkout-client'

/**
 * A Paddle discount as the pricing page shows it. Plain data, so a server
 * component can hand it to the client one. Paddle is the only place these
 * are made: nothing here is stored.
 */
export type Promotion = {
  /** Paddle's id, which is what Paddle.PricePreview takes (it has no code field). */
  id: string
  code: string
  type: 'percentage' | 'flat'
  /** Paddle's own: a percent for 'percentage', the currency's lowest unit for 'flat'. */
  amount: string
  currencyCode: string | null
  recur: boolean
  maxIntervals: number | null
  appliesTo: Interval[]
  expiresAt: string | null
  /** 'site' is the standing promotion everyone sees; 'link' came from ?code=. */
  source: 'site' | 'link'
}

/** How long the discount lasts, as a phrase that follows "Applies to" (or "Applies" for the last). */
export function promotionScope(p: Promotion, interval: Interval): string {
  if (!p.recur) return 'your first payment'
  if (p.maxIntervals === null) return "for as long as you're a member"
  const unit = interval === 'monthly' ? 'month' : 'year'
  return p.maxIntervals === 1 ? `your first ${unit}` : `your first ${p.maxIntervals} ${unit}s`
}

/**
 * The discounted price in USD cents-rounded display form, for a percentage
 * promotion only, and only for the stretch before Paddle's own preview
 * arrives (or if it never does). A flat promotion has no honest guess.
 */
export function fallbackDiscounted(p: Promotion, undiscounted: string): string | null {
  if (p.type !== 'percentage') return null
  const cents = Math.round(Number(undiscounted.replace(/[^0-9.]/g, '')) * 100)
  if (!Number.isFinite(cents)) return null
  const off = Math.round((cents * (100 - Number(p.amount))) / 100) // half up
  const dollars = off / 100
  return `$${Number.isInteger(dollars) ? dollars : dollars.toFixed(2)}`
}
