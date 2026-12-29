import { Suspense } from 'react'
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { requireUserIdOrRedirect } from '@/lib/auth'
import { DEFAULT_QUERY } from '@/lib/gutenberg/store-query'
import { libraryGutenbergIds, savedIds } from '@/lib/library/want-to-read'
import { findAuthor, type StoreAuthor } from '@/lib/store/curation'
import { BRAND } from '@/lib/brand'
import { TopBand } from '@/components/chrome/TopBand'
import { GutenbergNotice } from '@/components/store/GutenbergNotice'
import { LibraryStoreTabs } from '@/components/chrome/LibraryStoreTabs'
import { ShelfSkeleton, StoreShelf } from '@/components/store/StoreShelf'

export const dynamic = 'force-dynamic'

/** The given name and the surname both, so Mary Shelley's shelf does not hold Percy Bysshe Shelley's books. */
const isByAuthor = (credit: string, author: StoreAuthor) =>
  [author.name.split(' ')[0], author.surname].every((word) => credit.toLowerCase().includes(word.toLowerCase()))

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const author = findAuthor((await params).slug)
  if (!author) return {}
  const title = `${author.name}: free books to read and listen to`
  return {
    title,
    description: `${author.summary} Read ${author.name} free in your browser, or add a book to your library and hear it narrated.`,
  }
}

export default async function StoreAuthorPage({ params }: { params: Promise<{ slug: string }> }) {
  const author = findAuthor((await params).slug)
  if (!author) notFound()
  const t = await getTranslations('store')
  const userId = await requireUserIdOrRedirect()
  const [owned, saved] = await Promise.all([libraryGutenbergIds(userId), savedIds(userId)])
  return (
    <>
      <TopBand title={author.name} eyebrow={t('page.title')} wide>
        <LibraryStoreTabs active="store" />
      </TopBand>
      <main className="mx-auto max-w-[80rem] px-5 pb-24 pt-10 sm:px-10">
        <GutenbergNotice />
        <div lang="en" className="max-w-[44rem]">
          <h2 className="font-display text-[clamp(2rem,1.5rem+2vw,3.25rem)] font-semibold leading-[1.08] tracking-[-0.02em] text-ink">
            {author.name}
          </h2>
          <p className="mt-3 font-text text-[1.0625rem] text-ink-soft">{author.years}</p>
          <div className="mt-6 space-y-4 font-text text-[1.0625rem] leading-[1.65] text-ink-soft">
            {author.paragraphs.map((p) => (
              <p key={p}>{p}</p>
            ))}
          </div>
        </div>
        <div className="mt-12">
          <Suspense fallback={<ShelfSkeleton />}>
            <StoreShelf
              title={`Books by ${author.name}`}
              query={{ ...DEFAULT_QUERY, q: author.name }}
              keep={(book) => book.authors.some((a) => isByAuthor(a, author))}
              owned={Object.fromEntries(owned)}
              saved={[...saved]}
            />
          </Suspense>
        </div>
      </main>
    </>
  )
}
