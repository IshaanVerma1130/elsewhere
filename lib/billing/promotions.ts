import type { Discount } from '@paddle/paddle-node-sdk'
import { getLogger } from '@/lib/log'
import { paddlePublicConfig } from '@/lib/billing/config'
import { paddleClient, within } from '@/lib/billing/paddle-api'
import type { Interval } from '@/lib/billing/checkout-client'
import type { Promotion } from '@/lib/billing/promotion-format'

export { promotionScope, type Promotion } from '@/lib/billing/promotion-format'

/**
 * The promotion the pricing page should show, read from Paddle.
 *
 * Paddle is the only place promotions are made, changed or ended, so there is
 * no code in env or in the database: this asks Paddle which discounts are
 * live. Server only: the API key must never reach the browser.
 *
 * A promotion failing must never break the page, so every failure, a Paddle
 * outage and a hung call included, is "no promotion" and a warn line.
 */

type Prices = Record<Interval, string>

export type PromotionDeps = {
  list: () => Promise<Discount[]>
  /** The Member product's id: a discount may be restricted to it instead of to a price. */
  product: () => Promise<string>
  prices: Prices
}

/** The cache and the 3 s bound both live here, so the page never waits long on Paddle. */
const PADDLE_MS = 3_000
const LIST_TTL_MS = 5 * 60_000
/** After a failure, wait this long before asking again, so an outage costs one slow request, not every one. */
const FAILURE_TTL_MS = 30_000

type Entry<T> = { until: number; value: Promise<T> }

function remember<T>(cache: Map<string, Entry<T>>, key: string, ttl: number, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key)
  if (hit && hit.until > Date.now()) return hit.value
  const entry: Entry<T> = { until: Date.now() + ttl, value: within(load(), PADDLE_MS) }
  cache.set(key, entry)
  entry.value.catch(() => {
    entry.until = Date.now() + FAILURE_TTL_MS
  })
  return entry.value
}

const discounts = new Map<string, Entry<Discount[]>>()
const products = new Map<string, Entry<string>>()

function defaultDeps(): PromotionDeps | null {
  const config = paddlePublicConfig()
  if (!config) return null
  return {
    prices: config.prices,
    list: () =>
      remember(discounts, config.environment, LIST_TTL_MS, async () => {
        const found: Discount[] = []
        for await (const d of paddleClient().discounts.list({ status: ['active'], mode: 'standard', perPage: 200 })) found.push(d)
        return found
      }),
    // A price never changes product, so this is kept for good once it is known.
    product: () =>
      remember(products, `${config.environment}:${config.prices.monthly}`, Infinity, async () => {
        return (await paddleClient().prices.get(config.prices.monthly)).productId
      }),
  }
}

/**
 * The intervals this discount covers: none of them if it is restricted to
 * something else. With the product id unknown (its lookup failed), a
 * restricted discount that does not list both prices cannot be placed, since
 * it might list the product too, so it covers nothing rather than guess.
 */
function coverage(d: Discount, prices: Prices, productId: string | null): Interval[] {
  if (d.restrictTo === null) return ['monthly', 'yearly']
  const listed = new Set(d.restrictTo)
  const byPrice = (['monthly', 'yearly'] as const).filter((interval) => listed.has(prices[interval]))
  if (byPrice.length === 2) return byPrice
  if (productId === null) return []
  return listed.has(productId) ? ['monthly', 'yearly'] : byPrice
}

function toPromotion(d: Discount & { code: string; type: Promotion['type'] }, appliesTo: Interval[], source: Promotion['source']): Promotion {
  return {
    id: d.id,
    code: d.code,
    type: d.type,
    amount: d.amount,
    currencyCode: d.currencyCode,
    recur: d.recur,
    maxIntervals: d.maximumRecurringIntervals,
    appliesTo,
    expiresAt: d.expiresAt,
    source,
  }
}

const isSite = (d: Discount) => d.description.trim().toLowerCase().startsWith('site:')

/** Soonest expiry first, an open-ended one last, and of equals the newest made. */
function bySoonest(a: Discount, b: Discount): number {
  const ea = a.expiresAt ? Date.parse(a.expiresAt) : Infinity
  const eb = b.expiresAt ? Date.parse(b.expiresAt) : Infinity
  if (ea !== eb) return ea < eb ? -1 : 1
  return Date.parse(b.createdAt) - Date.parse(a.createdAt)
}

function warn(err: unknown) {
  getLogger().log({
    level: 'warn',
    event: 'pricing.promotion.failed',
    err: err instanceof Error ? { name: err.name, message: err.message } : { name: 'Error', message: String(err) },
  })
}

export async function activePromotion(
  opts: { code?: string; now?: Date } = {},
  deps?: PromotionDeps,
): Promise<{ promotion: Promotion | null; invalidCode: boolean }> {
  const none = { promotion: null, invalidCode: false }
  try {
    const resolved = deps ?? defaultDeps()
    if (!resolved) return none // billing is off
    const { prices } = resolved
    const all = await resolved.list()
    const now = (opts.now ?? new Date()).getTime()

    const live = all.filter(
      (d): d is Discount & { code: string; type: Promotion['type'] } =>
        d.code !== null && // nothing to type or link to
        (d.type === 'percentage' || d.type === 'flat') && // per-seat does not apply to one seat
        d.status === 'active' &&
        d.enabledForCheckout &&
        (d.expiresAt === null || Date.parse(d.expiresAt) > now) &&
        (d.usageLimit === null || (d.timesUsed ?? 0) < d.usageLimit),
    )
    // The product id is only needed to read a restriction, so a discount for
    // everything never waits on it, and if the lookup fails only the
    // restricted ones are lost.
    const productId = live.some((d) => d.restrictTo !== null)
      ? await resolved.product().catch((err) => {
          warn(err)
          return null
        })
      : null
    const eligible = live.filter((d) => coverage(d, prices, productId).length > 0)
    const make = (d: (Discount & { code: string; type: Promotion['type'] }) | undefined, source: Promotion['source']) =>
      d ? toPromotion(d, coverage(d, prices, productId), source) : null

    if (opts.code) {
      const wanted = opts.code.trim().toLowerCase()
      const promotion = make(
        eligible.find((d) => d.code.toLowerCase() === wanted),
        'link',
      )
      return promotion ? { promotion, invalidCode: false } : { promotion: null, invalidCode: true }
    }
    return { promotion: make(eligible.filter(isSite).sort(bySoonest)[0], 'site'), invalidCode: false }
  } catch (err) {
    warn(err)
    return none
  }
}
