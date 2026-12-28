import Link from 'next/link'
import { Check } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { MemberCard, type LandingBilling } from './MemberCard'

const List = ({ items }: { items: string[] }) => (
  <ul>{items.map((f) => <li key={f}><Check aria-hidden />{f}</li>)}</ul>
)

/*
 * Two plans: Free, and Member at Paddle's price for the visitor (the USD list
 * price, $6 a month or $60 a year, when Paddle is off or refuses).
 * While billing is not switched on, the paid buttons read "Coming
 * soon" and go nowhere, exactly as /pricing does. Member is bound in cloth,
 * the one coloured surface on the page, as it is on /pricing.
 */
export function Pricing({ configured, billing }: { configured: boolean; billing?: LandingBilling }) {
  const t = useTranslations('landing')
  const FREE = [t('v5.pricing.free.f1'), t('v5.pricing.free.f2'), t('v5.pricing.free.f3'), t('v5.pricing.free.f4')]
  const MEMBER = [t('v5.pricing.member.f1'), t('v5.pricing.member.f2'), t('v5.pricing.member.f3'), t('v5.pricing.member.f4')]
  return (
    <section id="pricing" className="sec" aria-labelledby="pricing-h">
      <div className="wrap">
        <div className="sec-head" data-rise>
          <h2 id="pricing-h">{t('v5.pricing.title')}</h2>
          <p>{t('v5.pricing.lead')}</p>
        </div>
        <div className="plans">
          <div className="plan" data-rise>
            <h3>{t('v5.pricing.free.title')}</h3>
            <p className="plan-price">{t('v5.pricing.free.price')}</p>
            <p className="plan-sub">{t('v5.pricing.free.sub')}</p>
            <List items={FREE} />
            <Link href="/signin" className="glass press plan-btn">{t('v5.pricing.free.start')}</Link>
          </div>
          <MemberCard items={MEMBER} configured={configured} billing={billing} />
        </div>
        <p className="plan-fine" data-rise>{t.rich('v5.pricing.fine', { link: (c) => <Link href="/refunds">{c}</Link> })}</p>
      </div>
    </section>
  )
}
