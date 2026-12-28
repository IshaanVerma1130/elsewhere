'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useLocale, useTranslations } from 'next-intl'
import { Sheet } from '@/components/chrome/Sheet'
import { formatMoney } from '@/lib/billing/money'
import { formatUtcDate } from '@/lib/billing/format-date'
import { PRIMARY, SECONDARY } from './buttons'

type Preview = {
  to: 'month' | 'year'
  chargeNow: { total: string; currencyCode: string } | null
  result: { action: 'charge' | 'credit'; amount: string; currencyCode: string }
  nextBilledAt: string | null
}

/**
 * Moves a member between monthly and yearly. Nothing is worked out here: the
 * sheet shows Paddle's own preview (what is charged today, or credited, and
 * when the new plan next bills) before the member confirms, and the plan on
 * the page changes only when Paddle's webhook has updated our row, so after
 * the switch the page is refreshed until it reads the new interval.
 */
export function ChangePlan({ interval }: { interval: 'month' | 'year' }) {
  const t = useTranslations('account.changePlan')
  const locale = useLocale()
  const date = (iso: string) => formatUtcDate(iso, locale, { day: 'numeric', month: 'long', year: 'numeric' })
  const money = (amount: string, currency: string) => formatMoney(amount, currency, locale)
  const router = useRouter()
  const to = interval === 'year' ? 'month' : 'year'
  // The sheet keeps the plan it was opened for: once Paddle's webhook lands the page re-renders
  // with the new interval, and `to` flips back to the OTHER plan while the sheet is still open.
  const [target, setTarget] = useState(to)
  const [open, setOpen] = useState(false)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [state, setState] = useState<'idle' | 'loading' | 'switching' | 'failed' | 'done'>('idle')
  const [message, setMessage] = useState(() => t('failed'))
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])

  // Our row changes on Paddle's webhook, which can trail the answer: look again a few times.
  const refreshUntilChanged = (attempt = 0) => {
    router.refresh()
    if (attempt < 5) timer.current = setTimeout(() => refreshUntilChanged(attempt + 1), 2_000)
  }

  const show = async () => {
    setTarget(to)
    setOpen(true)
    setPreview(null)
    setState('loading')
    try {
      const res = await fetch('/api/billing/plan', { cache: 'no-store' })
      const body = (await res.json().catch(() => null)) as (Preview & { error?: string }) | null
      if (!res.ok || !body) {
        setMessage(body?.error ?? t('failed'))
        setState('failed')
        return
      }
      setPreview(body)
      setState('idle')
    } catch {
      setMessage(t('failed'))
      setState('failed')
    }
  }

  const confirm = async () => {
    setState('switching')
    try {
      const res = await fetch('/api/billing/plan', { method: 'POST' })
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null
        setMessage(body?.error ?? t('switchFailed'))
        setState('failed')
        return
      }
      setState('done')
      refreshUntilChanged()
    } catch {
      setMessage(t('confirmFailed'))
      setState('failed')
    }
  }

  const result = preview?.result
  // Paddle sends an immediate transaction of $0 when the credit covers the new plan; that is a credit, not a charge.
  const charged = preview?.chargeNow && Number(preview.chargeNow.total) > 0 ? preview.chargeNow : null
  return (
    <div>
      <p className="mb-4 max-w-[52ch] font-text text-[0.9375rem] leading-relaxed text-ink-soft">
        {interval === 'year' ? t('introYearly') : t('introMonthly')}
      </p>
      <button type="button" onClick={show} className={SECONDARY}>
        {to === 'year' ? t('switchToYearly') : t('switchToMonthly')}
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title={target === 'year' ? t('titleYearly') : t('titleMonthly')}>
        <div className="space-y-3 font-text text-[0.9375rem] leading-relaxed text-ink">
          {state === 'loading' ? <p className="text-ink-soft">{t('loading')}</p> : null}
          {state === 'done' ? (
            <p>{t('done', { plan: target })}</p>
          ) : null}
          {preview && result && state !== 'done' ? (
            <>
              <p className="font-semibold">
                {charged
                  ? t('charged', { amount: money(charged.total, charged.currencyCode) })
                  : result.action === 'credit'
                    ? t('credited', { amount: money(result.amount, result.currencyCode) })
                    : t('nothingCharged')}
              </p>
              <p className="text-ink-soft">
                {t('unusedCredited')}
                {!charged && result.action === 'credit' ? ` ${t('creditNote')}` : ''}
                {preview.nextBilledAt ? ` ${t('nextBills', { plan: target, date: date(preview.nextBilledAt) })}` : ''}
              </p>
              <p className="text-ink-soft">{t('limitsUnchanged')}</p>
            </>
          ) : null}
        </div>
        {state === 'failed' ? (
          <p role="alert" className="mt-3 font-text text-[0.8125rem] text-ink-soft">
            {message}
          </p>
        ) : null}
        <div className="mt-6 flex flex-wrap gap-2 border-t border-rule pt-4">
          {state !== 'done' ? (
            <button type="button" onClick={confirm} disabled={!preview || state === 'switching'} className={PRIMARY}>
              {state === 'switching' ? t('switching') : target === 'year' ? t('switchToYearly') : t('switchToMonthly')}
            </button>
          ) : null}
          <button type="button" onClick={() => setOpen(false)} className={SECONDARY}>
            {state === 'done' ? t('close') : t('notNow')}
          </button>
        </div>
      </Sheet>
    </div>
  )
}
