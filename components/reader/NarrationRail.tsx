'use client'

import type { Ref } from 'react'
import { AudioLines } from 'lucide-react'
import { useTranslations } from 'next-intl'
import type { RailPlacement } from '@/lib/reader/rail-placement'

/**
 * The line being narrated, kept in the right margin once the passage itself
 * has scrolled out of view.
 *
 * The point is continuity: looking ahead in the text should not mean losing
 * track of where the narration has got to. It renders only when the real line
 * is off screen, because beside the passage it would be the same words twice.
 *
 * Fixed to the viewport rather than added as a third grid column: a column
 * would take its width from the reading measure at every size, and the
 * measure is the one thing on this page that should not move.
 *
 * Anchored to the text column's MEASURED right edge, 16px out, and as wide
 * as the margin beyond it allows (see railPlacement). It was anchored to
 * the viewport edge once, which put it over the text; then to an assumed
 * 64rem column behind a 1560px breakpoint, which hid it at 1280-1512
 * though the real column left room. The caller hides it when there is
 * none.
 */
export function NarrationRail({
  text,
  onClick,
  placement,
  ref,
}: {
  text: string
  onClick: () => void
  placement: RailPlacement
  ref?: Ref<HTMLElement>
}) {
  const t = useTranslations('reader')
  return (
    <aside
      ref={ref}
      aria-hidden
      data-chrome
      style={{ left: placement.left, width: placement.width, top: placement.top }}
      className="m-from-left fixed z-30"
    >
      <button
        type="button"
        onClick={onClick}
        tabIndex={-1}
        className="group w-full border-l border-rule bg-ground py-1 pl-3 text-left transition-colors duration-300 hover:bg-ground-sunk"
      >
        <span className="mb-1.5 flex items-center gap-1.5 font-text text-[13px] text-ink-faint">
          <AudioLines aria-hidden className="h-3 w-3 text-reading" />
          {/* Not the chapter title: the running head names the chapter and
              the contents list marks it, so repeating it here would be the
              third statement of the same fact. What this rail uniquely
              answers is which LINE. */}
          {t('narrationRail.currentLine')}
        </span>
        {/*
          Clamped rather than scrolled: this is a glance, not a second reading
          surface, and a box that grows with the sentence would shift the
          margin every few seconds.
        */}
        {/* Keyed on the line, so each new sentence fades up in place
            rather than the words being swapped under the eye. */}
        <span
          key={text}
          className="m-fade line-clamp-6 block break-words text-[15px] leading-[1.6] text-ink-soft transition-colors group-hover:text-ink [animation-duration:380ms]"
        >
          {text}
        </span>
      </button>
    </aside>
  )
}
