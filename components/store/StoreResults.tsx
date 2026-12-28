'use client'

import { useState } from 'react'
import { X } from 'lucide-react'
import { useTranslations } from 'next-intl'
import type { GutenbergBook, GutenbergSearch } from '@/lib/gutenberg/gutendex'
import { DEFAULT_QUERY, storeQueryString, type StoreQuery } from '@/lib/gutenberg/store-query'
import { activeFilters } from './filter-chips'
import { StoreCover } from './StoreCover'
import { useStoreGo } from './StoreFilters'

const focusRing =
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]'

/**
 * A query's results: count, the filters as removable chips, a grid, and
 * Load more. Later pages are client state, not in the URL; the page keys
 * this on the query, so a new query starts from its own first page.
 */
export function StoreResults({
  query,
  first,
  owned,
  saved,
  signedIn,
}: {
  query: StoreQuery
  first: GutenbergSearch
  owned: Record<number, string>
  saved: number[]
  signedIn: boolean
}) {
  const t = useTranslations('store')
  const go = useStoreGo()
  const [books, setBooks] = useState<GutenbergBook[]>(first.results)
  const [page, setPage] = useState(1)
  const [hasMore, setHasMore] = useState(first.hasMore)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(false)
  const savedSet = new Set(saved)
  const chips = activeFilters(query, t)

  async function loadMore() {
    setLoading(true)
    setError(false)
    try {
      const qs = storeQueryString(query)
      const response = await fetch(`/api/store/search?${qs}${qs ? '&' : ''}page=${page + 1}`)
      if (!response.ok) throw new Error(String(response.status))
      const data = (await response.json()) as GutenbergSearch
      setBooks((have) => {
        const seen = new Set(have.map((b) => b.id))
        return [...have, ...data.results.filter((b) => !seen.has(b.id))]
      })
      setPage(page + 1)
      setHasMore(data.hasMore)
    } catch {
      setError(true)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-2">
        <p role="status" className="mr-1 font-text text-[0.875rem] text-ink-soft tnum">
          {t('results.count', { count: first.count })}
        </p>
        {chips.map((chip) => (
          <button
            key={chip.label}
            type="button"
            onClick={() => go(chip.without)}
            aria-label={t('results.removeFilter', { label: chip.label })}
            className={`press inline-flex h-7 max-w-full items-center gap-1 rounded-control border border-rule bg-ground-sunk pl-3 pr-2 font-text text-[0.875rem] text-ink hover:border-rule-strong ${focusRing}`}
          >
            <span className="truncate">{chip.label}</span>
            <X aria-hidden className="h-3.5 w-3.5 shrink-0 text-ink-soft" />
          </button>
        ))}
      </div>

      {books.length === 0 ? (
        <div className="mt-8">
          <p className="font-text text-[1.0625rem] leading-relaxed text-ink">
            {query.q ? t('results.noMatchQuery', { query: query.q }) : t('results.noMatch')}
          </p>
          <button
            type="button"
            onClick={() => go(DEFAULT_QUERY)}
            className={`press mt-2 font-text text-[0.9375rem] font-semibold text-ink underline decoration-rule-strong underline-offset-4 hover:decoration-ink ${focusRing}`}
          >
            {t('filters.clearAll')}
          </button>
        </div>
      ) : (
        <>
          <ul className="cover-shelf shelf-board mt-6 [--caption-h:3.75rem]">
            {books.map((book) => (
              <li key={book.id}>
                <StoreCover book={book} inLibrary={owned[book.id] ?? null} saved={savedSet.has(book.id)} signedIn={signedIn} />
              </li>
            ))}
          </ul>
          {hasMore ? (
            <div className="mt-8 flex flex-col items-center gap-2">
              <button
                type="button"
                disabled={loading}
                onClick={() => void loadMore()}
                className={`press inline-flex h-10 min-w-[10rem] items-center justify-center rounded-control border border-rule-strong px-5 font-text text-[0.9375rem] text-ink hover:bg-ground-sunk disabled:opacity-60 ${focusRing}`}
              >
                {loading ? t('results.loading') : error ? t('results.loadFailed') : t('results.loadMore')}
              </button>
            </div>
          ) : null}
        </>
      )}
    </div>
  )
}
