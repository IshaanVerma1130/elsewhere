import type { Metadata } from 'next'
import { getLocale, getTranslations } from 'next-intl/server'
import { auth, requireUserIdOrRedirect } from '@/lib/auth'
import { TopBand } from '@/components/chrome/TopBand'
import { SignOutButton } from '@/components/chrome/SignOutButton'
import { AccountData } from '@/components/settings/AccountData'
import { CloudStorage } from '@/components/settings/CloudStorage'
import { Bookplate } from '@/components/account/Bookplate'
import { MeterRow } from '@/components/account/MeterRow'
import { PaymentHistory } from '@/components/account/PaymentHistory'
import { CancelMembership } from '@/components/account/CancelMembership'
import { ChangePlan } from '@/components/account/ChangePlan'
import { PortalButton } from '@/components/account/PortalButton'
import { RefundRequest } from '@/components/account/RefundRequest'
import { LINK, PRIMARY } from '@/components/account/buttons'
import { isBilling } from '@/lib/billing/paddle-webhook'
import { getBillingOverview, type BillingOverview } from '@/lib/billing/account-billing'
import { accountUsage } from '@/lib/billing/usage'
import { formatMoney } from '@/lib/billing/money'
import { cardExpired } from '@/lib/billing/card-expiry'
import { limits } from '@/lib/billing/caps'
import { formatUtcDate } from '@/lib/billing/format-date'
import type { Translator } from '@/i18n/types'
import { meters } from '@/lib/account/meters'
import { LEGAL } from '@/lib/legal'

export const dynamic = 'force-dynamic'

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('account')
  return { title: t('meta.title') }
}

const HEADING = 'mb-1.5 font-display text-[1.375rem] font-semibold leading-tight tracking-[-0.01em] text-ink'
const BODY = 'max-w-[52ch] font-text text-[0.9375rem] leading-relaxed text-ink-soft'

/** "visa" is "Visa", "american_express" is "American Express". */
const brand = (type: string) => type.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())

/** One sentence on where the membership stands, from our row and, for the renewal, Paddle's figure. */
function standing(o: BillingOverview, t: Translator, locale: string): string {
  const date = (iso: string) => formatUtcDate(iso, locale, { day: 'numeric', month: 'long', year: 'numeric' })
  if (o.status === null) {
    return o.plan === 'member' ? t('standing.memberLimits') : t('standing.free')
  }
  if (o.endsOn) return t('standing.endsOn', { date: date(o.endsOn) })
  if (o.status === 'past_due') return t('standing.pastDue')
  if (o.status === 'paused') return t('standing.paused', { email: LEGAL.email })
  if (o.status === 'canceled') {
    if (o.plan === 'member') {
      return o.endedOn ? t('standing.subscriptionEndedOn', { date: date(o.endedOn) }) : t('standing.subscriptionEnded')
    }
    return o.endedOn ? t('standing.membershipEndedOn', { date: date(o.endedOn) }) : t('standing.membershipEnded')
  }
  if (!o.renewsOn) return t('standing.active')
  return o.nextCharge
    ? t('standing.renewsFor', { date: date(o.renewsOn), amount: formatMoney(o.nextCharge.total, o.nextCharge.currencyCode, locale) })
    : t('standing.renews', { date: date(o.renewsOn) })
}

export default async function AccountPage() {
  const userId = await requireUserIdOrRedirect()
  const t = await getTranslations('account')
  const locale = await getLocale()
  const [overview, usage, session] = await Promise.all([getBillingOverview(userId), accountUsage(userId), auth()])
  const { status } = overview
  const user = session?.user
  const name = user?.name?.trim() || null
  const email = user?.email ?? ''
  const live = status === 'active' || status === 'trialing' || status === 'past_due'
  const every = overview.interval === 'year' ? 'year' : 'month'
  // A paused membership says so in the heading, with the interval it will resume on.
  const label =
    status === 'paused'
      ? overview.plan === 'free' ? t('heading.freePaused', { interval: every }) : t('heading.memberPaused', { interval: every })
      : overview.plan === 'free' ? t('heading.free') : status === null || status === 'canceled' ? t('heading.member') : t('heading.memberInterval', { interval: every })
  const meterRows = meters(usage, await getTranslations('account.meters'))
  const caps = limits()
  const freeLimits = t('freeLimits', {
    books: caps.books,
    hours: Math.round((caps.narrationMsPerMonth / 3_600_000) * 10) / 10,
    gb: Math.round((caps.cloudAudioBytes / 1_073_741_824) * 10) / 10,
  })
  // Not while Paddle is retrying a payment or the subscription is paused: a new checkout would make a second subscription.
  const canBuy = usage.billingConfigured && overview.plan !== 'member' && status !== 'past_due' && status !== 'paused'

  return (
    <>
      <TopBand title={t('page.title')} wide />
      <main className="mx-auto max-w-[96rem] px-5 pb-24 pt-10 sm:px-10">
        <div className="m-panel max-w-2xl">
          {/* Whose account this is, as the menu's header says it. */}
          <div className="mb-10 flex items-center gap-3">
            <Bookplate userId={userId} name={name} email={email} size={44} />
            <div className="min-w-0">
              <p className="truncate font-text text-[0.9375rem] font-semibold leading-tight text-ink">{name || email}</p>
              {name ? <p className="truncate font-text text-[0.8125rem] leading-tight text-ink-soft">{email}</p> : null}
            </div>
          </div>

          <section className="mb-10">
            <h2 className={HEADING}>{label}</h2>
            <p className={`${BODY} mb-5`}>{standing(overview, t, locale)}</p>
            <dl className="flex max-w-sm flex-col gap-3">
              {meterRows.map((m) => (
                <MeterRow key={m.label} meter={m} />
              ))}
            </dl>
            {canBuy ? (
              <div className="mt-5">
                <p className={`${BODY} mb-4`}>
                  {t('upsell')}
                </p>
                {/* A plain anchor: /pricing is served without cross-origin isolation so Paddle.js can load. */}
                <a href="/pricing" className={PRIMARY}>
                  {status === null ? t('become') : t('becomeAgain')}
                </a>
              </div>
            ) : null}
          </section>

          {status !== null ? (
            <>
              <section className="mb-10">
                <h2 className={HEADING}>{t('paymentMethod.title')}</h2>
                {overview.paddleOk ? (
                  <>
                    <p className={`${BODY} mb-4`}>
                      {overview.card
                        ? `${t(cardExpired(overview.card, new Date()) ? 'paymentMethod.cardExpired' : 'paymentMethod.card', {
                            brand: brand(overview.card.brand),
                            last4: overview.card.last4,
                            expiry: `${String(overview.card.expiryMonth).padStart(2, '0')}/${String(overview.card.expiryYear).slice(-2)}`,
                          })}${cardExpired(overview.card, new Date()) && live ? ` ${t('paymentMethod.updateHint')}` : ''}`
                        : t('paymentMethod.none')}
                    </p>
                    {live ? <PortalButton action="update_payment_method">{t('paymentMethod.update')}</PortalButton> : null}
                  </>
                ) : (
                  <p className={BODY}>{t('paymentMethod.loadFailed')}</p>
                )}
              </section>

              {overview.paddleOk ? (
                <section className="mb-10">
                  <h2 className={HEADING}>{t('payments.title')}</h2>
                  <p className={`${BODY} mb-4`}>
                    {t.rich('payments.intro', {
                      email: LEGAL.email,
                      mail: (c) => (
                        <a href={`mailto:${LEGAL.email}`} className={LINK}>
                          {c}
                        </a>
                      ),
                      support: (c) => (
                        <a href="/support" className={LINK}>
                          {c}
                        </a>
                      ),
                      refunds: (c) => (
                        <a href="/refunds" className={LINK}>
                          {c}
                        </a>
                      ),
                    })}
                  </p>
                  <PaymentHistory payments={overview.payments} />
                  {overview.payments.length > 0 && email ? (
                    <div className="mt-4">
                      <RefundRequest email={email} />
                    </div>
                  ) : null}
                </section>
              ) : null}

              {/* Paddle cannot change a subscription that is past due, paused or ending, so the switch shows only for a plain active one. */}
              {status === 'active' && !overview.endsOn && overview.interval ? (
                <section className="mb-10">
                  <h2 className={HEADING}>{t('billing.title')}</h2>
                  <ChangePlan interval={overview.interval} />
                </section>
              ) : null}

              {live ? (
                <section className="mb-10 border-t border-rule pt-6">
                  <h2 className={HEADING}>{t('cancel.heading')}</h2>
                  <CancelMembership scheduledCancel={Boolean(overview.endsOn)} until={overview.endsOn ?? overview.renewsOn} freeLimits={freeLimits} />
                </section>
              ) : null}
            </>
          ) : null}

          <CloudStorage />

          {/* Ruled off from the billing above: these are about the account
              itself, not what it pays for. The membership warning in the
              delete section shows for the same rows deleteAccount cancels. */}
          <div className="mt-10 border-t border-rule pt-6">
            <AccountData email={user?.email ?? null} member={isBilling(status)} />
          </div>

          <section className="mt-10 border-t border-rule pt-6">
            <h2 className={HEADING}>{t('session.title')}</h2>
            <p className={`${BODY} mb-4`}>
              {t('session.body')}
            </p>
            <SignOutButton labelled />
          </section>
        </div>
      </main>
    </>
  )
}
