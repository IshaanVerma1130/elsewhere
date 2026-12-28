import type { Metadata } from 'next'
import Link from 'next/link'
import { getTranslations } from 'next-intl/server'
import { currentUserId } from '@/lib/auth'
import { SHELF_COLLECTIONS } from '@/lib/store/shelves'
import { DEFAULT_QUERY, storeQueryString } from '@/lib/gutenberg/store-query'
import { breadcrumbSchema } from '@/lib/site/breadcrumbs'
import { BRAND } from '@/lib/brand'
import { TopBand } from '@/components/chrome/TopBand'
import { GutenbergNotice } from '@/components/store/GutenbergNotice'
import { StoreNav } from '@/components/store/StoreNav'

export const dynamic = 'force-dynamic'

const LINK =
  'underline decoration-rule-strong underline-offset-4 hover:decoration-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]'

/** A shelf opens as a Store search for that topic, in every language: a shelf is Gutenberg's, not an English filter. */
const shelfHref = (shelf: string) => `/store?${storeQueryString({ ...DEFAULT_QUERY, subject: shelf })}`

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('store')
  const title = t('readingLists.title')
  const description = t('readingLists.description')
  return {
    title,
    description,
    alternates: { canonical: '/store/shelves' },
    openGraph: { title: `${title} · ${BRAND.name}`, description, type: 'website' },
  }
}

export default async function StoreShelvesPage() {
  const t = await getTranslations('store')
  const userId = await currentUserId()
  const crumbs = JSON.stringify(
    breadcrumbSchema([{ name: 'Store', path: '/store' }, { name: t('readingLists.title') }]),
  ).replace(/</g, '\\u003c')
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: crumbs }} />
      <TopBand title={t('readingLists.title')} eyebrow={t('page.title')} wide>
        <StoreNav signedIn={userId !== null} returnTo="/store/shelves" />
      </TopBand>
      <main className="mx-auto max-w-[80rem] px-5 pb-24 pt-10 sm:px-10">
        <GutenbergNotice />
        <div className="max-w-[44rem]">
          <h2 className="font-display text-[clamp(2rem,1.5rem+2vw,3.25rem)] font-semibold leading-[1.08] tracking-[-0.02em] text-ink">
            {t('readingLists.title')}
          </h2>
          <p className="mt-4 font-text text-[1.0625rem] leading-[1.65] text-ink-soft">{t('readingLists.lead')}</p>
          <nav aria-label={t('readingLists.title')} className="mt-6 flex flex-wrap gap-1.5">
            {SHELF_COLLECTIONS.map((c) => (
              <a
                key={c.slug}
                href={`#${c.slug}`}
                lang="en"
                className="press inline-flex h-8 items-center rounded-control border border-rule px-3 font-text text-[0.875rem] text-ink-soft hover:border-rule-strong hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
              >
                {c.title}
              </a>
            ))}
          </nav>
        </div>

        <div lang="en" className="mt-12 columns-1 gap-x-12 sm:columns-2 lg:columns-3">
          {SHELF_COLLECTIONS.map((c) => (
            <section key={c.slug} id={c.slug} aria-labelledby={`${c.slug}-h`} className="mb-14 break-inside-avoid scroll-mt-24 border-t-2 border-ink pt-4">
              <h3 id={`${c.slug}-h`} className="font-display text-[1.75rem] font-semibold leading-tight tracking-[-0.01em] text-ink">
                {c.title}
              </h3>
              <p className="mt-2 max-w-[44ch] font-text text-[0.9375rem] leading-relaxed text-ink-soft">{c.blurb}</p>
              <ul className="mt-4 space-y-1.5">
                {c.shelves.map((s) => (
                  <li key={s}>
                    <Link href={shelfHref(s)} rel="nofollow" className={`font-text text-[0.9375rem] text-ink ${LINK}`}>
                      {s}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </main>
    </>
  )
}
