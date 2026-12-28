import { initializePaddle, type CountryCode, type Paddle } from '@paddle/paddle-js'
import type { paddlePublicConfig } from '@/lib/billing/config'

export type Interval = 'monthly' | 'yearly'
export type PaddleClientConfig = NonNullable<ReturnType<typeof paddlePublicConfig>>

let loaded: Promise<Paddle | undefined> | null = null

/** Paddle.js is loaded once per page, however many components ask. */
function paddle(config: PaddleClientConfig): Promise<Paddle> {
  loaded ??= initializePaddle({ environment: config.environment, token: config.token })
  return loaded.then((instance) => {
    if (!instance) throw new Error('Paddle.js failed to initialise')
    return instance
  })
}

export type PricePair = { total: string; discounted?: string }

/**
 * Each interval's price as Paddle formats it for the visitor ("£8.00"). The
 * strings are shown as returned: no arithmetic, no Intl.NumberFormat. With no
 * country Paddle works it out from the visitor's IP.
 *
 * With a `discount`, each interval it covers also gets `discounted`, Paddle's
 * total with that discount applied: never our own arithmetic. PricePreview
 * takes the discount's id, not its code. An interval it does not cover is
 * not previewed with it, so it cannot come back as a price nobody is offered.
 */
export async function previewPrices(
  config: PaddleClientConfig,
  country?: string,
  discount?: { id: string; intervals: Interval[] },
): Promise<Record<Interval, PricePair>> {
  const p = await paddle(config)
  const total = async (priceId: string, discountId?: string) => {
    const preview = await p.PricePreview({
      items: [{ priceId, quantity: 1 }],
      ...(discountId ? { discountId } : {}),
      ...(country ? { address: { countryCode: country as CountryCode } } : {}),
    })
    const line = preview.data.details.lineItems[0]
    if (!line) throw new Error(`No price preview for ${priceId}`)
    return line.formattedTotals.total
  }
  const pair = async (interval: Interval): Promise<PricePair> => {
    const priceId = config.prices[interval]
    const covered = discount?.intervals.includes(interval) ? discount.id : undefined
    // A refused discount (a flat one in another currency, one archived or used up since the
    // list was cached) costs only the promotion, never the visitor's local price.
    const [plain, discounted] = await Promise.all([
      total(priceId),
      covered ? total(priceId, covered).catch(() => undefined) : undefined,
    ])
    return discounted === undefined ? { total: plain } : { total: plain, discounted }
  }
  const [monthly, yearly] = await Promise.all([pair('monthly'), pair('yearly')])
  return { monthly, yearly }
}

/**
 * Opens the one-page overlay for exactly the price on screen, with the shown
 * promotion's code already applied. userId rides
 * along as custom data so the webhook can tell whose subscription it is.
 */
export async function openCheckout(
  config: PaddleClientConfig,
  interval: Interval,
  user: { id: string; email?: string | null },
  discountCode?: string,
): Promise<void> {
  const p = await paddle(config)
  p.Checkout.open({
    items: [{ priceId: config.prices[interval], quantity: 1 }],
    ...(discountCode ? { discountCode } : {}),
    ...(user.email ? { customer: { email: user.email } } : {}),
    customData: { userId: user.id },
    settings: {
      displayMode: 'overlay',
      variant: 'one-page',
      successUrl: `${window.location.origin}/welcome`,
      // The buyer may not switch to another email in the overlay: a subscription
      // under a different email is one the lapse job could not find for this account.
      allowLogout: false,
    },
  })
}
