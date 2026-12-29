import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { requireUserIdOrRedirect } from '@/lib/auth'
import { lookupStoreBook, type StoreBook } from '@/lib/gutenberg/gutendex'
import { libraryGutenbergIds, savedIds } from '@/lib/library/want-to-read'
import { findList } from '@/lib/store/curation'
import { BRAND } from '@/lib/brand'
import { TopBand } from '@/components/chrome/TopBand'
import { GutenbergNotice } from '@/components/store/GutenbergNotice'
import { LibraryStoreTabs } from '@/components/chrome/LibraryStoreTabs'
import { StoreCover } from '@/components/store/StoreCover'

export const dynamic = 'force-dynamic'

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const list = findList((await params).slug)
  if (!list) return {}
  return {
    title: list.title,
    description: list.description,
  }
}

export default async function StoreListPage({ params }: { params: Promise<{ slug: string }> }) {
  const list = findList((await params).slug)
  if (!list) notFound()
  const t = await getTranslations('store')
  const userId = await requireUserIdOrRedirect()
  // A book the Store would not list, or a Gutendex that fails for it, drops out of the list; the page stands on the rest.
  const found = await Promise.allSettled(list.bookIds.map((id) => lookupStoreBook(id)))
  const books = found.flatMap((r) => (r.status === 'fulfilled' && r.value ? [r.value as StoreBook] : []))
  const [owned, saved] = await Promise.all([libraryGutenbergIds(userId), savedIds(userId)])
  const savedSet = new Set(saved)
  return (
    <>
      <TopBand title={list.title} eyebrow={t('page.title')} wide>
        <LibraryStoreTabs active="store" />
      </TopBand>
      <main className="mx-auto max-w-[80rem] px-5 pb-24 pt-10 sm:px-10">
        <GutenbergNotice />
        <div lang="en" className="max-w-[44rem]">
          <h2 className="font-display text-[clamp(2rem,1.5rem+2vw,3.25rem)] font-semibold leading-[1.08] tracking-[-0.02em] text-ink">
            {list.title}
          </h2>
          <div className="mt-6 space-y-4 font-text text-[1.0625rem] leading-[1.65] text-ink-soft">
            {list.intro.map((p) => (
              <p key={p}>{p}</p>
            ))}
          </div>
        </div>
        <ul className="cover-shelf shelf-board mt-10 [--caption-h:3.75rem]">
          {books.map((book) => (
            <li key={book.id}>
              <StoreCover book={book} inLibrary={owned.get(book.id) ?? null} saved={savedSet.has(book.id)} />
            </li>
          ))}
        </ul>
      </main>
    </>
  )
}
