import { useTranslations } from 'next-intl'
import { PortalButton } from '@/components/account/PortalButton'

/**
 * Said while Paddle is retrying a failed renewal. A past-due account is on
 * the Free limits already (only active and trialing grant Member), so the
 * words say that, say that nothing is removed while Paddle retries, and put
 * the fix, the card form, in the same place. It has no dismiss: it goes when
 * the payment is collected.
 */
export function PaymentFailedBanner() {
  const t = useTranslations('billing')
  return (
    <div role="status" className="m-rise mb-6 flex flex-col gap-3 rounded-control border border-rule bg-ground-sunk px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
      <p className="min-w-0 font-text text-[0.9375rem] leading-relaxed text-ink">
        {t('paymentFailed.message')}
      </p>
      <div className="shrink-0">
        <PortalButton action="update_payment_method">{t('paymentFailed.updateCard')}</PortalButton>
      </div>
    </div>
  )
}
