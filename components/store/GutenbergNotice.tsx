import { Info } from 'lucide-react'
import { getTranslations } from 'next-intl/server'
import { gutenbergDown } from '@/lib/gutenberg/health'

/**
 * A notice at the top of every Store page while Project Gutenberg is down.
 *
 * Shown when lib/gutenberg/health.ts finds a cover or a book unreachable
 * (or STORE_GUTENBERG_DOWN=true forces it). Covers already fall back to a
 * cloth binding when the image fails, so the notice only has to say why the
 * art is plain and why a book will not add.
 */
export async function GutenbergNotice() {
  if (!gutenbergDown()) return null
  const t = await getTranslations('store')
  return (
    <div
      role="status"
      className="mb-6 flex items-start gap-3 rounded-control border border-rule-strong bg-ground-sunk px-4 py-3 font-text text-[0.9375rem] leading-relaxed text-ink"
    >
      <Info aria-hidden className="mt-0.5 h-4 w-4 flex-none text-ink-soft" />
      <p>{t('gutenbergDown.message')}</p>
    </div>
  )
}
