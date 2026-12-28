import { Suspense } from 'react'
import type { Metadata } from 'next'
import { getTranslations } from 'next-intl/server'
import { currentUserId } from '@/lib/auth'
import { GutendexError, type GutenbergSearch } from '@/lib/gutenberg/gutendex'
import { cachedCatalog } from '@/lib/gutenberg/search'
import { DEFAULT_QUERY, isDefaultQuery, parseStoreQuery, storeQueryString } from '@/lib/gutenberg/store-query'
import { shelves } from '@/lib/gutenberg/store-shelves'
import { libraryGutenbergIds, savedIds } from '@/lib/library/want-to-read'
import { ShelfSkeleton, StoreShelf } from '@/components/store/StoreShelf'
import { StoreResults } from '@/components/store/StoreResults'
import { StoreUnavailable } from '@/components/store/StoreUnavailable'

export const dynamic = 'force-dynamic'

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('store')
  return {
    title: t('meta.title'),
    description: t('meta.description'),
    alternates: { canonical: '/store' },
  }
}

export default async function StorePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const t = await getTranslations('store')
  // Public: signed out, nothing is in a Library and nothing is saved.
  const userId = await currentUserId()
  const raw = new URLSearchParams()
  for (const [k, v] of Object.entries(await searchParams)) if (typeof v === 'string') raw.set(k, v)
  // A URL the Store cannot honour falls back to the default, not an error page.
  const query = parseStoreQuery(raw) ?? DEFAULT_QUERY
  const [inLibrary, saved] = userId
    ? await Promise.all([libraryGutenbergIds(userId), savedIds(userId)])
    : [new Map<number, string>(), new Set<number>()]
  const signedIn = userId !== null
  // Plain objects cross the server/client line; Maps and Sets do not.
  const owned: Record<number, string> = Object.fromEntries(inLibrary)
  const savedList = [...saved]
  const qs = storeQueryString(query)
  // The shelves honour the selected languages, so choosing a language is
  // still browsing; any other filter, or a search, shows results. An
  // explicit sort is "See all" on Most read, which is otherwise the default.
  const shelfMode = isDefaultQuery({ ...query, langs: DEFAULT_QUERY.langs }) && !raw.has('sort')

  let first: GutenbergSearch | null = null
  let unavailable = false
  try {
    // Browsing asks for the first shelf here, so a Gutendex that is down
    // says so once, with Try again, rather than on every shelf. The answer
    // is cached, so that shelf renders from it.
    if (shelfMode) await cachedCatalog(shelves(query)[0].query, 1)
    else first = await cachedCatalog(query, 1)
  } catch (err) {
    if (!(err instanceof GutendexError)) throw err
    unavailable = true
  }

  // The frame (band, search, filters) is the layout's, so a filter swaps
  // only this column.
  if (unavailable) return <StoreUnavailable retryHref={qs ? `/store?${qs}` : '/store'} />
  if (!shelfMode && first) {
    return <StoreResults key={qs} query={query} first={first} owned={owned} saved={savedList} signedIn={signedIn} />
  }
  return (
    <div className="space-y-12">
      {shelves(query).map((s) => (
        <Suspense key={s.title} fallback={<ShelfSkeleton />}>
          <StoreShelf
            title={s.query.genre ? t(`genres.${s.query.genre}`) : s.query.sort === 'newest' ? t('shelves.newest') : t('sorts.popular')}
            query={s.query} owned={owned} saved={savedList} signedIn={signedIn} />
        </Suspense>
      ))}
    </div>
  )
}
