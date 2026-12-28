import Link from 'next/link'
import { BookOpen } from 'lucide-react'
import { useTranslations } from 'next-intl'

/**
 * The last thing a reader who scrolled the whole page meets, so it asks
 * once and asks plainly. There is deliberately no price claim (the hero and
 * the FAQ say there is a free plan and Member is $6 a month) and no privacy claim
 * here - the book's text is stored on the server, so "private" would
 * overstate it.
 */
export function LandingFooterCta() {
  const t = useTranslations('landing')
  return (
    <section aria-labelledby="footer-cta-title" className="border-t border-rule bg-ground py-20 text-center">
      <div className="mx-auto max-w-3xl px-5 sm:px-8">
        <h2
          id="footer-cta-title"
          className="font-band text-3xl font-semibold tracking-tight text-ink sm:text-4xl"
        >
          {t('footerCta.title')}
        </h2>
        <p className="mt-4 text-[17px] leading-relaxed text-ink-soft">
          {t('footerCta.lead')}
        </p>
        <div className="mt-8">
          <Link
            href="/signin"
            className="inline-flex items-center gap-2 rounded-sm bg-ink px-8 py-3.5 font-band text-base font-semibold text-ground shadow-sm transition-opacity hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
          >
            <BookOpen aria-hidden className="h-5 w-5" />
            {t('footerCta.start')}
          </Link>
        </div>
      </div>
    </section>
  )
}
