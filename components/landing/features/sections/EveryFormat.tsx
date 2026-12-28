'use client'

import { useMemo, useState } from 'react'
import { useTranslations } from 'next-intl'
import { BookBoard } from '@/components/library/BookBoard'
import { CoverImage } from '@/components/library/CoverImage'
import { clothForTitle } from '@/lib/cloth/swatches'
import { NoteRef } from '@/components/landing/notes/NoteRef'
import { SHELF, type ShelfBook } from '@/components/landing/shelf/books'
import { FeatureSection } from '../FeatureSection'
import type { DemoStep } from '../useDemoLoop'

/**
 * Six formats the reader opens, each stood on one book. The book is only a
 * prop: the label names what the reader supports, not what that book came
 * in (the heading above the row says so).
 */
const FORMATS: { label: string; id: number; note?: 'comics' }[] = [
  { label: 'EPUB', id: 1342 },
  { label: 'MOBI', id: 103 },
  { label: 'AZW3', id: 215 },
  { label: 'FB2', id: 2591 },
  { label: 'PDF', id: 1514 },
  { label: 'CBZ / CBR', id: 3011, note: 'comics' },
]

const BOOKS: { label: string; note?: 'comics'; book: ShelfBook }[] = FORMATS.map((f) => ({
  label: f.label,
  note: f.note,
  book: SHELF.find((b) => b.id === f.id)!,
}))

/** How long each binding takes to settle, and the gap between them. */
const SETTLE_MS = 600
const STAGGER_MS = 280

/**
 * "Every format you own": six books drawn by the library's own BookBoard and
 * CoverImage (the Gutenberg cover over its cloth; ClothBinding if the
 * picture fails to load), each labelled with a format the reader opens. The loop sets
 * them down on the shelf one at a time (transform and opacity only), holds,
 * then lifts them all and starts again. Rendered whole before any script and
 * under reduced motion.
 */
export function EveryFormat() {
  const t = useTranslations('landing')
  // How many bindings have settled; all of them until the loop first runs.
  const [settled, setSettled] = useState(BOOKS.length)

  const steps = useMemo<DemoStep[]>(
    () => [
      {
        run: (signal) => {
          // Whatever stops the loop (pause, leaving view, a hidden tab)
          // lands on the full shelf, never a half-set or empty one.
          signal.addEventListener('abort', () => setSettled(BOOKS.length), { once: true })
          setSettled(0)
        },
        holdMs: 500,
      },
      ...BOOKS.map((_, i) => ({
        run: () => setSettled(i + 1),
        holdMs: i === BOOKS.length - 1 ? 4500 : STAGGER_MS,
      })),
    ],
    [],
  )

  return (
    <FeatureSection
      id="every-format"
      title={t('features.everyFormat.title')}
      flip
      lines={
        <p>
          {t.rich('features.everyFormat.line', { drm: () => <NoteRef id="drm" /> })}
        </p>
      }
      steps={steps}
      demo={
        <div className="border border-rule bg-ground-sunk p-4 sm:p-6">
          <p className="font-band text-sm font-semibold text-ink">{t('features.everyFormat.opens')}</p>
          <p className="mt-1 font-band text-xs text-ink-soft">
            {t('features.everyFormat.hint')}
          </p>
          <ul role="list" className="mt-5 grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3">
            {BOOKS.map(({ label, note, book }, i) => {
              const down = i < settled
              return (
                <li
                  key={label}
                  className="min-w-0 transition-[transform,opacity] ease-out motion-reduce:transition-none"
                  style={{
                    transform: down ? 'translateY(0)' : 'translateY(-14px)',
                    opacity: down ? 1 : 0,
                    transitionDuration: `${SETTLE_MS}ms`,
                  }}
                >
                  <div className="aspect-[2/3] w-full [--cover-h:100%] [--cover-w:100%]">
                    <BookBoard cloth={clothForTitle(book.title)}>
                      <CoverImage
                        imageId={null}
                        src={book.cover}
                        title={book.title}
                        author={book.author}
                        cloth={clothForTitle(book.title)}
                      />
                    </BookBoard>
                  </div>
                  <p className="mt-2 font-band text-sm font-semibold tracking-wide text-ink">
                    <span className="sr-only">{t('features.everyFormat.opens')} </span>
                    {label}
                    {note && <NoteRef id={note} first={false} />}
                  </p>
                </li>
              )
            })}
          </ul>
        </div>
      }
    />
  )
}
