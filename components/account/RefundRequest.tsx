'use client'

import { useId, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Sheet } from '@/components/chrome/Sheet'
import { REFUND_REASON_MAX } from '@/lib/billing/refund-request'
import { LINK, PRIMARY, SECONDARY } from './buttons'

/**
 * Asks the operator for a refund, from inside the app. It sends a message
 * and nothing else: the refund is made by hand at Paddle, and the policy
 * stays the page that says who qualifies, so this states the two facts a
 * member needs before asking (the window, and that Member ends at once) and
 * links the rest rather than restating it.
 */
export function RefundRequest({ email }: { email: string }) {
  const t = useTranslations('account')
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'failed'>('idle')
  const [error, setError] = useState('')
  const labelId = useId()

  const send = async () => {
    setState('sending')
    try {
      const res = await fetch('/api/billing/refund-request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason }),
      })
      if (res.ok) {
        setReason('')
        setState('sent')
        return
      }
      const body = (await res.json().catch(() => null)) as { error?: string } | null
      setError(res.status === 429 ? t('refund.rateLimited') : (body?.error ?? t('refund.failed')))
      setState('failed')
    } catch {
      setError(t('refund.failed'))
      setState('failed')
    }
  }

  return (
    <div>
      <button type="button" onClick={() => setOpen(true)} className={SECONDARY}>
        {t('refund.request')}
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title={t('refund.request')}>
        {state === 'sent' ? (
          <p className="font-text text-[0.9375rem] leading-relaxed text-ink">
            {t('refund.sent', { email })}
          </p>
        ) : (
          <div className="space-y-3 font-text text-[0.9375rem] leading-relaxed text-ink">
            <p>
              {t.rich('refund.intro', {
                b: (c) => <strong>{c}</strong>,
                link: (c) => (
                  <a href="/refunds" className={LINK}>
                    {c}
                  </a>
                ),
              })}
            </p>
            <label id={labelId} htmlFor={`${labelId}-reason`} className="block text-ink-soft">
              {t('refund.reasonLabel')}
            </label>
            <textarea
              id={`${labelId}-reason`}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={REFUND_REASON_MAX}
              rows={4}
              className="w-full rounded-control border border-rule-strong bg-ground p-3 font-text text-[0.9375rem] text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
            />
            {state === 'failed' ? (
              <p role="alert" className="text-[0.8125rem] text-ink-soft">
                {error}
              </p>
            ) : null}
          </div>
        )}
        <div className="mt-6 flex flex-wrap gap-2 border-t border-rule pt-4">
          {state !== 'sent' ? (
            <button type="button" onClick={send} disabled={state === 'sending'} className={PRIMARY}>
              {state === 'sending' ? t('refund.sending') : t('refund.send')}
            </button>
          ) : null}
          <button type="button" onClick={() => setOpen(false)} className={SECONDARY}>
            {state === 'sent' ? t('refund.close') : t('refund.notNow')}
          </button>
        </div>
      </Sheet>
    </div>
  )
}
