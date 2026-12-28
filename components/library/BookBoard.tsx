import type { ReactNode } from 'react'
import { clothStyle, type ClothId } from '@/lib/cloth/swatches'

/**
 * The board a book stands on in the library: its cloth, the cover's size
 * from the shelf's variables, and the hairline under it. BookCard puts the
 * cover (and the run bar) inside; the landing page's format row reuses it.
 */
export function BookBoard({ cloth, children }: { cloth: ClothId; children: ReactNode }) {
  return (
    <div
      data-cover
      className="cloth lift relative h-[var(--cover-h)] w-[var(--cover-w)] overflow-hidden rounded-cover bg-cloth shadow-[0_1px_0_var(--rule-strong)] group-focus-visible/link:outline group-focus-visible/link:outline-2 group-focus-visible/link:outline-offset-2 group-focus-visible/link:outline-[var(--focus)]"
      style={clothStyle(cloth)}
    >
      {children}
    </div>
  )
}
