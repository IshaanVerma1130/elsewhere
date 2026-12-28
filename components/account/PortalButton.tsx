'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import { openBillingPortal } from '@/lib/billing/portal-client'
import { SECONDARY } from './buttons'
import { useRefreshOnPortalReturn } from './useRefreshOnPortalReturn'

/**
 * A button that opens a page of Paddle's portal in a new tab: the card
 * form, or the front page. The link is minted on the server when it is
 * clicked, so it can fail; the failure is said next to the button.
 */
export function PortalButton({ action, children }: { action: 'overview' | 'update_payment_method'; children: ReactNode }) {
  const t = useTranslations('account')
  const [state, setState] = useState<'idle' | 'opening' | 'failed'>('idle')
  useRefreshOnPortalReturn()
  // Back from Paddle, the browser may restore this page whole from its
  // back/forward cache, "Opening…" and all, with a button disabled for good.
  useEffect(() => {
    const restored = (e: PageTransitionEvent) => {
      if (e.persisted) setState('idle')
    }
    window.addEventListener('pageshow', restored)
    return () => window.removeEventListener('pageshow', restored)
  }, [])
  const go = async () => {
    setState('opening')
    try {
      await openBillingPortal(action)
      setState('idle')
    } catch {
      setState('failed')
    }
  }
  return (
    <>
      <button type="button" onClick={go} disabled={state === 'opening'} className={SECONDARY}>
        {state === 'opening' ? t('portal.opening') : children}
      </button>
      {state === 'failed' ? (
        <p role="alert" className="mt-2 font-text text-[0.8125rem] text-ink-soft">
          {t('portal.failed')}
        </p>
      ) : null}
    </>
  )
}
