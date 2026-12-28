import type { ReactNode } from 'react'
import Link from 'next/link'
import { ArrowRight, Library } from 'lucide-react'
import { getTranslations } from 'next-intl/server'
import { currentUserId } from '@/lib/auth'
import { TopBand } from '@/components/chrome/TopBand'
import { GutenbergNotice } from '@/components/store/GutenbergNotice'
import { StoreChrome } from '@/components/store/StoreChrome'
import { StoreNav } from '@/components/store/StoreNav'

/**
 * The Store's frame: the band, the heading, the search and the filters.
 *
 * It is a layout, not part of the page, because a filter is a new URL and
 * Next keys the page (and its loading.tsx) on the search params. When the
 * frame lived in the page, every filter swapped the whole Store for the
 * skeleton and back. A layout survives a search-param navigation, so only
 * the results below it reload.
 *
 * Public: the catalogue is Project Gutenberg's, so a stranger (and a search
 * engine) can browse it. Only what touches a Library asks for an account.
 */
export default async function StoreBrowseLayout({ children }: { children: ReactNode }) {
  const signedIn = (await currentUserId()) !== null
  const t = await getTranslations('store')
  return (
    <>
      <TopBand home wordmark wide title={t('page.title')}>
        <StoreNav signedIn={signedIn} returnTo="/store" />
      </TopBand>

      <main className="mx-auto max-w-[96rem] px-5 pb-24 pt-8 sm:px-10">
        <GutenbergNotice />
        <div className="m-rise mb-4 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
          <h2 className="font-display text-[clamp(1.75rem,1.4rem+1.2vw,2.5rem)] font-semibold leading-tight tracking-[-0.015em] text-ink">
            {t('page.heading')}
          </h2>
          <Link
            href="/store/shelves"
            className="press inline-flex h-10 items-center gap-2 rounded-control border border-rule-strong bg-ground-sunk px-4 font-text text-[0.9375rem] font-semibold text-ink hover:border-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
          >
            <Library aria-hidden className="h-4 w-4" />
            {t('readingLists.link')}
            <ArrowRight aria-hidden className="h-4 w-4" />
          </Link>
        </div>
        <StoreChrome>{children}</StoreChrome>
      </main>
    </>
  )
}
