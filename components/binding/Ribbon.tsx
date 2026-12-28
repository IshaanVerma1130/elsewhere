/**
 * The ribbon: the one mark for where a reader stopped.
 *
 * A silk bookmark, the way a bound book keeps its place. It appears wherever
 * "your place" is meant - on a cover in the library, as the way back to the
 * narration - and means nothing else, so it can stand in for a percentage
 * without a word.
 *
 * Drawn as silk rather than as a strip: the edges wander a little, it
 * gathers where it leaves the page and widens as it hangs, a crease runs
 * down its length with a soft light along the other side, and it ends in a
 * swallowtail whose two tails are cut at slightly different lengths. The
 * viewBox is the old 12 x 36, so every place that sizes it still fits.
 *
 * `tone`: `foil` on cloth (a ribbon the colour of the cloth it lies on
 * would vanish), `cloth` on the page, where it takes the book's binding.
 * Decorative by default; give it a `label` when it is the only carrier of
 * the place.
 */
export function Ribbon({
  tone = 'cloth',
  className = '',
  label,
}: {
  tone?: 'cloth' | 'foil'
  className?: string
  label?: string
}) {
  return (
    <svg
      viewBox="0 0 12 36"
      className={`ribbon shrink-0 ${tone === 'foil' ? 'text-foil' : 'text-cloth'} ${className}`}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      {/* The silk: wandering edges, widening as it hangs, a curved swallowtail. */}
      <path
        d="M1.6 0 C3.4 7 3 12 2.2 18 S0.6 29 0.3 36 Q3.2 33.4 5.4 29.4 Q8 33.6 11.2 34.8 C12 29 10.6 24 11.2 18 S12 7 10.4 0 Z"
        fill="currentColor"
      />
      {/* The crease: the half of the silk turned from the light. */}
      <path
        d="M5.8 0 C6.6 7 6.2 12 5.6 18 S5.4 24 5.4 29.4 Q8 33.6 11.2 34.8 C12 29 10.6 24 11.2 18 S12 7 10.4 0 Z"
        fill="#000"
        fillOpacity="0.16"
      />
      {/* The light along the turned edge. */}
      <path d="M3.5 2 C4.5 8 4.1 13 3.5 20" fill="none" stroke="#fff" strokeOpacity="0.22" strokeWidth="0.8" strokeLinecap="round" />
      {/* Where the silk goes into the book: a curved lip of shade. */}
      <path d="M1.6 0 H10.4 V1.7 Q6 3.1 1.6 1.9 Z" fill="#000" fillOpacity="0.22" />
    </svg>
  )
}
