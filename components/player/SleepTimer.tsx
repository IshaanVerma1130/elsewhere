'use client'

import { useEffect, useRef, useState } from 'react'
import { Timer } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { usePresence } from '@/hooks/usePresence'
import { SLEEP_OPTIONS, type SleepSetting } from '@/hooks/useSleepTimer'

/** A hairline. Anything heavier reads as a border the pill did not have. */
const RING_STROKE = 1

/**
 * Until the first measurement lands, assume the pill is as wide as it is
 * tall - `h-8`, so 32 - which draws a circle at the right height rather
 * than a stadium at the wrong one. One frame, and never a wrong height.
 */
const PILL_FALLBACK = { w: 36, h: 36 }

/**
 * The time left, traced around the pill.
 *
 * The pill is a stadium, not a circle: `h-8 rounded-full` with a width that
 * changes when the label appears, so a conic gradient has nothing to grip.
 * A `<rect>` with `rx` at half its height is the same shape by construction.
 *
 * `pathLength="1"` normalises the outline to one unit, so the dash offset is
 * the fraction itself - no perimeter arithmetic, and no rounding error from
 * the two arcs. The rect is inset by half the stroke so the line sits inside
 * the pill's own edge instead of being clipped by it.
 */
function CountdownRing({ fraction, w, h }: { fraction: number; w: number; h: number }) {
  const inset = RING_STROKE / 2
  const innerH = Math.max(RING_STROKE, h - RING_STROKE)
  return (
    <svg
      data-testid="sleep-timer-ring"
      aria-hidden
      width={w}
      height={h}
      viewBox={`0 0 ${w} ${h}`}
      className="pointer-events-none absolute inset-0"
    >
      <rect
        x={inset}
        y={inset}
        width={Math.max(RING_STROKE, w - RING_STROKE)}
        height={innerH}
        rx={innerH / 2}
        fill="none"
        strokeWidth={RING_STROKE}
        pathLength={1}
        strokeDasharray={1}
        strokeDashoffset={1 - fraction}
        // The timer ticks once a second, so without a transition of the same
        // length the ring would jump a degree at a time. Linear, because it
        // is measuring time and time does not ease.
        className="stroke-ink-faint transition-[stroke-dashoffset] duration-1000 ease-linear motion-reduce:transition-none"
      />
    </svg>
  )
}

/**
 * Stop playing, later.
 *
 * A popover rather than a row of buttons: this is set once a night and
 * never again, and it must not take permanent width from a band that is
 * already one row at every size.
 *
 * When armed it shows the time remaining in the button itself, because a
 * timer you cannot see is one you set twice.
 */
export function SleepTimer({
  setting,
  remainingMs,
  onSet,
  canStopAtChapter,
}: {
  setting: SleepSetting
  remainingMs: number | null
  onSet: (s: SleepSetting) => void
  canStopAtChapter: boolean
}) {
  const t = useTranslations('player')
  const [open, setOpen] = useState(false)
  const armed = setting.kind !== 'off'
  const pillRef = useRef<HTMLButtonElement>(null)
  const [pill, setPill] = useState(PILL_FALLBACK)

  // The pill's width is its content's: an icon alone when idle, an icon and
  // a label when armed. Measured rather than assumed, the way the transport
  // measures its own height - see usePublishedBarHeight.
  useEffect(() => {
    const el = pillRef.current
    if (!el) return
    const measure = () => {
      const { width, height } = el.getBoundingClientRect()
      if (width <= 0 || height <= 0) return
      setPill((prev) => (prev.w === width && prev.h === height ? prev : { w: width, h: height }))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  // Only `minutes` has a total, so only `minutes` has a proportion. Chapter
  // mode is a boundary, not a duration.
  const fraction =
    setting.kind === 'minutes' && remainingMs !== null
      ? Math.min(1, Math.max(0, remainingMs / (setting.minutes * 60_000)))
      : null

  const choose = (s: SleepSetting) => {
    onSet(s)
    setOpen(false)
  }

  // Closes the way every other menu here does: a click away, or Escape -
  // which hands focus back to the button that opened it. Before, the only
  // way out was to choose something.
  const wrap = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false)
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setOpen(false)
      pillRef.current?.focus()
    }
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('keydown', escape)
    }
  }, [open])
  const menu = usePresence<HTMLDivElement>(open, { direction: 'down' })

  // Said plainly: "12m", or "End of chapter" where "ch" used to be.
  const readout =
    setting.kind === 'chapter'
      ? t('sleep.endOfChapter')
      : remainingMs !== null
        ? t('sleep.minutesShort', { minutes: Math.ceil(remainingMs / 60_000) })
        : ''

  return (
    <div ref={wrap} className="relative shrink-0">
      <button
        ref={pillRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label={armed ? t('sleep.on') : t('sleep.set')}
        data-tip={
          !armed
            ? t('sleep.set')
            : setting.kind === 'chapter'
              ? t('sleep.stopsAtChapter')
              : t('sleep.stopsIn', { time: readout })
        }
        data-tip-side="top"
        // An outlined pill, the same height and shape as the speed control
        // it pairs with at the other end of the band.
        className={`press relative inline-flex h-9 min-w-9 items-center justify-center gap-2 rounded-control border px-2.5 ${
          armed
            ? 'border-rule-strong bg-ground-sunk text-ink'
            : 'border-rule text-ink-soft hover:border-rule-strong hover:bg-ground-sunk hover:text-ink'
        }`}
      >
        {/* Decorative, and deliberately so: the "10m" beside it already says
            everything the ring says, so a screen reader gains nothing and
            the ring is never the only thing carrying the state. */}
        {fraction !== null && <CountdownRing fraction={fraction} w={pill.w} h={pill.h} />}
        {/* A timer, and the word. The bed it replaced read as "hotel"
            before it read as "sleep"; a moon would clash with the reading
            ground toggle; Lucide has no zzz. A timer glyph says the part
            that matters - this stops something later - and the word says
            what. */}
        <Timer aria-hidden className="h-[18px] w-[18px]" />
        {armed ? (
          <span key={setting.kind} className="m-fade font-band text-[13px] font-medium tnum">
            {readout}
          </span>
        ) : (
          <span className="hidden font-text text-[13px] font-medium lg:inline">{t('sleep.idle')}</span>
        )}
      </button>

      {menu.mounted && (
        <div
          ref={menu.ref}
          role="menu"
          aria-label={t('sleep.menu')}
          // Opens toward the middle of the screen: on a phone the timer
          // sits at the left edge, where a menu anchored to its right side
          // ran off the screen.
          className="m-pop-up absolute bottom-full left-0 z-50 mb-2 w-48 max-sm:origin-bottom-left sm:left-auto sm:right-0 rounded-float border border-rule bg-ground p-1 shadow-float"
        >
          <p className="px-2.5 pb-1 pt-1.5 font-text text-[13px] font-semibold text-ink-faint">
            {t('sleep.heading')}
          </p>
          {SLEEP_OPTIONS.map((m) => (
            <button
              key={m}
              type="button"
              role="menuitem"
              onClick={() => choose({ kind: 'minutes', minutes: m })}
              className="block w-full rounded-control px-2.5 py-2 text-left font-text text-sm text-ink transition-colors duration-150 hover:bg-ground-sunk"
            >
              {t('sleep.inMinutes', { minutes: m })}
            </button>
          ))}
          {canStopAtChapter && (
            <button
              type="button"
              role="menuitem"
              onClick={() => choose({ kind: 'chapter' })}
              className="block w-full rounded-control px-2.5 py-2 text-left font-text text-sm text-ink transition-colors duration-150 hover:bg-ground-sunk"
            >
              {t('sleep.endOfChapter')}
            </button>
          )}
          {armed && (
            <button
              type="button"
              role="menuitem"
              onClick={() => choose({ kind: 'off' })}
              className="mt-1 block w-full rounded-control border-t border-rule px-2.5 pb-2 pt-2.5 text-left font-text text-sm text-ink-soft transition-colors duration-150 hover:bg-ground-sunk hover:text-ink"
            >
              {t('sleep.turnOff')}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
