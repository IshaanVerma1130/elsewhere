import { clothStyle, type ClothId } from '@/lib/cloth/swatches'

/**
 * A book with no cover art, bound in its cloth: the title stamped near the
 * head, the author at the foot, and two stamped rules framing the board -
 * the way a cloth edition is lettered when it has no jacket.
 *
 * The stamp is foil on deep cloth and the cloth's own text tone on bright
 * cloth (`--stamp`, globals.css), because foil only holds contrast on the
 * deep tones. The title is set large and bold enough to count as large
 * text, which is the floor foil is measured against.
 *
 * Decorative to assistive tech: whatever wraps it names the book.
 */
export function ClothBinding({
  title,
  author,
  cloth,
  compact = false,
  className = '',
}: {
  title: string
  author: string | null
  cloth: ClothId
  /** Smaller than the shelf's scale: the title drops below foil's large-text floor, so it is set in the cloth's text tone. */
  compact?: boolean
  className?: string
}) {
  return (
    <div
      aria-hidden
      className={`cloth relative flex h-full w-full flex-col bg-cloth px-[9%] py-[11%] text-center ${className}`}
      style={clothStyle(cloth)}
    >
      {/* The board's frame: a stamped double rule, inset from the edge. */}
      <span className="pointer-events-none absolute inset-[5%] border border-[var(--stamp)] opacity-60" />
      <span className="pointer-events-none absolute inset-[7%] border border-[var(--stamp)] opacity-35" />
      <p
        className={`relative line-clamp-5 font-display font-bold leading-[1.15] tracking-[-0.01em] [overflow-wrap:anywhere] [text-wrap:balance] ${compact ? 'text-[0.8125rem] text-on-cloth' : 'text-[1.2rem] text-[var(--stamp)]'}`}
      >
        {title}
      </p>
      <span aria-hidden className="relative mx-auto my-[9%] h-px w-1/4 bg-[var(--stamp)] opacity-70" />
      {author && !compact ? (
        <p className="relative mt-auto line-clamp-2 font-text text-[0.8125rem] leading-snug text-on-cloth [overflow-wrap:anywhere]">
          {author}
        </p>
      ) : null}
    </div>
  )
}
