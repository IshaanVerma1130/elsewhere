import { describe, it, expect } from 'vitest'
import { Discount } from '@paddle/paddle-node-sdk'
import recorded from './fixtures/paddle-discounts.json'
import { activePromotion, promotionScope, type Promotion } from '../promotions'

// The recorded sandbox payload is the baseline; each case overrides the one
// field it is about, in Paddle's own snake_case.
const [site] = recorded.data
const discount = (over: Record<string, unknown> = {}, id = site.id) => new Discount({ ...site, id, ...over } as never)

const NOW = new Date('2026-10-29T12:00:00Z')
const deps = (...list: Discount[]) => ({
  list: async () => list,
  product: async () => 'pro_member',
  prices: { monthly: 'pri_monthly', yearly: 'pri_yearly' },
})
const withProduct = (product: () => Promise<string>, ...list: Discount[]) => ({ ...deps(...list), product })

describe('activePromotion', () => {
  // Regression guard: a promotion that Paddle would refuse at checkout must
  // never be advertised, or the page promises a price nobody can get.
  it('offers only a discount Paddle would still accept', async () => {
    const ok = await activePromotion({ now: NOW }, deps(discount()))
    expect(ok.promotion?.code).toBe('7T55CNT2V1')

    const faults: Record<string, Record<string, unknown>> = {
      expired: { expires_at: '2026-10-01T00:00:00Z' },
      'used up': { usage_limit: 5, times_used: 5 },
      'not enabled for checkout': { enabled_for_checkout: false },
      'restricted to some other price': { restrict_to: ['pri_other'] },
      archived: { status: 'archived' },
    }
    for (const [name, over] of Object.entries(faults)) {
      const got = await activePromotion({ now: NOW }, deps(discount(over)))
      expect(got, name).toEqual({ promotion: null, invalidCode: false })
    }
  })

  it('shows the site promotion that ends soonest, and never one that is not marked Site:', async () => {
    const later = discount({ description: 'Site: Autumn', code: 'LATER', expires_at: '2026-12-31T00:00:00Z' }, 'dsc_later')
    const sooner = discount({ description: ' site: Winter ', code: 'SOONER', expires_at: '2026-11-15T00:00:00Z' }, 'dsc_sooner')
    const handedOut = discount({ description: 'Newsletter', code: 'MAILED', expires_at: '2026-10-30T00:00:00Z' }, 'dsc_mailed')

    const got = await activePromotion({ now: NOW }, deps(later, handedOut, sooner))
    expect(got.promotion).toMatchObject({ code: 'SOONER', source: 'site' })

    const none = await activePromotion({ now: NOW }, deps(handedOut))
    expect(none).toEqual({ promotion: null, invalidCode: false })
  })

  it('finds a handed-out code whatever its case, and a dead code hides the site promotion', async () => {
    const handedOut = discount({ description: 'Newsletter', code: 'MailedOnly' }, 'dsc_mailed')
    const siteWide = discount()

    const found = await activePromotion({ code: 'mailedonly', now: NOW }, deps(siteWide, handedOut))
    expect(found).toMatchObject({ promotion: { code: 'MailedOnly', source: 'link' }, invalidCode: false })

    const dead = await activePromotion({ code: 'NOPE', now: NOW }, deps(siteWide, handedOut))
    expect(dead).toEqual({ promotion: null, invalidCode: true })
  })
})

describe('which plans a discount covers', () => {
  it('reads a restriction by price or by product, and only needs the product for a restriction', async () => {
    const one = (restrict_to: string[]) => activePromotion({ now: NOW }, deps(discount({ restrict_to })))
    expect((await one(['pri_yearly'])).promotion?.appliesTo).toEqual(['yearly'])
    expect((await one(['pro_member'])).promotion?.appliesTo).toEqual(['monthly', 'yearly'])

    // Regression guard: the product lookup used to gate every promotion, so a
    // Paddle hiccup on it hid a site-wide sale that never needed it.
    const down = () => Promise.reject(new Error('Paddle did not answer'))
    const everything = discount({}, 'dsc_everything')
    const byProduct = discount({ restrict_to: ['pro_member'], code: 'BYPRODUCT' }, 'dsc_product')
    const both = discount({ restrict_to: ['pri_monthly', 'pri_yearly'], code: 'BYPRICES' }, 'dsc_prices')
    expect((await activePromotion({ now: NOW }, withProduct(down, byProduct, everything))).promotion?.id).toBe('dsc_everything')
    expect((await activePromotion({ code: 'byproduct', now: NOW }, withProduct(down, byProduct, everything))).invalidCode).toBe(true)
    expect((await activePromotion({ code: 'byprices', now: NOW }, withProduct(down, both))).promotion?.appliesTo).toEqual(['monthly', 'yearly'])
    expect((await activePromotion({ now: NOW }, withProduct(down, everything))).promotion?.id).toBe('dsc_everything')
  })
})

describe('promotionScope', () => {
  const base: Promotion = {
    id: 'dsc_x',
    code: 'X',
    type: 'percentage',
    amount: '25',
    currencyCode: null,
    recur: false,
    maxIntervals: null,
    appliesTo: ['monthly', 'yearly'],
    expiresAt: null,
    source: 'site',
  }

  it('says how long the discount lasts, in the plan’s own unit', () => {
    expect(promotionScope(base, 'monthly')).toBe('your first payment')
    expect(promotionScope({ ...base, recur: true, maxIntervals: 3 }, 'monthly')).toBe('your first 3 months')
    expect(promotionScope({ ...base, recur: true, maxIntervals: 1 }, 'yearly')).toBe('your first year')
    expect(promotionScope({ ...base, recur: true, maxIntervals: null }, 'yearly')).toBe("for as long as you're a member")
  })
})
