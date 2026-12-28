import type { ReactNode } from 'react'

/**
 * The page for when a page cannot be shown: an error, a missing book.
 *
 * In the product's own grammar - a heading in the display face, a line of
 * explanation, one way on - rather than the framework's unstyled default.
 * A reader who lands here should still recognise where they are.
 *
 * `word` names the kind of stop for whoever reads the call site; it is not
 * printed, because a kicker above the heading would only repeat it.
 */
export function Fallback({
  title,
  children,
  actions,
}: {
  word: string
  title: string
  children: ReactNode
  actions: ReactNode
  tone?: 'rule' | 'failed'
}) {
  return (
    <main className="grid min-h-[70vh] place-items-center px-5 py-16">
      <div className="m-rise w-full max-w-[30rem]">
        <h1 className="font-display text-[2rem] font-semibold leading-tight tracking-[-0.015em] text-ink [text-wrap:balance]">
          {title}
        </h1>
        <div className="mt-3 font-text text-[1.0625rem] leading-relaxed text-ink-soft">{children}</div>
        <div className="mt-7 flex flex-wrap gap-2.5">{actions}</div>
      </div>
    </main>
  )
}

export const FALLBACK_PRIMARY =
  'press inline-flex h-10 items-center rounded-control bg-ink px-4 font-text text-[0.9375rem] font-semibold text-ground hover:opacity-90'
export const FALLBACK_SECONDARY =
  'press inline-flex h-10 items-center rounded-control border border-rule-strong px-4 font-text text-[0.9375rem] text-ink hover:bg-ground-sunk'
