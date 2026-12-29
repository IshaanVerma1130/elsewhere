'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { AddToLibraryButton } from '@/components/store/AddToLibraryButton'
import { WantToReadToggle } from '@/components/store/WantToReadToggle'
import { ClothBinding } from '@/components/binding/ClothBinding'
import { clothForTitle } from '@/lib/cloth/swatches'

export type WantBook = { gutenbergId: number; title: string; author: string | null }

const focusRing =
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]'

/**
 * Store books saved for later. Adding one moves it to the shelf (the
 * server drops the row in the same request, and the route refreshes);
 * removing one takes it off here at once.
 */
export function WantToReadGrid({ books }: { books: WantBook[] }) {
  const t = useTranslations('library')
  const router = useRouter()
  const [removed, setRemoved] = useState<Set<number>>(new Set())
  const shown = books.filter((b) => !removed.has(b.gutenbergId))

  if (shown.length === 0) {
    return (
      <p className="mt-10 font-text text-[1.0625rem] leading-relaxed text-ink-soft">
        {t.rich('wantGrid.empty', {
          link: (c) => (
            <Link href="/store" className={`font-semibold text-ink underline decoration-rule-strong underline-offset-4 hover:decoration-ink ${focusRing}`}>
              {c}
            </Link>
          ),
        })}
      </p>
    )
  }

  return (
    // A taller caption than the shelf's: each book carries its Add button.
    <ul className="cover-shelf shelf-board mt-8 [--caption-h:7.5rem]">
      {shown.map((b) => (
        <li key={b.gutenbergId} className="relative h-[var(--shelf-pitch-item)] min-w-0">
          <Link href={`/store/book/${b.gutenbergId}`} className={`group block rounded-control ${focusRing}`}>
            <Cover id={b.gutenbergId} title={b.title} author={b.author} />
            <p className="mt-[var(--shelf-gap-below)] line-clamp-2 font-text text-[0.9375rem] font-semibold leading-[1.3] text-ink [overflow-wrap:anywhere]">
              {b.title}
            </p>
            <p className="mt-0.5 truncate font-text text-[0.8125rem] text-ink-soft">{b.author ?? t('card.unknownAuthor')}</p>
          </Link>
          <div className="absolute right-1.5 top-1.5">
            <WantToReadToggle
              id={b.gutenbergId}
              saved
              variant="icon"
              label={t('wantGrid.remove')}
              onChange={(saved) => {
                if (saved) return
                // Gone from the grid at once; the refresh brings the tab's count down too.
                setRemoved((r) => new Set(r).add(b.gutenbergId))
                router.refresh()
              }}
            />
          </div>
          <div className="mt-2">
            <AddToLibraryButton id={b.gutenbergId} title={b.title} inLibrary={null} size="small" />
          </div>
        </li>
      ))}
    </ul>
  )
}

/** Through the cover proxy; the book's cloth binding when there is none. */
function Cover({ id, title, author }: { id: number; title: string; author: string | null }) {
  const [broken, setBroken] = useState(false)
  const img = useRef<HTMLImageElement | null>(null)
  // As CoverImage: a failure before hydration never reaches onError.
  useEffect(() => {
    const el = img.current
    if (el && el.complete && el.naturalWidth === 0) setBroken(true)
  }, [id])
  return (
    <div className="lift h-[var(--cover-h)] w-[var(--cover-w)] overflow-hidden rounded-cover bg-ground-sunk shadow-[0_1px_0_var(--rule-strong)]">
      {broken ? (
        <ClothBinding title={title} author={author} cloth={clothForTitle(title)} />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          ref={img}
          src={`/api/gutenberg/${id}/cover`}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setBroken(true)}
          className="h-full w-full object-cover"
        />
      )}
    </div>
  )
}
