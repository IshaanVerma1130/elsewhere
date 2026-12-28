import { useId } from 'react'

/**
 * The book's own bookmark, drawn the way a bound book has one: sewn in at
 * the head of the spine, just right of it, folded over the top edge and let
 * hang down the right page, ending in a swallowtail. It is grosgrain, not a
 * strip: fine ribs across the weave, a diagonal twill, a lit selvedge down
 * each edge, a barrel of shade across the width, and a darker, shorter
 * stretch where it lies on the head of the pages before the fold.
 *
 * Sized in cqw of the book (.bk), so it scales with it. One viewBox unit is
 * 0.3cqw; the page's head edge is at y = 9.3 (4cqw of board, less this
 * box's 1.2cqw offset). Decorative, like the rest of the book model.
 */
export function BookRibbon({ className = '' }: { className?: string }) {
  const id = useId().replace(/:/g, '')
  const band =
    'M5.4 2 C4.4 12 4 22 4.6 32 S6.4 52 6 60 S5.2 66 4.9 68.6 L9.4 63.6 L14.6 67.6 C15.6 60 15.8 52 15.4 44 S13.8 24 14 14 S15 6 15 2 Q10 0.4 5.4 2 Z'
  return (
    <svg viewBox="0 0 20 70" className={className} aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={`${id}b`} x1="0" x2="1">
          <stop offset="0" stopColor="#000" stopOpacity="0.26" />
          <stop offset="0.22" stopColor="#fff" stopOpacity="0.16" />
          <stop offset="0.55" stopColor="#fff" stopOpacity="0" />
          <stop offset="1" stopColor="#000" stopOpacity="0.3" />
        </linearGradient>
        <linearGradient id={`${id}f`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#000" stopOpacity="0.38" />
          <stop offset="1" stopColor="#000" stopOpacity="0.18" />
        </linearGradient>
        <pattern id={`${id}r`} width="4" height="0.8" patternUnits="userSpaceOnUse">
          <rect width="4" height="0.4" fill="#000" fillOpacity="0.13" />
        </pattern>
        <pattern id={`${id}t`} width="1.2" height="1.2" patternUnits="userSpaceOnUse" patternTransform="rotate(32)">
          <rect width="0.45" height="1.2" fill="#fff" fillOpacity="0.1" />
        </pattern>
        <clipPath id={`${id}c`}>
          <path d={band} />
        </clipPath>
      </defs>
      <path d={band} fill="#d9b867" />
      <g clipPath={`url(#${id}c)`}>
        <rect width="20" height="70" fill={`url(#${id}r)`} />
        <rect width="20" height="70" fill={`url(#${id}t)`} />
        <rect width="20" height="70" fill={`url(#${id}b)`} />
        {/* The selvedge: a lit thread just inside each edge. */}
        <path d="M6.5 2 C5.6 12 5.2 22 5.8 32 S7.4 52 7 60" fill="none" stroke="#fff" strokeOpacity="0.3" strokeWidth="0.35" />
        <path d="M13.8 2 C14 8 13 16 12.9 24 S14.4 44 14.4 56" fill="none" stroke="#fff" strokeOpacity="0.22" strokeWidth="0.35" />
        {/* Over the head of the pages: in shade, before the fold. */}
        <rect width="20" height="9.3" fill={`url(#${id}f)`} />
        {/* The fold, a bright turn and the shade it throws down the page. */}
        <rect y="9.3" width="20" height="0.7" fill="#fff" fillOpacity="0.34" />
        <rect y="10" width="20" height="2.6" fill="#000" fillOpacity="0.1" />
        {/* The cut tails, a little darker where the silk is turned. */}
        <path d="M9.2 63.4 L14.6 67.6 L14.8 60 L9.2 60 Z" fill="#000" fillOpacity="0.1" />
      </g>
    </svg>
  )
}
