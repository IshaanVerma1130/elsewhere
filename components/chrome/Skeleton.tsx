/**
 * What a page looks like before it has arrived.
 *
 * The book page is server-rendered on demand and heavy: a long book is a
 * lot of text to fetch and lay out. With nothing here, pressing a cover did
 * nothing at all until the whole page landed - which reads as a dead click.
 * These draw the page's own bands and rules in their resting places, so the
 * arrival is the page filling in rather than a page replacing another.
 *
 * The bars breathe (opacity only) rather than shimmer: a sweeping gradient
 * would be a material this printed world does not have.
 */
export function SkeletonHead({ band = false }: { band?: boolean }) {
  return (
    <header className="sticky top-0 z-30 border-b border-rule bg-ground">
      <div className="mx-auto flex max-w-5xl items-center gap-4 px-5 py-3 sm:px-8">
        <span className="h-3 w-14 rounded-cover bg-ground-sunk skeleton" />
        <span aria-hidden className="h-4 w-px shrink-0 bg-rule" />
        <div className="flex-1 space-y-1.5">
          <span className="block h-3.5 w-1/2 max-w-sm rounded-cover bg-ground-sunk skeleton" />
          <span className="block h-2.5 w-1/4 max-w-[10rem] rounded-cover bg-ground-sunk skeleton" />
        </div>
        <span className="h-8 w-8 rounded-control bg-ground-sunk skeleton" />
        <span className="h-8 w-8 rounded-control bg-ground-sunk skeleton" />
      </div>
      {band ? <div className="m-print h-[30px] bg-rule-strong" /> : <div className="m-print h-[3px] bg-rule-strong" />}
    </header>
  )
}

export function SkeletonLines({ count, widths }: { count: number; widths?: string[] }) {
  return (
    <div className="space-y-4">
      {Array.from({ length: count }, (_, i) => (
        <span
          key={i}
          className="block h-3.5 rounded-cover bg-ground-sunk skeleton"
          style={{ width: widths?.[i % widths.length] ?? '100%', animationDelay: `${i * 70}ms` }}
        />
      ))}
    </div>
  )
}
