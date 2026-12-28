import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { LandingStoreShelf } from '@/components/landing/shelf/LandingStoreShelf'

/**
 * "Thousands of free classics": the Store's live most-read row. A server
 * component, because the shelf fetches on the server; FeatureSection is a
 * client component and cannot hold that, so this section carries its own
 * h2, lines and layout in FeatureSection's spacing and type scale. There is
 * no demo loop: the shelf is the demo.
 */
export function FreeStore() {
  const t = useTranslations('landing')
  return (
    <section id="free-store" aria-labelledby="free-store-title" className="scroll-mt-14 border-t border-rule bg-ground py-16 sm:py-24">
      <div className="mx-auto max-w-6xl px-5 sm:px-8">
        <div className="max-w-2xl">
          <h2 id="free-store-title" className="font-band text-3xl font-semibold tracking-tight text-ink sm:text-4xl">
            {t('features.freeStore.title')}
          </h2>
          <div className="mt-4 text-[17px] leading-relaxed text-ink-soft">
            <p>
              {t('features.freeStore.line1')}
            </p>
            <p className="mt-3">{t('features.freeStore.line2')}</p>
          </div>
        </div>
        <div className="mt-10">
          <LandingStoreShelf />
        </div>
        <div className="mt-8">
          <Link
            href="/store"
            className="inline-flex items-center gap-2 rounded-sm bg-ink px-8 py-3.5 font-band text-base font-semibold text-ground shadow-sm transition-opacity hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
          >
            {t('features.freeStore.browse')}
          </Link>
        </div>
      </div>
    </section>
  )
}
