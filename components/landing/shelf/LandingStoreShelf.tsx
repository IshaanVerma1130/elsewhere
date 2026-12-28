import { Suspense } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { getTranslations } from 'next-intl/server'
import { useTranslations } from 'next-intl'
import { DEFAULT_QUERY } from '@/lib/gutenberg/store-query'
import { ShelfSkeleton, StoreShelf } from '@/components/store/StoreShelf'
import { SHELF } from './books'

/**
 * The curated nine, with the covers that ship in public/. What the shelf
 * shows when Gutendex is down or slow, so the front page never says
 * "could not load". Each still opens its page in the Store.
 */
function CuratedShelf() {
  const t = useTranslations('landing')
  return (
    <section className="min-w-0">
      <h3 className="mb-3 font-display text-[1.375rem] font-semibold leading-tight tracking-[-0.01em] text-ink">
        {t('shelf.curated')}
      </h3>
      <ul className="cover-shelf shelf-board -mx-5 snap-x max-sm:[--cover-w:9rem] [grid-auto-columns:var(--cover-w)] [grid-auto-flow:column] [grid-template-columns:none] scroll-px-5 overflow-x-auto px-5 pb-2 [--caption-h:3.75rem] [background-attachment:local] sm:mx-0 sm:scroll-px-0 sm:px-0">
        {SHELF.map((book) => (
          <li key={book.id} className="shrink-0 snap-start">
            <Link
              href={`/store/book/${book.id}`}
              aria-label={`${book.title}, ${book.author}`}
              className="block focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
            >
              <span className="relative block h-[var(--cover-h)] w-[var(--cover-w)] overflow-hidden bg-ground-sunk">
                <Image src={book.cover} alt="" width={book.width} height={book.height} className="h-full w-full object-cover" />
              </span>
              <span className="mt-[var(--shelf-gap-below)] line-clamp-2 block font-text text-[0.9375rem] font-semibold leading-[1.3] text-ink">
                {book.title}
              </span>
              <span className="mt-0.5 block truncate font-text text-[0.8125rem] text-ink-soft">{book.author}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}

/**
 * The Store's most-read shelf, bounded to 2.5 s. StoreShelf already falls
 * back on a GutendexError; anything else it throws (a parse of an odd
 * payload, say) would 500 the home page, so every failure lands on the
 * curated nine here.
 */
export async function LandingShelfRow() {
  const t = await getTranslations('landing')
  try {
    return await StoreShelf({
      title: t('shelf.mostRead'),
      query: { ...DEFAULT_QUERY, sort: 'popular' },
      owned: {},
      saved: [],
      signedIn: false,
      timeoutMs: 2500,
      fallback: <CuratedShelf />,
    })
  } catch (err) {
    console.error('Landing store shelf failed; showing the curated books', err)
    return <CuratedShelf />
  }
}

/** A signed-out visitor's live row of popular free books from the Store. */
export function LandingStoreShelf() {
  return (
    <Suspense fallback={<ShelfSkeleton />}>
      <LandingShelfRow />
    </Suspense>
  )
}
