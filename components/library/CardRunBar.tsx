'use client'

import { useTranslations } from 'next-intl'
import { useRunStore } from '@/stores/runStore'

/**
 * The shelf's sign that this book is the one generating: a thin bar along
 * the foot of its cover, filled as far as the run has got. The card is a
 * server render; this is the one live part of it, read from the run store.
 * Nothing at all for every other book, and once the run is over.
 */
export function CardRunBar({ bookId }: { bookId: string }) {
  const t = useTranslations('library')
  const fraction = useRunStore((s) =>
    s.bookId === bookId && s.phase !== 'idle' ? (s.total > 0 ? Math.min(1, s.ready / s.total) : 0) : null,
  )
  if (fraction === null) return null
  return (
    <span
      role="progressbar"
      aria-label={t('cardRunBar.generating')}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(fraction * 100)}
      className="absolute inset-x-0 bottom-0 h-[3px] bg-ground/70"
    >
      <span
        className="block h-full origin-left bg-cut transition-transform duration-700 ease-[var(--ease-out)]"
        style={{ transform: `scaleX(${fraction})` }}
      />
    </span>
  )
}
