import { Suspense } from 'react'
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { currentUserId } from '@/lib/auth'
import { DEFAULT_QUERY } from '@/lib/gutenberg/store-query'
import { libraryGutenbergIds, savedIds } from '@/lib/library/want-to-read'
import { findAuthor, type StoreAuthor } from '@/lib/store/curation'
import { breadcrumbSchema } from '@/lib/site/breadcrumbs'
import { BRAND } from '@/lib/brand'
import { TopBand } from '@/components/chrome/TopBand'
import { GutenbergNotice } from '@/components/store/GutenbergNotice'
import { StoreNav } from '@/components/store/StoreNav'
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
    alternates: { canonical: `/store/author/${author.slug}` },
    openGraph: { title: `${title} · ${BRAND.name}`, description: author.summary, type: 'profile' },
  }
}

/** Escaped like the other JSON-LD: a name is data, and "</script>" in it would end the tag. */
const toJson = (data: unknown) => JSON.stringify(data).replace(/</g, '\\u003c')

export default async function StoreAuthorPage({ params }: { params: Promise<{ slug: string }> }) {
  const author = findAuthor((await params).slug)
  if (!author) notFound()
  const t = await getTranslations('store')
  const userId = await currentUserId()
  const [owned, saved] = userId
    ? await Promise.all([libraryGutenbergIds(userId), savedIds(userId)])
    : [new Map<number, string>(), new Set<number>()]
  const person = {
    '@context': 'https://schema.org',
    '@type': 'Person',
    name: author.name,
    description: author.summary,
    sameAs: [`https://www.gutenberg.org/ebooks/search/?query=${encodeURIComponent(author.name)}`],
  }
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: toJson(person) }} />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: toJson(breadcrumbSchema([{ name: 'Store', path: '/store' }, { name: author.name }])),
        }}
      />
      <TopBand title={author.name} eyebrow={t('page.title')} wide>
        <StoreNav signedIn={userId !== null} returnTo={`/store/author/${author.slug}`} />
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
              signedIn={userId !== null}
            />
          </Suspense>
        </div>
      </main>
    </>
  )
}
