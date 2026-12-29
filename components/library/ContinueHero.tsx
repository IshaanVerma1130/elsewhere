import { ArrowRight } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { Ribbon } from '@/components/binding/Ribbon'
import { CoverImage } from './CoverImage'
import { clothStyle, type ClothId } from '@/lib/cloth/swatches'
import { formatLeft } from './BookCard'
import { OpenBook } from './OpenBook'

/**
 * The top of the shelf for a reader coming back: the book they were last
 * in, laid open in its own cloth, with where they stopped and one way back
 * in. The book page opens at the saved place by itself.
 */
export function ContinueHero({
  id,
  title,
  author,
  cloth,
  coverImageId,
  chapterTitle,
  remainingMs,
}: {
  id: string
  title: string
  author: string | null
  cloth: ClothId
  coverImageId: string | null
  chapterTitle: string | null
  remainingMs: number | null
}) {
  const t = useTranslations('library')
  const left =
    typeof remainingMs === 'number' && remainingMs > 0 ? t('card.timeLeft', { time: formatLeft(remainingMs, t) }) : null
  return (
    <section
      aria-label={t('continueHero.label')}
      className="cloth relative overflow-hidden rounded-control bg-cloth text-on-cloth"
      style={clothStyle(cloth)}
    >
      {/* A strip, not a poster: on a phone it is one row the height of a
          small cover, so the shelf starts on the first screen. The title
          takes two lines at most, whatever the book calls itself. */}
      <OpenBook
        href={`/books/${id}`}
        className="group flex items-center gap-4 p-3.5 focus-visible:outline-none sm:gap-6 sm:p-5 [&:focus-visible]:outline [&:focus-visible]:outline-2 [&:focus-visible]:-outline-offset-4 [&:focus-visible]:outline-on-cloth"
      >
        <span className="relative shrink-0">
          <span
            data-cover
            className="block h-[4.5rem] w-12 overflow-hidden rounded-cover shadow-float sm:h-[7.5rem] sm:w-20"
          >
            <CoverImage imageId={coverImageId} title={title} author={author} cloth={cloth} compact lazy={false} />
          </span>
          {/* The ribbon, stamped: one the colour of the cloth it lies on would vanish. */}
          <Ribbon tone="foil" className="absolute -bottom-2 right-2 h-6 w-2 text-[var(--stamp)]! sm:-bottom-3 sm:right-3 sm:h-8 sm:w-2.5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 font-display text-[1.0625rem] font-semibold leading-snug tracking-[-0.01em] [overflow-wrap:anywhere] sm:text-[clamp(1.25rem,1rem+0.8vw,1.75rem)] sm:leading-[1.2]">
            {title}
          </span>
          <span className="mt-1 block truncate font-text text-[0.875rem] opacity-90 sm:text-[0.9375rem]">
            {[author, chapterTitle].filter(Boolean).join(' · ')}
            {left ? (
              <>
                {author || chapterTitle ? ' · ' : null}
                <span className="font-band tnum">{left}</span>
              </>
            ) : null}
          </span>
          <span className="mt-2 hidden items-center gap-1.5 font-text text-[0.9375rem] font-semibold underline decoration-on-cloth/40 underline-offset-4 transition-[gap] duration-300 ease-[var(--ease-out)] group-hover:gap-2.5 group-hover:decoration-on-cloth sm:inline-flex">
            {t('continueHero.label')}
            <ArrowRight aria-hidden className="h-4 w-4" />
          </span>
        </span>
        {/* The phone keeps only the arrow: the whole strip is the link. */}
        <ArrowRight aria-hidden className="h-5 w-5 shrink-0 opacity-80 sm:hidden" />
      </OpenBook>
    </section>
  )
}
