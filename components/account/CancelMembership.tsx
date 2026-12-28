'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useLocale, useTranslations } from 'next-intl'
import { Sheet } from '@/components/chrome/Sheet'
import { openBillingPortal } from '@/lib/billing/portal-client'
import { formatUtcDate } from '@/lib/billing/format-date'
import { PRIMARY, SECONDARY } from './buttons'
import { useRefreshOnPortalReturn } from './useRefreshOnPortalReturn'

/**
 * The end of a membership, said before it happens. With no cancel scheduled
 * it offers one and, before handing over to Paddle's cancel form, states what
 * the account becomes; with one scheduled it says when it ends and offers to
 * keep it. Paddle does the cancelling, so its retention offer still shows;
 * the one change made here is taking a scheduled cancel back. Paddle's portal
 * cannot send the member back, so it opens in a new tab and this page
 * refreshes when they return to it.
 */
export function CancelMembership({
  scheduledCancel,
  until,
  freeLimits,
}: {
  scheduledCancel: boolean
  /** ISO. When the paid period ends: the day Member stops. */
  until: string | null
  /** The Free allowance in words, e.g. "5 books, 20 hours of narration a month and 1 GB of cloud audio". */
  freeLimits: string
}) {
  const t = useTranslations('account.cancel')
  const locale = useLocale()
  const date = (iso: string) => formatUtcDate(iso, locale, { day: 'numeric', month: 'long', year: 'numeric' })
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [state, setState] = useState<'idle' | 'busy' | 'failed' | 'opened'>('idle')
  useRefreshOnPortalReturn()
  // Back from Paddle's cancel form out of the back/forward cache.
  useEffect(() => {
    const restored = (e: PageTransitionEvent) => {
      if (e.persisted) setState('idle')
    }
    window.addEventListener('pageshow', restored)
    return () => window.removeEventListener('pageshow', restored)
  }, [])

  const keep = async () => {
    setState('busy')
    try {
      const res = await fetch('/api/billing/resume', { method: 'POST' })
      if (!res.ok) throw new Error('resume refused')
      setState('idle')
      router.refresh()
    } catch {
      setState('failed')
    }
  }
  const goCancel = async () => {
    setState('busy')
    try {
      await openBillingPortal('cancel')
      setState('opened')
    } catch {
      setState('failed')
    }
  }

  if (scheduledCancel) {
    return (
      <div>
        <p className="mb-4 max-w-[52ch] font-text text-[0.9375rem] leading-relaxed text-ink-soft">
          {until ? t('endsOn', { date: date(until) }) : t('endsOnLastDay')}
        </p>
        <button type="button" onClick={keep} disabled={state === 'busy'} className={PRIMARY}>
          {state === 'busy' ? t('keeping') : t('keep')}
        </button>
        {state === 'failed' ? (
          <p role="alert" className="mt-2 font-text text-[0.8125rem] text-ink-soft">
            {t('keepFailed')}
          </p>
        ) : null}
      </div>
    )
  }

  return (
    <div>
      <p className="mb-4 max-w-[52ch] font-text text-[0.9375rem] leading-relaxed text-ink-soft">
        {t('intro')}
      </p>
      <button type="button" onClick={() => setOpen(true)} className={SECONDARY}>
        {t('cancel')}
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title={t('title')}>
        <div className="space-y-3 font-text text-[0.9375rem] leading-relaxed text-ink">
          <p className="font-semibold">
            {until ? t('keepUntil', { date: date(until) }) : t('keepUntilEnd')}
          </p>
          <p className="text-ink-soft">
            {t('afterwards', { limits: freeLimits })}
          </p>
          <p className="text-ink-soft">{t('export')}</p>
          <p className="text-ink-soft">
            {state === 'opened' ? t('paddleOpen') : t('paddleOpens')}
          </p>
        </div>
        <div className="mt-6 flex flex-wrap gap-2 border-t border-rule pt-4">
          <button type="button" onClick={() => setOpen(false)} className={PRIMARY}>
            {t('keep')}
          </button>
          <button type="button" onClick={goCancel} disabled={state === 'busy'} className={SECONDARY}>
            {state === 'busy' ? t('opening') : t('continue')}
          </button>
        </div>
        {state === 'failed' ? (
          <p role="alert" className="mt-2 font-text text-[0.8125rem] text-ink-soft">
            {t('openFailed')}
          </p>
        ) : null}
      </Sheet>
    </div>
  )
}
