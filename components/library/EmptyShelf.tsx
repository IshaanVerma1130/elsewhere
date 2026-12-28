import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { AddEpubButton } from '@/components/library/AddEpubButton'
import { Ribbon } from '@/components/binding/Ribbon'
import { HOUSE_BOARD } from '@/lib/cloth/house'

const LINK =
  'font-text text-[0.9375rem] font-semibold text-ink underline decoration-rule-strong underline-offset-4 hover:decoration-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]'

/**
 * The shelf before anything is on it: a board of the house cloth with a
 * double foil rule and a ribbon, as the front of a bound book is lettered,
 * and a bookplate on it that says what this is and what happens next - the
 * next person here will not have built it. (It was endpapers in oxblood; the
 * lattice and the red were both set aside by the owner.)
 *
 * The routes out matter as much as the words: someone with no ebook to hand
 * has the Store, and /try is a book already narrated, so it costs nothing to
 * see what they are being asked to make.
 */
export function EmptyShelf({ sample }: { sample: boolean }) {
  const t = useTranslations('library')
  return (
    <section
      aria-labelledby="empty-shelf"
      className="m-rise relative isolate grid min-h-[min(34rem,70vh)] place-items-center overflow-hidden rounded-control px-4 py-12"
      style={{ background: HOUSE_BOARD }}
    >
      <span aria-hidden className="pointer-events-none absolute inset-3 -z-10 border border-[#d9b867]/60 sm:inset-4" />
      <span aria-hidden className="pointer-events-none absolute inset-[18px] -z-10 border border-[#d9b867]/30 sm:inset-[22px]" />
      <Ribbon tone="foil" className="absolute left-[10%] top-0 -z-10 h-20 w-7" />
      <div className="w-full max-w-[34rem] rounded-control border border-rule bg-ground px-6 py-8 text-center shadow-float sm:px-10 sm:py-10">
        <h2 id="empty-shelf" className="font-display text-[1.75rem] font-semibold leading-tight tracking-[-0.015em] text-ink">
          {t('emptyShelf.title')}
        </h2>
        <p className="mx-auto mt-3 max-w-[44ch] font-text text-[1.0625rem] leading-relaxed text-ink-soft">
          {t('emptyShelf.body')}
        </p>
        <div className="mt-7 flex flex-col items-center gap-3">
          <AddEpubButton primary />
          <p className="font-text text-[0.875rem] text-ink-faint">{t('upload.formats')}</p>
        </div>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 border-t border-rule pt-5">
          <Link href="/store" data-tour="free-books" className={LINK}>
            {t('emptyShelf.browseStore')}
          </Link>
          {sample ? (
            <Link href="/try" className={LINK}>
              {t('emptyShelf.hearFirst')}
            </Link>
          ) : null}
        </div>
      </div>
    </section>
  )
}
