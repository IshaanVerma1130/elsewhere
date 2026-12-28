import { useTranslations } from 'next-intl'

/** Gutendex is down or still importing. Nothing else in the app depends on it. */
export function StoreUnavailable({ retryHref }: { retryHref: string }) {
  const t = useTranslations('store')
  return (
    <div role="alert" className="m-fade">
      <p className="font-text text-[1.0625rem] leading-relaxed text-ink">
        {t('unavailable.message')}
      </p>
      {/* A plain link to the same URL: a fresh server render is the retry. */}
      <a
        href={retryHref}
        className="press mt-3 inline-flex h-10 items-center rounded-control border border-rule-strong px-4 font-text text-[0.9375rem] font-semibold text-ink hover:bg-ground-sunk focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
      >
        {t('unavailable.retry')}
      </a>
    </div>
  )
}
