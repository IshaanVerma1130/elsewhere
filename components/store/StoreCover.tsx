'use client'

import { useState } from 'react'
import Link from 'next/link'
import { Check } from 'lucide-react'
import { useTranslations } from 'next-intl'
import type { GutenbergBook } from '@/lib/gutenberg/gutendex'
import { ClothBinding } from '@/components/binding/ClothBinding'
import { clothForTitle } from '@/lib/cloth/swatches'
import { WantToReadToggle } from './WantToReadToggle'

/**
 * A Store book's face: Project Gutenberg's cover art when it has some, and
 * otherwise a cloth binding - title, author, foil - in the cloth its title
 * picks, so a book with no art is still an edition rather than a blank.
 */
export function StoreBookFace({
  coverUrl,
  title,
  author,
  eager = false,
}: {
  coverUrl: string | null
  title: string
  author: string | null
  eager?: boolean
}) {
  const [broken, setBroken] = useState(false)
  if (!coverUrl || broken) return <ClothBinding title={title} author={author} cloth={clothForTitle(title)} />
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={coverUrl}
      alt=""
      loading={eager ? undefined : 'lazy'}
      decoding="async"
      onError={() => setBroken(true)}
      className="h-full w-full object-cover"
    />
  )
}

/**
 * One Store book on a shelf: its face at the shelf's one scale, with "In
 * your Library" or the Want to read toggle on it. The toggle is the link's
 * sibling, never inside it - a button in a link is two controls in one tab
 * stop.
 */
export function StoreCover({
  book,
  inLibrary,
  saved,
  signedIn,
}: {
  book: GutenbergBook
  /** This reader's book id when the book is already in the Library. */
  inLibrary: string | null
  saved: boolean
  /** Signed out there is no list to save to; the book's page asks for an account. */
  signedIn: boolean
}) {
  const t = useTranslations('store')
  const author = book.authors[0] ?? null
  return (
    <div className="group relative h-[var(--shelf-pitch-item)] w-[var(--cover-w)]">
      <Link
        href={`/store/book/${book.id}`}
        aria-label={t('cover.label', {
          title: book.title,
          hasAuthor: author ? 'yes' : 'no',
          author: author ?? '',
          inLibrary: inLibrary ? 'yes' : 'no',
        })}
        className="group/link block focus-visible:outline-none"
      >
        <div className="lift relative h-[var(--cover-h)] w-[var(--cover-w)] overflow-hidden rounded-cover bg-ground-sunk shadow-[0_1px_0_var(--rule-strong)] group-focus-visible/link:outline group-focus-visible/link:outline-2 group-focus-visible/link:outline-offset-2 group-focus-visible/link:outline-[var(--focus)]">
          <StoreBookFace coverUrl={book.coverUrl} title={book.title} author={author} />
          {inLibrary ? (
            // A slip of paper laid in the book: a shape and a word, no colour.
            <span className="absolute inset-x-2 bottom-2 flex items-center justify-center gap-1 rounded-control bg-ground/95 px-2 py-1 font-text text-[0.75rem] font-semibold text-ink">
              <Check aria-hidden className="h-3.5 w-3.5 shrink-0" strokeWidth={2.5} />
              {t('cover.inLibrary')}
            </span>
          ) : null}
        </div>
        <p className="mt-[var(--shelf-gap-below)] line-clamp-2 font-text text-[0.9375rem] font-semibold leading-[1.3] text-ink [overflow-wrap:anywhere]">
          {book.title}
        </p>
        <p className="mt-0.5 truncate font-text text-[0.8125rem] text-ink-soft">{author ?? t('cover.unknownAuthor')}</p>
      </Link>
      {inLibrary || !signedIn ? null : (
        <div className="absolute right-1.5 top-1.5">
          <WantToReadToggle id={book.id} saved={saved} variant="icon" />
        </div>
      )}
    </div>
  )
}
