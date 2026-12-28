'use client'

import { useEffect, useRef, useState } from 'react'
import { Check } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { nextRollStep } from '@/lib/storage/roll'

export type RollLine = { chunkId: string; index: number; opening: string }

function reducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
}

function documentVisible(): boolean {
  return typeof document === 'undefined' || document.visibilityState === 'visible'
}

/**
 * Three passages in a masked window (spec §12, "The transfer panel"): the
 * one just finished above, the one uploading now in the middle, the next
 * below. When the middle is confirmed its tick draws and the column rolls
 * up one line - the way the page moves under the narration (DESIGN.md's
 * Roll Rule, the one exception to the One Direction Rule).
 *
 * `nextRollStep`/`HOLD_MS` (lib/storage/roll.ts, tested in roll.test.ts) own
 * the pacing: every line holds at least 350ms, a backlog speeds the roll to
 * 220ms, and past three it skips ahead with a `+N` marker instead of queuing
 * animations - so a burst of confirmations never strobes.
 */
export function TransferRoll({
  lines,
  confirmed,
  currentProgress,
  active,
}: {
  lines: RollLine[] // the passages confirmed so far, in the order they moved, then the one moving now
  confirmed: number // how many are confirmed
  currentProgress: number // 0-1 for the passage uploading now
  /**
   * Fix round 1, issue 5: the Studio sheet is open. `AudioStudioDrawer`
   * keeps its children mounted while visually closed (so an export in
   * progress survives closing the sheet), which left this ticking its
   * 60ms poll and calling the Web Animations API behind a closed dialog,
   * and again whenever the tab itself went to the background - neither of
   * which the reader could ever see. Combined here with the tab's own
   * `visibilitychange`, the same "stops when hidden or offscreen" rule
   * the band's hatch drift already follows (`app/globals.css`).
   */
  active: boolean
}) {
  const t = useTranslations('storage')
  const [shown, setShown] = useState(confirmed) // index of the middle line
  const [skipped, setSkipped] = useState(0)
  const last = useRef(0)
  const column = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(documentVisible)

  useEffect(() => {
    if (typeof document === 'undefined') return
    const onVisibility = () => setVisible(documentVisible())
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [])

  const running = active && visible

  useEffect(() => {
    // No interval at all while inactive - not merely a skipped tick, since
    // even an idle setInterval means 60ms of wake-ups and a live WAAPI
    // reference to a hidden node. `last.current` is deliberately left
    // untouched: the first tick after `running` returns true sees a large
    // `performance.now() - last.current` and a `confirmed - shown` backlog
    // that may have grown a long way while this was off, and
    // `nextRollStep`'s own backlog>3 branch already collapses that into
    // ONE jump with a `+N` marker rather than animating through every
    // missed line - so no separate "catch up" step is needed here.
    if (!running) return
    const id = setInterval(() => {
      const step = nextRollStep(confirmed - shown, performance.now() - last.current)
      if (!step) return
      last.current = performance.now()
      const el = column.current
      if (el && typeof el.animate === 'function') {
        el.animate(
          reducedMotion()
            ? [{ opacity: 0.4 }, { opacity: 1 }]
            : [{ transform: 'translateY(2.25rem)' }, { transform: 'translateY(0)' }],
          { duration: step.durationMs, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' },
        )
      }
      setSkipped(step.skipped)
      setShown((s) => s + step.advance)
    }, 60)
    return () => clearInterval(id)
  }, [running, confirmed, shown])

  const window3 = [lines[shown - 1], lines[shown], lines[shown + 1]]
  return (
    <div aria-hidden className="roll-mask relative h-[6.75rem] overflow-hidden">
      <div ref={column} className="flex flex-col">
        {window3.map((line, i) =>
          line ? (
            // Keyed by position in the sequence, not chunk id: a move carries
            // every voice, so the same passage can appear twice in a row.
            <div
              key={shown - 1 + i}
              className={`flex h-9 items-center gap-3 ${i === 1 ? 'text-ink' : 'text-ink-faint'}`}
            >
              <span className="w-4 shrink-0">
                {i === 0 ? <Check aria-hidden className="h-3.5 w-3.5 text-ready" /> : null}
              </span>
              <span className="shrink-0 font-text text-xs font-semibold tnum">{t('roll.passage', { number: String(line.index + 1) })}</span>
              <span className="relative min-w-0 truncate font-text text-sm italic">
                {line.opening}
                {i === 1 ? (
                  <span
                    aria-hidden
                    className="absolute inset-x-0 -bottom-0.5 h-px origin-left bg-cut transition-transform duration-150"
                    style={{ transform: `scaleX(${currentProgress})` }}
                  />
                ) : null}
              </span>
            </div>
          ) : (
            <div key={`empty-${i}`} className="h-9" />
          ),
        )}
      </div>
      {skipped > 0 ? (
        <span className="absolute right-0 top-1 font-band text-[10px] text-ink-faint tnum">+{skipped}</span>
      ) : null}
    </div>
  )
}
