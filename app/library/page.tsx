import { getTranslations } from 'next-intl/server'
import { requireUserIdOrRedirect } from '@/lib/auth'
import { listBooks, coverIdsForBooks, bindUnboundCovers } from '@/lib/pipeline/ingest'
import { positionsForShelf } from '@/lib/player/position'
import { loadSample } from '@/lib/sample'
import { storageSummary } from '@/lib/storage/summary'
import { LibraryShelf, type BookCardProps } from '@/components/library/LibraryShelf'
import { listWantToRead } from '@/lib/library/want-to-read'
import { parseLibraryParams, tabOf, type ShelfBook } from '@/lib/library/shelf'
import { ContinueHero } from '@/components/library/ContinueHero'
import { EmptyShelf } from '@/components/library/EmptyShelf'
import { clothOf } from '@/lib/cloth/swatches'
import { lastRead } from '@/lib/library/last-read'
import { OrphanSweep } from '@/components/library/OrphanSweep'
import { TopBand } from '@/components/chrome/TopBand'
import { LibraryStoreTabs } from '@/components/chrome/LibraryStoreTabs'
import { tourPending } from '@/lib/tour/db'
import { defaultViewFor } from '@/lib/reader-view-db'
import { LibraryWelcome } from '@/components/library/LibraryWelcome'
import { CleanupBanner } from '@/components/library/CleanupBanner'
import { unseenCleanup } from '@/lib/billing/cleanup-notice'
import { paymentFailed } from '@/lib/billing/payment-failed'
import { PaymentFailedBanner } from '@/components/billing/PaymentFailedBanner'

export const dynamic = 'force-dynamic'

export default async function LibraryPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const userId = await requireUserIdOrRedirect()
  const t = await getTranslations('library')
  // Everything that does not depend on the list of books is read alongside
  // it: each of these is its own round trip to the database, and awaiting
  // them one after another made the page take their sum.
  const [books, reservedBookIds, sample, tour, defaultView, wantRows, cleanup, failedPayment] = await Promise.all([
    listBooks(userId),
    // Which books have a live storage reservation right now (the shelf's
    // hatched line, T16C) - storageSummary is already scoped by userId, the
    // same read Settings and the Studio use, so this never leaks another
    // account's reservations onto this reader's shelf. Best-effort: a
    // failure here is cosmetic (just the hatched line), so it must not take
    // down the whole library page - an empty set still renders the shelf.
    storageSummary(userId)
      .then((s) => new Set(s.books.filter((b) => b.reservation).map((b) => b.id)))
      .catch(() => new Set<string>()),
    // Same convention as the landing page: a deployment without a sample
    // bundle is valid (lib/sample.ts), so the empty shelf must not link to
    // /try unless there is something there to hear.
    loadSample(),
    tourPending(userId, 'library'),
    // Fails open to "already chosen": a database hiccup must not block the shelf behind a question.
    defaultViewFor(userId).catch(() => 'scroll' as const),
    listWantToRead(userId),
    // A notice, never worth taking the shelf down for: a failed read just shows no banner.
    unseenCleanup(userId).catch(() => null),
    paymentFailed(userId).catch(() => false),
  ])
  const bookIds = books.map((b) => b.id)
  // Ids, not bytes: a shelf of twenty covers inlined into this response would
  // turn a list query into megabytes. Each one is then fetched once and cached
  // for a year.
  const [resume, covers] = await Promise.all([
    positionsForShelf(userId, bookIds),
    coverIdsForBooks(userId, bookIds),
  ])
  // Not awaited: see bindUnboundCovers. A failure only means the book keeps
  // its title's cloth a little longer.
  void bindUnboundCovers(
    userId,
    books.filter((b) => !b.cloth && covers.has(b.id)).map((b) => b.id),
  ).catch(() => {})

  // Position through the TEXT, which the server knows exactly. chunkCount
  // counts every passage including front matter, and so does chunkIndex,
  // so the ratio is consistent.
  const through = (chunkIndex: number, chunkCount: number) =>
    chunkCount > 0 ? Math.min(1, (chunkIndex + 1) / chunkCount) : undefined
  const current = lastRead(books, resume)
  const want = wantRows.map(({ gutenbergId, title, author }) => ({ gutenbergId, title, author }))

  const shelf: (ShelfBook & { card: BookCardProps })[] = books.map((book) => {
    const r = resume.get(book.id)
    const entry: ShelfBook = {
      id: book.id,
      title: book.title,
      author: book.author,
      createdAt: book.createdAt.toISOString(),
      finishedAt: book.finishedAt ? book.finishedAt.toISOString() : null,
      // Started means a place past the first passage (spec §6.1): a book
      // opened and closed a few seconds in has not been started.
      readAt: r && r.chunkIndex > 0 ? r.updatedAt.toISOString() : null,
    }
    return {
      ...entry,
      card: {
        id: book.id,
        title: book.title,
        author: book.author,
        chapterCount: book.chapterCount,
        status: book.status,
        cloth: clothOf(book),
        coverImageId: covers.get(book.id) ?? null,
        finishedAt: book.finishedAt,
        audioHome: book.audioHome,
        reserved: reservedBookIds.has(book.id),
        // The ribbon is in the books being read, and only those.
        inProgress: tabOf(entry) === 'reading',
        resume: r
          ? {
              chapterTitle: r.chapterTitle,
              remainingMs: r.remainingMs,
              through: through(r.chunkIndex, book.chunkCount),
            }
          : undefined,
      },
    }
  })
  const raw = new URLSearchParams()
  for (const [k, v] of Object.entries(await searchParams)) if (typeof v === 'string') raw.set(k, v)
  const { tab, sort } = parseLibraryParams(raw)

  return (
    <>
      <TopBand home wordmark wide title={t('page.title')}>
        <LibraryStoreTabs active="library" />
      </TopBand>

      <main className="mx-auto max-w-[96rem] px-5 pb-24 pt-8 sm:px-10 sm:pt-10">
        {failedPayment ? <PaymentFailedBanner /> : null}
        {cleanup ? <CleanupBanner notice={cleanup} /> : null}
        {current ? (
          <div className="m-rise">
            <ContinueHero
              id={current.book.id}
              title={current.book.title}
              author={current.book.author}
              cloth={clothOf(current.book)}
              coverImageId={covers.get(current.book.id) ?? null}
              chapterTitle={current.position.chapterTitle}
              remainingMs={current.position.remainingMs}
            />
          </div>
        ) : null}
        <OrphanSweep bookIds={books.map((b) => b.id)} />

        {books.length > 0 || want.length > 0 ? (
          <LibraryShelf books={shelf} want={want} initialTab={tab} initialSort={sort} />
        ) : (
          <EmptyShelf sample={Boolean(sample)} />
        )}
      </main>
      {/* First sign-in asks how books should open; the tour waits for the answer. */}
      <LibraryWelcome ask={defaultView === null} tour={tour} />
    </>
  )
}
