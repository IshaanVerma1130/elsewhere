import { BRAND } from '@/lib/brand'

const GLYPH_E =
  'M54 0L54 62L103 70Q122 73 128 82.5Q134 92 134 121L134 585Q134 611 127.5 620Q121 629 101 632L54 639L54 701L555 701L590 525L517 509Q504 546 492 569.5Q480 593 464.5 606.5Q449 620 426.5 625Q404 630 371 630L274 630L274 393L343 393Q372 393 386.5 398Q401 403 408 419Q415 435 423 470L481 476L481 246L423 237Q417 272 410 289.5Q403 307 388 312.5Q373 318 343 318L274 318L274 71L394 71Q428 71 450.5 77Q473 83 488 97Q503 111 513.5 137Q524 163 534 201L609 201L584 0Z'

/**
 * The Elsewhere Brand Mark:
 * An editorial Literata serif "E" intertwined with the house oxblood silk ribbon.
 *
 * Adheres to DESIGN.md:
 * - Literata letterform matching the app's display typography
 * - Signature swallowtail ribbon in oxblood
 * - Foil accents for the bookbinder trim
 */
export function BrandMark({
  className = '',
  framed = false,
  label,
}: {
  className?: string
  framed?: boolean
  label?: string
}) {
  const accessibleLabel = label ?? `${BRAND.name} emblem`

  return (
    <svg
      viewBox="0 0 512 512"
      className={`shrink-0 select-none ${className}`}
      role="img"
      aria-label={accessibleLabel}
    >
      <defs>
        <filter id="bm-ribbon-depth" x="-40%" y="-30%" width="180%" height="160%">
          <feDropShadow dx="0" dy="4.5" stdDeviation="4.5" floodColor="#000000" floodOpacity="0.26" />
        </filter>
        <filter id="bm-arm-depth" x="-30%" y="-30%" width="160%" height="160%">
          <feDropShadow dx="0" dy="3.5" stdDeviation="3" floodColor="#000000" floodOpacity="0.28" />
        </filter>
        <linearGradient id="bm-silk-sheen" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#000000" stopOpacity="0.18" />
          <stop offset="20%" stopColor="#ffffff" stopOpacity="0.14" />
          <stop offset="65%" stopColor="#ffffff" stopOpacity="0.0" />
          <stop offset="100%" stopColor="#000000" stopOpacity="0.24" />
        </linearGradient>
        <linearGradient id="bm-foil-shine" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#f2dc98" />
          <stop offset="50%" stopColor="#d9b867" />
          <stop offset="100%" stopColor="#b69036" />
        </linearGradient>
      </defs>

      {framed && (
        <>
          <rect width="512" height="512" rx="112" fill="var(--ground, #f4f1ea)" />
          <rect
            x="28"
            y="28"
            width="456"
            height="456"
            rx="88"
            fill="none"
            stroke="url(#bm-foil-shine)"
            strokeWidth="2.4"
            strokeOpacity="0.6"
          />
          <rect
            x="37"
            y="37"
            width="438"
            height="438"
            rx="79"
            fill="none"
            stroke="url(#bm-foil-shine)"
            strokeWidth="0.9"
            strokeOpacity="0.4"
          />
          <g fill="url(#bm-foil-shine)" opacity="0.65">
            <polygon points="46,46 50,42 54,46 50,50" />
            <polygon points="466,46 470,42 474,46 470,50" />
            <polygon points="46,466 50,462 54,466 50,470" />
            <polygon points="466,466 470,462 474,466 470,50" />
          </g>
        </>
      )}

      <g transform="translate(125, 400) scale(0.42, -0.42)">
        {/* Layer 1: Ribbon body behind top/bottom arms */}
        <g filter="url(#bm-ribbon-depth)">
          <path d="M312 745 H396 V-128 L354 -72 L312 -128 Z" fill="var(--cloth, #6e1f26)" />
          <path d="M312 725 H396" stroke="#000000" strokeOpacity="0.25" strokeWidth="3" />
          <path
            d="M396 745 V-128 L354 -72 L312 -128 V745"
            fill="none"
            stroke="url(#bm-foil-shine)"
            strokeWidth="2.8"
            strokeOpacity="0.8"
          />
          <path d="M312 745 H396 V-128 L354 -72 L312 -128 Z" fill="url(#bm-silk-sheen)" />
        </g>

        {/* Layer 2: Literata Monogram 'E' */}
        <g filter="url(#bm-arm-depth)">
          <path d={GLYPH_E} fill="currentColor" />
        </g>

        {/* Layer 3: Interlocking ribbon drape over middle arm */}
        <g filter="url(#bm-ribbon-depth)">
          <path d="M312 408 H396 V304 H312 Z" fill="var(--cloth, #6e1f26)" />
          <path d="M396 408 V304" stroke="url(#bm-foil-shine)" strokeWidth="2.8" strokeOpacity="0.8" />
          <path d="M312 408 H396 V304 H312 Z" fill="url(#bm-silk-sheen)" />
        </g>
      </g>
    </svg>
  )
}
