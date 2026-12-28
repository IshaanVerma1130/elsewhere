import { Suspense, cache } from 'react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { currentUserId } from '@/lib/auth'
import { signInHref } from '@/lib/nav/sign-in'
import { GutendexError, lookupStoreBook, type StoreBook } from '@/lib/gutenberg/gutendex'
import { GUTENBERG_LANGUAGES } from '@/lib/gutenberg/languages'
import type { Translator } from '@/i18n/types'
import { DEFAULT_QUERY, parseBookId, storeQueryString } from '@/lib/gutenberg/store-query'
import { libraryGutenbergIds, savedIds } from '@/lib/library/want-to-read'
import { TopBand } from '@/components/chrome/TopBand'
import { GutenbergNotice } from '@/components/store/GutenbergNotice'
import { StoreNav } from '@/components/store/StoreNav'
import { AddToLibraryButton } from '@/components/store/AddToLibraryButton'
import { WantToReadToggle } from '@/components/store/WantToReadToggle'
import { ShelfSkeleton, StoreShelf } from '@/components/store/StoreShelf'
import { StoreUnavailable } from '@/components/store/StoreUnavailable'
import { StoreBookFace } from '@/components/store/StoreCover'
import { breadcrumbSchema } from '@/lib/site/breadcrumbs'
import { authorPathFor } from '@/lib/store/curation'

export const dynamic = 'force-dynamic'

const LINK =
  'underline decoration-rule-strong underline-offset-4 hover:decoration-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]'
const HEADING = 'font-display text-[1.25rem] font-semibold leading-tight text-ink'

function languageName(code: string, t: Translator): string {
  return GUTENBERG_LANGUAGES.some((l) => l.code === code) ? t(`languages.${code}`) : code.toUpperCase()
}

/** A link into the Store for one search. The author's name as catalogued, which Gutendex matches word by word. */
function searchHref(q: string): string {
  return `/store?${storeQueryString({ ...DEFAULT_QUERY, langs: [], q })}`
}

/** Once per request: the metadata and the page both need the book. */
const storeBook = cache(lookupStoreBook)

/** A search result's worth of the summary: whole words, about 155 characters. */
function snippet(text: string): string {
  if (text.length <= 155) return text
  return `${text.slice(0, 155).replace(/\s+\S*$/, '')}…`
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const id = parseBookId((await params).id)
  if (id === null) return {}
  // Gutendex down: the page says so; the metadata just goes without.
  const book = await storeBook(id).catch(() => null)
  if (!book) return {}
  const t = await getTranslations('store')
  const author = book.authors[0]
  // The tab title and the search result drop the alternative title:
  // "Frankenstein; or, The Modern Prometheus" ran the title past 90
  // characters, where a result is cut at about 60. The description and the
  // page keep the full one.
  const short = book.title.split(';')[0].trim() || book.title
  const title = author ? t('bookMeta.titleBy', { title: short, author }) : t('bookMeta.title', { title: short })
  const description = book.summary
    ? snippet(book.summary)
    : author
      ? t('bookMeta.descriptionBy', { title: book.title, author })
      : t('bookMeta.description', { title: book.title })
  return {
    title,
    description,
    alternates: { canonical: `/store/book/${id}` },
    openGraph: { title, description, type: 'book', ...(book.coverUrl ? { images: [book.coverUrl] } : {}) },
  }
}

export default async function StoreBookPage({ params }: { params: Promise<{ id: string }> }) {
  // Public: signed out, the book reads the same and the Library parts ask for an account.
  const t = await getTranslations('store')
  const userId = await currentUserId()
  const id = parseBookId((await params).id)
  if (id === null) notFound()

  let book: StoreBook | null
  try {
    book = await storeBook(id)
  } catch (err) {
    if (!(err instanceof GutendexError)) throw err
    return (
      <>
        <TopBand title={t('page.title')} wide>
          <StoreNav signedIn={userId !== null} returnTo={`/store/book/${id}`} />
        </TopBand>
        <main className="mx-auto max-w-5xl px-5 pb-24 pt-10 sm:px-8">
        <GutenbergNotice />
          <StoreUnavailable retryHref={`/store/book/${id}`} />
        </main>
      </>
    )
  }
  // No such book, no EPUB, or not public domain in the US: the Store would
  // not list it, so there is no page with an Add button that cannot work.
  if (!book) notFound()

  const [owned, saved] = userId
    ? await Promise.all([libraryGutenbergIds(userId), savedIds(userId)])
    : [new Map<number, string>(), new Set<number>()]
  const signedIn = userId !== null
  const inLibrary = owned.get(id) ?? null
  const ownedRecord: Record<number, string> = Object.fromEntries(owned)
  const savedList = [...saved]
  const author = book.authors[0]
  const genre = book.genres[0]

  // schema.org Book, so a search result can show the author and language
  // rather than just a link. "<" is escaped: a title is Gutendex's text,
  // and "</script>" in it would end the tag.
  const jsonLd = JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'Book',
    name: book.title,
    url: new URL(`/store/book/${book.id}`, process.env.AUTH_URL ?? 'http://localhost:3000').toString(),
    author: book.people.map((p) => ({ '@type': 'Person', name: p.name })),
    inLanguage: book.languages.length > 0 ? book.languages : [book.language],
    ...(book.summary ? { description: book.summary } : {}),
    ...(book.coverUrl ? { image: book.coverUrl } : {}),
    ...(book.genres.length > 0 ? { genre: book.genres.map((g) => g.label) } : {}),
    isAccessibleForFree: true,
    sameAs: `https://www.gutenberg.org/ebooks/${book.id}`,
  }).replace(/</g, '\\u003c')
  const crumbs = JSON.stringify(
    breadcrumbSchema([{ name: 'Store', path: '/store' }, { name: book.title }]),
  ).replace(/</g, '\\u003c')

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: crumbs }} />
      <TopBand title={book.title} eyebrow={t('page.title')} wide>
        <StoreNav signedIn={userId !== null} returnTo={`/store/book/${id}`} />
      </TopBand>

      <main className="mx-auto max-w-[80rem] px-5 pb-24 pt-10 sm:px-10">
        <GutenbergNotice />
        <div className="m-rise flex flex-col items-center gap-8 md:flex-row md:items-start md:gap-10">
          <div className="aspect-[2/3] w-44 shrink-0 overflow-hidden rounded-cover bg-ground-sunk shadow-float md:w-60">
            <StoreBookFace coverUrl={book.coverUrl} title={book.title} author={author ?? null} eager />
          </div>

          <div className="w-full min-w-0 flex-1">
            <h2 className="font-display text-[clamp(2rem,1.5rem+2vw,3.25rem)] font-semibold leading-[1.08] tracking-[-0.02em] text-ink [overflow-wrap:anywhere] [text-wrap:balance]">
              {book.title}
            </h2>
            {book.people.length > 0 ? (
              <p className="mt-3 font-text text-[1.0625rem] text-ink-soft">
                {book.people.map((p, i) => (
                  <span key={p.name}>
                    {i > 0 ? '; ' : null}
                    <Link
                      href={authorPathFor(p.name) ?? searchHref(p.name)}
                      // A curated author page is a real page; a search is a crawl trap.
                      rel={authorPathFor(p.name) ? undefined : 'nofollow'}
                      className={`text-ink ${LINK}`}
                    >
                      {p.name}
                    </Link>
                    {p.years ? `, ${p.years}` : null}
                  </span>
                ))}
              </p>
            ) : null}
            {book.translators.length > 0 ? (
              <p className="mt-1 font-text text-[0.9375rem] text-ink-soft">{t('bookPage.translatedBy', { names: book.translators.join(', ') })}</p>
            ) : null}
            <p className="mt-3 font-text text-[0.9375rem] text-ink-faint">
              {t.rich('bookPage.stats', {
                languages: book.languages.map((c) => languageName(c, t)).join(', ') || languageName(book.language, t),
                downloads: book.downloads,
                n: (c) => <span className="font-band text-[0.875rem] tnum">{c}</span>,
              })}
            </p>

            <div className="mt-7 flex flex-col gap-2.5 sm:flex-row sm:items-start [&>*]:w-full sm:[&>*]:w-auto">
              {signedIn ? (
                <>
                  <AddToLibraryButton id={book.id} title={book.title} inLibrary={inLibrary} />
                  {inLibrary ? null : <WantToReadToggle id={book.id} saved={saved.has(book.id)} variant="button" />}
                </>
              ) : (
                // Back to this book after signing in, where Add is one click.
                <Link
                  href={signInHref(`/store/book/${id}`)}
                  rel="nofollow"
                  className="press inline-flex h-11 items-center justify-center gap-2 rounded-control bg-ink px-5 font-text text-[0.9375rem] font-semibold text-ground hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
                >
                  {t('bookPage.signInToAdd')}
                </Link>
              )}
            </div>

            <p className="mt-5 font-text text-[0.9375rem]">
              <a
                href={`https://www.gutenberg.org/ebooks/${book.id}`}
                target="_blank"
                rel="noopener noreferrer"
                className={`text-ink ${LINK}`}
              >
                {t('bookPage.gutenbergLink')}
              </a>
            </p>

            {book.summary ? (
              <section className="mt-10">
                <h3 className={HEADING}>{t('bookPage.about')}</h3>
                <p className="mt-3 max-w-[66ch] font-text text-[1.0625rem] leading-relaxed text-ink">{book.summary}</p>
              </section>
            ) : null}

            {book.genres.length > 0 ? (
              <section className="mt-8">
                <h3 className={HEADING}>{t('bookPage.genres')}</h3>
                <ul className="mt-3 flex flex-wrap gap-1.5">
                  {book.genres.map((g) => (
                    <li key={g.slug}>
                      <Link
                        href={`/store?genre=${g.slug}`}
                        rel="nofollow"
                        className="press inline-flex h-8 items-center rounded-control border border-rule px-3 font-text text-[0.875rem] text-ink-soft hover:border-rule-strong hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
                      >
                        {t(`genres.${g.slug}`)}
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            {book.subjects.length > 0 ? (
              <section className="mt-8">
                <h3 className={HEADING}>{t('bookPage.subjects')}</h3>
                <ul className="mt-3 space-y-1.5">
                  {book.subjects.map((s) => (
                    <li key={s}>
                      <Link href={`/store?subject=${encodeURIComponent(s)}`} rel="nofollow" className={`font-text text-[0.9375rem] text-ink ${LINK}`}>
                        {s}
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </div>
        </div>

        <div className="mt-16 space-y-12">
          {author ? (
            <Suspense fallback={<ShelfSkeleton />}>
              <StoreShelf
                title={t('bookPage.moreBy', { author })}
                query={{ ...DEFAULT_QUERY, langs: [], q: author }}
                owned={ownedRecord}
                saved={savedList}
                exclude={book.id}
                signedIn={signedIn}
              />
            </Suspense>
          ) : null}
          {genre ? (
            <Suspense fallback={<ShelfSkeleton />}>
              <StoreShelf
                title={t('bookPage.moreIn', { genre: t(`genres.${genre.slug}`) })}
                query={{ ...DEFAULT_QUERY, langs: [], genre: genre.slug }}
                owned={ownedRecord}
                saved={savedList}
                exclude={book.id}
                signedIn={signedIn}
              />
            </Suspense>
          ) : null}
        </div>
      </main>
    </>
  )
}
