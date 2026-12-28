import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { currentUserId } from '@/lib/auth'
import { lookupStoreBook, type StoreBook } from '@/lib/gutenberg/gutendex'
import { libraryGutenbergIds, savedIds } from '@/lib/library/want-to-read'
import { findList } from '@/lib/store/curation'
import { breadcrumbSchema } from '@/lib/site/breadcrumbs'
import { BRAND } from '@/lib/brand'
import { TopBand } from '@/components/chrome/TopBand'
import { GutenbergNotice } from '@/components/store/GutenbergNotice'
import { StoreNav } from '@/components/store/StoreNav'
import { StoreCover } from '@/components/store/StoreCover'

export const dynamic = 'force-dynamic'

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const list = findList((await params).slug)
  if (!list) return {}
  return {
    title: list.title,
    description: list.description,
    alternates: { canonical: `/store/list/${list.slug}` },
    openGraph: { title: `${list.title} · ${BRAND.name}`, description: list.description, type: 'website' },
  }
}

const toJson = (data: unknown) => JSON.stringify(data).replace(/</g, '\\u003c')

export default async function StoreListPage({ params }: { params: Promise<{ slug: string }> }) {
  const list = findList((await params).slug)
  if (!list) notFound()
  const t = await getTranslations('store')
  const userId = await currentUserId()
  // A book the Store would not list, or a Gutendex that fails for it, drops out of the list; the page stands on the rest.
  const found = await Promise.allSettled(list.bookIds.map((id) => lookupStoreBook(id)))
  const books = found.flatMap((r) => (r.status === 'fulfilled' && r.value ? [r.value as StoreBook] : []))
  const [owned, saved] = userId
    ? await Promise.all([libraryGutenbergIds(userId), savedIds(userId)])
    : [new Map<number, string>(), new Set<number>()]
  const savedSet = new Set(saved)
  const itemList = {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name: list.title,
    itemListElement: books.map((book, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      url: new URL(`/store/book/${book.id}`, process.env.AUTH_URL ?? 'http://localhost:3000').toString(),
      name: book.title,
    })),
  }
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: toJson(itemList) }} />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: toJson(breadcrumbSchema([{ name: 'Store', path: '/store' }, { name: list.title }])),
        }}
      />
      <TopBand title={list.title} eyebrow={t('page.title')} wide>
        <StoreNav signedIn={userId !== null} returnTo={`/store/list/${list.slug}`} />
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
              <StoreCover book={book} inLibrary={owned.get(book.id) ?? null} saved={savedSet.has(book.id)} signedIn={userId !== null} />
            </li>
          ))}
        </ul>
      </main>
    </>
  )
}
