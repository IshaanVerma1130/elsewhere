'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useLocale, useTranslations } from 'next-intl'
import { Check } from 'lucide-react'
import { signInHref } from '@/lib/nav/sign-in'
import type { Plan } from '@/lib/billing/entitlements'
import { openCheckout, previewPrices, type Interval, type PaddleClientConfig, type PricePair } from '@/lib/billing/checkout-client'
import { fallbackDiscounted, type Promotion } from '@/lib/billing/promotion-format'
import { formatMoney, LIST_PRICE } from '@/lib/billing/money'

/** What the page hands over when billing is on: the public Paddle config and who is looking. */
export interface Billing {
  config: PaddleClientConfig
  country?: string
  user?: { id: string; email?: string | null }
  autoCheckout?: Interval
}

/**
 * What a promotion does to one interval, or null when it does nothing there.
 * Once Paddle's preview is in, only its figures count: a discount Paddle
 * refused (no `discounted` at all: a flat one in another currency, or one
 * ended since the list was cached) or did not apply (the same total) is not
 * advertised, and checkout opens without its code. Before that, a percentage
 * promotion is worked out from the USD fallback, and a flat one gets its
 * label and scope with no struck or discounted figure.
 */
function offerFor(promo: Promotion | null, totals: Record<Interval, PricePair> | null, interval: Interval) {
  if (!promo?.appliesTo.includes(interval)) return null
  const plain = totals?.[interval].total ?? LIST_PRICE[interval]
  const discounted = totals ? totals[interval].discounted : fallbackDiscounted(promo, LIST_PRICE[interval])
  if (totals && (!discounted || discounted === plain)) return null
  return { plain, discounted: discounted ?? null }
}

const FREE = ['books', 'narration', 'cloud', 'voices'] as const
const MEMBER = ['books', 'narration', 'cloud', 'room'] as const

/**
 * Free and Member side by side, with Member bound in oxblood cloth: the one
 * coloured surface on the page. The same component is the #pricing section
 * on the landing page and the whole of /pricing, so the two cannot drift;
 * `as` is the heading level, h1 on its own page and h2 inside the landing.
 *
 * With `billing`, the prices are Paddle's own formatted totals for the
 * visitor's country, shown as returned. Without it, or until it answers,
 * they are USD display strings: Paddle charges what its price ids say.
 *
 * `configured` is billingConfigured(), decided on the server. Off, the
 * Member button reads "Coming soon". `plan` is the signed-in account's plan,
 * so a Member is told so instead of being sold what they have, and shown no
 * promotion either.
 *
 * `promotion` is the Paddle discount to advertise (the site-wide one, or the
 * one a ?code= link names), `invalidCode` that the link's code was no good.
 * Each interval it covers shows the old price struck through, the new one,
 * the code and how long it lasts, then what the plan costs after.
 */
export function PricingPlans({
  signedIn,
  configured,
  plan,
  billing,
  promotion = null,
  invalidCode = false,
  canManageBilling = false,
  as: Heading = 'h2',
}: {
  signedIn: boolean
  configured: boolean
  plan?: Plan
  billing?: Billing
  promotion?: Promotion | null
  invalidCode?: boolean
  /** True when this account has a Paddle subscription to manage (an admin's Member plan has none). */
  canManageBilling?: boolean
  as?: 'h1' | 'h2'
}) {
  const t = useTranslations('pricing')
  const member = plan === 'member'
  const promo = member ? null : promotion
  // A promotion for one interval only: open the switch where it is.
  const promoted = promo?.appliesTo.length === 1 ? promo.appliesTo[0] : undefined
  const [interval, setBilling] = useState<Interval>(billing?.autoCheckout ?? promoted ?? 'monthly')
  const [totals, setTotals] = useState<Record<Interval, PricePair> | null>(null)
  const [refused, setRefused] = useState(false)
  // With billing on, Paddle's figures are the only ones a visitor is shown: until they arrive, no price and no offer.
  const pricing = Boolean(billing) && !totals && !refused
  const yearly = interval === 'yearly'
  const offer = pricing ? null : offerFor(promo, totals, interval)
  const shownTotal = totals?.[interval].total ?? (pricing ? null : LIST_PRICE[interval])
  const linkCode = promo?.source === 'link' ? promo.code : undefined

  useEffect(() => {
    if (!billing) return
    let live = true
    previewPrices(billing.config, billing.country, promo ? { id: promo.id, intervals: promo.appliesTo } : undefined).then(
      (next) => live && setTotals(next),
      () => setRefused(true), // the USD fallback stays; checkout still charges the real price
    )
    return () => {
      live = false
    }
  }, [billing, promo])

  return (
    <div className="pp">
      <Heading id="pricing-title" className="pg-title">
        {t('title')}
      </Heading>
      <p className="pg-lead">{t('lead')}</p>
      {invalidCode && !member ? <p className="pp-flag">{t('invalidCode')}</p> : null}

      <fieldset className="pp-switch">
        <legend className="sr-only">{t('billing')}</legend>
        {(['monthly', 'yearly'] as const).map((value) => (
          <label key={value}>
            <input
              type="radio"
              name="pricing-interval"
              value={value}
              checked={interval === value}
              onChange={() => setBilling(value)}
            />
            <span>{value === 'monthly' ? t('monthly') : t('yearly')}</span>
          </label>
        ))}
      </fieldset>

      <div className="pp-grid">
        <section aria-labelledby="plan-free" className="pp-card">
          <h3 id="plan-free">{t('free.name')}</h3>
          <p className="pp-price tnum">$0</p>
          <p className="pp-sub">{t('free.always')}</p>
          <PlanList items={FREE.map((id) => t(`free.items.${id}`))} />
          <Link href={signedIn ? '/library' : '/signin'} className="lp-btn ink pp-act">
            {t('free.start')}
          </Link>
        </section>

        <section aria-labelledby="plan-member" className="pp-card feat">
          {configured ? null : <span className="pp-soon">{t('comingSoon')}</span>}
          <h3 id="plan-member">{t('member.name')}</h3>
          <div aria-live="polite" aria-atomic="true">
            <p className="pp-price">
              {offer?.discounted ? (
                <s className="pp-was tnum">
                  <span className="sr-only">{t('member.was')}</span>
                  {offer.plain}
                </s>
              ) : null}
              <span className="tnum">
                {offer?.discounted ? <span className="sr-only">{t('member.now')}</span> : null}
                {offer?.discounted ?? shownTotal ?? '…'}
              </span>
              <small>{yearly ? t('member.perYear') : t('member.perMonth')}</small>
            </p>
            <p className="pp-sub">{yearly ? t('member.billedYearly') : null}</p>
            {promo && offer ? <PromotionNotes promo={promo} interval={interval} offer={offer} /> : null}
          </div>
          <PlanList items={MEMBER.map((id) => t(`member.items.${id}`))} />
          <MemberAction
            signedIn={signedIn}
            configured={configured}
            plan={plan}
            interval={interval}
            billing={billing}
            canManageBilling={canManageBilling}
            linkCode={linkCode}
            discountCodeFor={(which) => (offerFor(promo, totals, which) ? promo?.code : undefined)}
          />
        </section>
      </div>

      <p className="pg-note">
        {totals || pricing ? null : `${t('note.usd')} `}{t('note.terms')}{' '}
        <Link href="/refunds" className="pp-link">
          {t('note.refunds')}
        </Link>
      </p>
    </div>
  )
}

/** The code, how long it lasts, and what the plan costs once it stops. */
function PromotionNotes({
  promo,
  interval,
  offer,
}: {
  promo: Promotion
  interval: Interval
  offer: { plain: string; discounted: string | null }
}) {
  const t = useTranslations('pricing.promo')
  const locale = useLocale()
  const unit = interval === 'yearly' ? 'year' : 'month'
  const forever = promo.recur && promo.maxIntervals === null
  // A discount that never stops has no "then": the plan renews at the discounted price.
  const figure = forever ? offer.discounted : offer.plain
  return (
    <div className="pp-notes">
      <p>
        {promo.type === 'percentage' || !promo.currencyCode
          ? t('labelPercent', { code: promo.code, percent: Number(promo.amount) })
          : t('labelFlat', { code: promo.code, amount: formatMoney(promo.amount, promo.currencyCode, locale) })}
      </p>
      <p>
        {!promo.recur
          ? t('appliesFirstPayment')
          : promo.maxIntervals === null
            ? t('appliesForever')
            : t(`appliesFirst.${unit}`, { count: promo.maxIntervals })}
      </p>
      <p>
        {figure
          ? t.rich(`${forever ? 'renewsAt' : 'then'}.${unit}`, { price: figure, b: (c) => <span className="tnum">{c}</span> })
          : t('renewsDiscounted')}
      </p>
    </div>
  )
}

function PlanList({ items }: { items: string[] }) {
  return (
    <ul className="pp-list">
      {items.map((item) => (
        <li key={item}>
          <Check aria-hidden />
          <span>{item}</span>
        </li>
      ))}
    </ul>
  )
}

/** Not a button that does nothing: until it can act it is plainly not one. */
const INERT = 'lp-btn pp-act pp-inert'

function MemberAction({
  signedIn,
  configured,
  plan,
  interval,
  billing,
  canManageBilling,
  linkCode,
  discountCodeFor,
}: {
  signedIn: boolean
  configured: boolean
  plan?: Plan
  interval: Interval
  billing?: Billing
  canManageBilling: boolean
  /** The code a ?code= link carried, kept through sign-in. */
  linkCode?: string
  /** The code to apply at checkout for an interval, if its promotion is on show. */
  discountCodeFor: (interval: Interval) => string | undefined
}) {
  const t = useTranslations('pricing')
  const [failed, setFailed] = useState(false)
  const autoOpened = useRef(false)
  const user = billing?.user

  const open = () => {
    if (!billing || !user) return
    setFailed(false)
    openCheckout(billing.config, interval, user, discountCodeFor(interval)).catch(() => setFailed(true))
  }

  // Someone who already holds Member has nothing to buy: a second checkout would be a second subscription.
  const alreadyMember = signedIn && plan === 'member'

  // Coming back from sign-in with ?checkout=<interval>: pick up where they left off.
  useEffect(() => {
    if (alreadyMember || !billing?.autoCheckout || !user || autoOpened.current) return
    autoOpened.current = true
    openCheckout(billing.config, billing.autoCheckout, user, discountCodeFor(billing.autoCheckout)).catch(() => setFailed(true))
    // Once, on arrival: later changes to the shown promotion must not reopen the checkout.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [billing, user, alreadyMember])

  if (alreadyMember) {
    return (
      <>
        {/* They clicked "Become a member" while signed out and signed in to an account that already is one. */}
        {billing?.autoCheckout ? (
          <p role="status" className="pp-flag">
            {t('alreadyMember')}
          </p>
        ) : null}
        {canManageBilling ? <ManageBilling /> : <p className={INERT}>{t('yourPlan')}</p>}
      </>
    )
  }
  if (!configured) {
    return (
      <button type="button" aria-disabled="true" className={INERT}>
        {t('comingSoon')}
      </button>
    )
  }
  if (!signedIn) {
    return (
      <Link
        href={signInHref(`/pricing?checkout=${interval}${linkCode ? `&code=${encodeURIComponent(linkCode)}` : ''}`)}
        className="lp-btn ink pp-act"
      >
        {t('member.become')}
      </Link>
    )
  }
  if (!billing) {
    return (
      <button type="button" aria-disabled="true" className={INERT}>
        {t('comingSoon')}
      </button>
    )
  }
  return (
    <>
      <button
        type="button"
        onClick={open}
        className="lp-btn ink pp-act"
      >
        {t('member.become')}
      </button>
      {failed ? (
        <p role="alert" className="pp-flag">
          {t('checkoutFailed')}
        </p>
      ) : null}
    </>
  )
}

/**
 * The account page holds the plan, card, payments and cancel. A plain anchor,
 * not Link: /pricing is served without cross-origin isolation so Paddle.js
 * can load, and the account page is not.
 */
function ManageBilling() {
  const t = useTranslations('pricing')
  return (
    <a href="/account" className="lp-btn ink pp-act">
      {t('manageBilling')}
    </a>
  )
}
