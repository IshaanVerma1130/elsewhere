import { BRAND } from '@/lib/brand'
import { HOUSE_CLOTH } from '@/lib/cloth/house'
import { BrandMark } from './BrandMark'

/**
 * The wordmark: the name set in the reading face's display cut.
 *
 * Live text, not artwork, so renaming the product (lib/brand.ts) renames
 * this too. The house binding is bottle green on light grounds and charcoal on dark (lib/cloth/house.ts).
 */
export function Wordmark({
  className = '',
  withMark = false,
  markOnly = false,
}: {
  className?: string
  withMark?: boolean
  markOnly?: boolean
}) {
  if (markOnly) {
    return (
      <span className={`cloth inline-flex items-center ${className}`} style={HOUSE_CLOTH}>
        <BrandMark className="h-[1.25em] w-[1.25em] text-ink" />
      </span>
    )
  }

  return (
    <span className={`cloth inline-flex items-center gap-[0.25em] ${className}`} style={HOUSE_CLOTH}>
      {withMark && <BrandMark className="mr-[0.05em] h-[1.15em] w-[1.15em] text-ink" />}
      <span className="font-display font-medium tracking-[-0.02em] text-ink">{BRAND.name}</span>
    </span>
  )
}
