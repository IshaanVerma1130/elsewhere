import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { FORMAT_SLUGS } from '@/lib/landing/format-pages'

/**
 * Links to the /read pages. Nothing else on the site points at them, and a
 * crawler finds pages by following links far more readily than by the
 * sitemap, so this is how they get discovered. It also gives a visitor with
 * one particular file type a page that answers for it.
 */
export function LandingFormats() {
  const t = useTranslations('landing')
  return (
    <section aria-labelledby="formats-title" className="border-t border-rule bg-ground py-16">
      <div className="mx-auto max-w-3xl px-5 sm:px-8">
        <h2 id="formats-title" className="font-band text-2xl font-semibold tracking-tight text-ink">
          {t('formats.title')}
        </h2>
        <ul className="mt-5 grid gap-x-8 gap-y-2 sm:grid-cols-2">
          {FORMAT_SLUGS.map((slug) => (
            <li key={slug}>
              <Link
                href={`/read/${slug}`}
                className="text-[17px] text-ink underline underline-offset-4 hover:text-reading focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
              >
                {t(`formatPages.${slug}.title`)}
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}
