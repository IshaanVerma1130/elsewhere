'use client'

import type { ReactNode } from 'react'
import { useSearchParams } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { DEFAULT_QUERY, parseStoreQuery } from '@/lib/gutenberg/store-query'
import { Loader2 } from 'lucide-react'
import { StoreFilters, StoreNavProvider, StoreSearch, useStorePending } from './StoreFilters'

/**
 * The search box and the filter column around the results. They read the
 * query from the URL themselves, since the layout they live in is not
 * re-rendered by the server when only the search params change.
 */
export function StoreChrome({ children }: { children: ReactNode }) {
  const params = useSearchParams()
  // As the page reads them: a key given twice is ignored, not first-wins.
  const raw = new URLSearchParams()
  for (const key of new Set(params.keys())) {
    const all = params.getAll(key)
    if (all.length === 1) raw.set(key, all[0])
  }
  const query = parseStoreQuery(raw) ?? DEFAULT_QUERY

  return (
    <StoreNavProvider>
      <div className="m-rise">
        <StoreSearch query={query} />
      </div>
      <div className="mt-4 grid gap-6 md:mt-8 md:grid-cols-[14rem_minmax(0,1fr)] md:gap-12">
        <StoreFilters query={query} />
        <Results>{children}</Results>
      </div>
    </StoreNavProvider>
  )
}

/** The results column, dimmed under a spinner while the next ones load. */
function Results({ children }: { children: ReactNode }) {
  const t = useTranslations('store')
  const pending = useStorePending()
  return (
    <div aria-busy={pending} className="relative min-w-0">
      {pending ? (
        <div className="pointer-events-none sticky top-20 z-10 flex h-0 justify-center">
          <div
            role="status"
            className="mt-6 inline-flex items-center gap-2 rounded-control border border-rule bg-ground px-4 py-2 font-text text-[0.9375rem] text-ink shadow-sm"
          >
            <Loader2 aria-hidden className="h-4 w-4 animate-spin text-ink-soft" />
            {t('chrome.finding')}
          </div>
        </div>
      ) : null}
      <div className={`transition-opacity duration-200 ${pending ? 'opacity-50' : ''}`}>{children}</div>
    </div>
  )
}
