import type { ReactNode } from 'react'
import Link from 'next/link'
import { getTranslations } from 'next-intl/server'
import { useTranslations } from 'next-intl'
import { GutendexError, type GutenbergBook } from '@/lib/gutenberg/gutendex'
import { cachedCatalog } from '@/lib/gutenberg/search'
import { DEFAULT_QUERY, isDefaultQuery, storeQueryString, type StoreQuery } from '@/lib/gutenberg/store-query'
import { StoreCover } from './StoreCover'

const SHELF_LENGTH = 12

/** A slow Gutendex counts as a down one, so a caller can bound the wait. */
function within<T>(work: Promise<T>, ms: number | undefined): Promise<T> {
  if (ms === undefined) return work
  let timer: ReturnType<typeof setTimeout>
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new GutendexError(`Gutendex did not answer in ${ms}ms`)), ms)
  })
  return Promise.race([work, late]).finally(() => clearTimeout(timer))
}

/**
 * "See all" opens the shelf as results. Most read's query is otherwise the
 * Store's default, which shows shelves, so its sort is said outright.
 */
function seeAllHref(query: StoreQuery): string {
  const params = new URLSearchParams(storeQueryString(query))
  if (isDefaultQuery({ ...query, langs: DEFAULT_QUERY.langs })) params.set('sort', query.sort)
  return `/store?${params}`
}

/**
 * One horizontal row of covers, fetched on its own inside its own Suspense
 * boundary, so a slow shelf shows its skeleton and the page stands.
 */
export async function StoreShelf({
  title,
  query,
  owned,
  saved,
  exclude,
  keep,
  signedIn,
  fallback,
  timeoutMs,
}: {
  title: string
  query: StoreQuery
  owned: Record<number, string>
  saved: number[]
  /** The book whose page this shelf sits on. */
  exclude?: number
  /** Keep only the books this accepts, for a shelf of one author out of a word search. */
  keep?: (book: GutenbergBook) => boolean
  signedIn: boolean
  /** Shown in place of "This shelf could not load." when Gutendex fails. */
  fallback?: ReactNode
  /** Give up on Gutendex after this long (as a GutendexError). Default: wait. */
  timeoutMs?: number
}) {
  const t = await getTranslations('store')
  let books
  try {
    books = (await within(cachedCatalog(query, 1), timeoutMs)).results.filter((b) => b.id !== exclude && (keep?.(b) ?? true)).slice(0, SHELF_LENGTH)
  } catch (err) {
    if (!(err instanceof GutendexError)) throw err
    if (fallback !== undefined) return <>{fallback}</>
    return (
      <ShelfFrame title={title}>
        <p className="font-text text-[0.9375rem] text-ink-soft">{t('shelf.failed')}</p>
      </ShelfFrame>
    )
  }
  if (books.length === 0) return null
  const savedSet = new Set(saved)
  return (
    <ShelfFrame title={title} seeAll={seeAllHref(query)}>
      {/* One row of the shelf grammar, scrolled sideways: the board runs under
          the whole row (background-attachment local, so it travels with it). */}
      <ul className="cover-shelf shelf-board -mx-5 snap-x max-sm:[--cover-w:9rem] [grid-auto-columns:var(--cover-w)] [grid-auto-flow:column] [grid-template-columns:none] scroll-px-5 overflow-x-auto px-5 pb-2 [--caption-h:3.75rem] [background-attachment:local] [scrollbar-color:var(--rule-strong)_transparent] [scrollbar-width:thin] sm:mx-0 sm:scroll-px-0 sm:px-0">
        {books.map((book) => (
          <li key={book.id} className="shrink-0 snap-start">
            <StoreCover book={book} inLibrary={owned[book.id] ?? null} saved={savedSet.has(book.id)} signedIn={signedIn} />
          </li>
        ))}
      </ul>
    </ShelfFrame>
  )
}

function ShelfFrame({ title, seeAll, children }: { title: string; seeAll?: string; children: React.ReactNode }) {
  const t = useTranslations('store')
  return (
    <section className="min-w-0">
      <div className="mb-3 flex items-baseline justify-between gap-4">
        <h2 className="font-display text-[1.375rem] font-semibold leading-tight tracking-[-0.01em] text-ink">{title}</h2>
        {seeAll ? (
          <Link
            href={seeAll}
            className="shrink-0 font-text text-[0.9375rem] text-ink underline decoration-rule-strong underline-offset-4 hover:decoration-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
          >
            {t('shelf.seeAll')}
          </Link>
        ) : null}
      </div>
      {children}
    </section>
  )
}

export function ShelfSkeleton() {
  return (
    <section aria-hidden className="min-w-0">
      <span className="mb-3 block h-5 w-48 rounded-cover bg-ground-sunk skeleton" />
      <div className="cover-shelf overflow-hidden max-sm:[--cover-w:9rem] [grid-auto-columns:var(--cover-w)] [grid-auto-flow:column] [grid-template-columns:none]">
        {Array.from({ length: 6 }, (_, i) => (
          <span
            key={i}
            className="block h-[var(--cover-h)] w-[var(--cover-w)] shrink-0 rounded-cover bg-ground-sunk skeleton"
            style={{ animationDelay: `${i * 70}ms` }}
          />
        ))}
      </div>
    </section>
  )
}
