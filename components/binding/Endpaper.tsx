import { useId } from 'react'

/**
 * Endpapers: the patterned sheet inside a book's boards.
 *
 * The one decoration in the system, used where there is nothing else to
 * show - an empty shelf, sign-in, a book still loading - and always in a
 * cloth (the element it sits in must carry `cloth` and clothStyle()). A
 * quiet lattice rather than marbling: it should read as paper at a
 * glance, and as pattern only when you look.
 */
export function Endpaper({ className = '' }: { className?: string }) {
  const id = useId()
  return (
    <svg aria-hidden className={`pointer-events-none absolute inset-0 h-full w-full ${className}`}>
      <defs>
        <pattern id={id} width="18" height="18" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="18" height="18" fill="var(--cloth)" />
          <path d="M0 9H18M9 0V18" stroke="var(--on-cloth)" strokeOpacity="0.09" strokeWidth="1" />
          <circle cx="9" cy="9" r="1.4" fill="var(--on-cloth)" fillOpacity="0.14" />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill={`url(#${id})`} />
    </svg>
  )
}
