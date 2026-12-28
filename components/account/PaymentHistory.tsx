import { useLocale, useTranslations } from 'next-intl'
import type { PaymentRow } from '@/lib/billing/paddle-api'
import { formatUtcDate } from '@/lib/billing/format-date'
import { formatMoney } from '@/lib/billing/money'
import { LINK } from './buttons'

const STATUS: Record<string, string> = { completed: 'paid', billed: 'due', past_due: 'failed' }

/** The last payments, newest first, each with its invoice. */
export function PaymentHistory({ payments }: { payments: PaymentRow[] }) {
  const t = useTranslations('account')
  const locale = useLocale()
  const date = (iso: string) => formatUtcDate(iso, locale, { day: 'numeric', month: 'short', year: 'numeric' })
  if (payments.length === 0) {
    return <p className="font-text text-[0.9375rem] text-ink-soft">{t('payments.empty')}</p>
  }
  return (
    <ul className="divide-y divide-rule border-y border-rule">
      {payments.map((p) => (
        <li key={p.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3 font-text text-[0.9375rem]">
          <span className="text-ink">
            {p.billedAt ? date(p.billedAt) : t('payments.pending')} <span className="text-ink-soft">· {p.description}</span>
          </span>
          <span className="flex items-baseline gap-4">
            <span className="font-band tnum text-ink">{formatMoney(p.total, p.currencyCode, locale)}</span>
            <span className="text-ink-soft">{STATUS[p.status] ? t(`payments.status.${STATUS[p.status]}`) : p.status}</span>
            {/* A plain anchor: it answers with a redirect to Paddle's PDF. A failed or cancelled payment has no invoice. */}
            {p.status === 'completed' || p.status === 'billed' ? (
              <a href={`/api/billing/invoices/${p.id}`} target="_blank" rel="noopener" className={LINK}>
                {t('payments.invoice')}
              </a>
            ) : null}
          </span>
        </li>
      ))}
    </ul>
  )
}
