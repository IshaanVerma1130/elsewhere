'use client'

import Link from 'next/link'
import { Check } from 'lucide-react'
import { useEffect, useState, type CSSProperties } from 'react'
import { useTranslations } from 'next-intl'
import { signInHref } from '@/lib/nav/sign-in'
import { previewPrices, type Interval, type PaddleClientConfig, type PricePair } from '@/lib/billing/checkout-client'
import { LIST_PRICE } from '@/lib/billing/money'

/** What the page hands over when billing is on: the public Paddle config and the visitor's country. */
export interface LandingBilling {
  config: PaddleClientConfig
  country?: string
}

/**
 * The Member card, with its billing switch. The switch is one capsule split by
 * a slanted rule: the chosen side is lit, the other dark, and the lit shape
 * slides across the slant. The two choices are plain buttons (aria-pressed),
 * so the choice is said in words as well as in colour.
 *
 * With billing on, the prices are Paddle's own totals for the visitor's
 * country, as /pricing shows them, so a visitor is never quoted a figure
 * they will not be charged. Until Paddle answers no figure is shown (the
 * visitor would read the USD one, then a different one replace it); if it
 * refuses, the USD list price stays. The FAQ and the page's structured data
 * quote the USD list price as text.
 */
export function MemberCard({ items, configured, billing }: { items: string[]; configured: boolean; billing?: LandingBilling }) {
  const t = useTranslations('landing')
  const [interval, setInterval] = useState<Interval>('monthly')
  const [totals, setTotals] = useState<Record<Interval, PricePair> | null>(null)
  const [refused, setRefused] = useState(false)
  const yearly = interval === 'yearly'
  const pricing = Boolean(billing) && !totals && !refused

  useEffect(() => {
    if (!billing) return
    let live = true
    previewPrices(billing.config, billing.country).then(
      (next) => live && setTotals(next),
      () => setRefused(true),
    )
    return () => {
      live = false
    }
  }, [billing])

  const figure = (which: Interval) => totals?.[which].total ?? (pricing ? '…' : LIST_PRICE[which])
  const other = figure(yearly ? 'monthly' : 'yearly')
  return (
    <div className="plan plan-member" data-rise style={{ '--d': '110ms' } as CSSProperties}>
      <div className="plan-switch" role="group" aria-label={t('v5.member.billingPeriod')} data-on={interval}>
        <button type="button" aria-pressed={!yearly} onClick={() => setInterval('monthly')}>{t('v5.member.monthly')}</button>
        <button type="button" aria-pressed={yearly} onClick={() => setInterval('yearly')}>{t('v5.member.yearly')}</button>
      </div>
      <h3>{t('v5.member.title')}</h3>
      <p className="plan-price">
        {t.rich(yearly ? 'v5.member.priceYearly' : 'v5.member.priceMonthly', { price: figure(interval), small: (c) => <small>{c}</small> })}
      </p>
      <p className="plan-sub">{pricing ? '\u00a0' : t(yearly ? 'v5.member.subYearly' : 'v5.member.subMonthly', { price: other })}</p>
      <ul>
        {items.map((f) => <li key={f}><Check aria-hidden />{f}</li>)}
      </ul>
      {configured ? (
        <Link href={signInHref(`/pricing?checkout=${interval}`)} className="plan-veil press">
          {yearly ? t('v5.member.payYearly') : t('v5.member.payMonthly')}
        </Link>
      ) : (
        <span className="plan-veil soon" aria-disabled="true">{t('v5.member.comingSoon')}</span>
      )}
    </div>
  )
}
