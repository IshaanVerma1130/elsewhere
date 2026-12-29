'use client'

import { useEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Minus, Plus } from 'lucide-react'
import {
  MAX_SPEED,
  MIN_SPEED,
  PLAYBACK_SPEEDS,
  SPEED_STEP,
  normalizeSpeed,
  type PlaybackSpeed,
} from '@/stores/playerStore'
import { Listbox } from '@/components/chrome/Listbox'

/** The list's "Custom" row. Never a real speed, so it cannot collide with one. */
const CUSTOM = -1

const isPreset = (s: number) => (PLAYBACK_SPEEDS as readonly number[]).includes(s)
const fmt = (s: number) => `${normalizeSpeed(s)}×`

/**
 * Playback speed, as a pill that opens its short list straight up from
 * the transport - the product's one dropdown (see Listbox), not the native
 * <select> whose list the browser placed mid-page on a phone.
 *
 * Under the presets sits "Custom", as on YouTube: it opens a small panel
 * with a slider and -/+ buttons, and every move applies at once so the
 * listener hears the speed while choosing it.
 */
export function SpeedControl({
  value,
  onChange,
}: {
  value: PlaybackSpeed
  onChange: (speed: PlaybackSpeed) => void
  /** Kept for call sites; the control is the same at every size now. */
  compact?: boolean
}) {
  const t = useTranslations('player')
  const [customOpen, setCustomOpen] = useState(false)
  const panel = useRef<HTMLDivElement>(null)
  const wrap = useRef<HTMLDivElement>(null)
  const custom = !isPreset(value)

  useEffect(() => {
    if (!customOpen) return
    const away = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setCustomOpen(false)
    }
    document.addEventListener('pointerdown', away)
    panel.current?.querySelector<HTMLInputElement>('input[type="range"]')?.focus()
    return () => document.removeEventListener('pointerdown', away)
  }, [customOpen])

  const set = (s: number) => onChange(normalizeSpeed(s))
  const close = () => {
    setCustomOpen(false)
    wrap.current?.querySelector<HTMLButtonElement>('button[aria-haspopup]')?.focus()
  }

  return (
    <div ref={wrap} className="relative">
      <Listbox<number>
        label={t('speed.label')}
        tip={t('speed.label')}
        value={custom ? CUSTOM : value}
        onChange={(v) => (v === CUSTOM ? setCustomOpen(true) : onChange(v))}
        side="up"
        align="end"
        listClassName="w-44"
        className="rounded-control tnum"
        groups={[
          {
            options: [
              ...PLAYBACK_SPEEDS.map((s) => ({ value: s as number, label: `${s}×` })),
              {
                value: CUSTOM,
                label: custom ? t('speed.customValue', { speed: fmt(value) }) : `${t('speed.custom')}…`,
              },
            ],
          },
        ]}
      >
        {fmt(value)}
      </Listbox>

      {customOpen ? (
        <div
          ref={panel}
          role="dialog"
          aria-label={t('speed.custom')}
          // Keys stay here: the page reads Space as play and arrows as seeking.
          onKeyDown={(e) => {
            e.stopPropagation()
            if (e.key === 'Escape' || (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT')) {
              e.preventDefault()
              close()
            }
          }}
          // Centred over the pill, so it stays on screen wherever the pill sits.
          style={{ transformOrigin: 'bottom center' }}
          className="m-pop-up absolute bottom-full left-1/2 z-50 -ml-32 mb-2 w-64 rounded-float border border-rule bg-ground p-3 shadow-float"
        >
          <p className="mb-2 text-center font-text text-[1.0625rem] font-semibold text-ink tnum" aria-live="polite">
            {fmt(value)}
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-label={t('speed.slower')}
              disabled={value <= MIN_SPEED}
              onClick={() => set(value - SPEED_STEP)}
              className="grid h-8 w-8 shrink-0 place-items-center rounded-control text-ink-soft hover:bg-ground-sunk disabled:opacity-40"
            >
              <Minus aria-hidden className="h-4 w-4" />
            </button>
            <input
              type="range"
              aria-label={t('speed.label')}
              aria-valuetext={fmt(value)}
              min={MIN_SPEED}
              max={MAX_SPEED}
              step={SPEED_STEP}
              value={value}
              onChange={(e) => set(Number(e.target.value))}
              className="min-w-0 flex-1 accent-reading"
            />
            <button
              type="button"
              aria-label={t('speed.faster')}
              disabled={value >= MAX_SPEED}
              onClick={() => set(value + SPEED_STEP)}
              className="grid h-8 w-8 shrink-0 place-items-center rounded-control text-ink-soft hover:bg-ground-sunk disabled:opacity-40"
            >
              <Plus aria-hidden className="h-4 w-4" />
            </button>
          </div>
          <div className="mt-1 flex justify-between px-10 font-text text-[0.75rem] text-ink-faint tnum">
            <span>{MIN_SPEED}×</span>
            <span>{MAX_SPEED}×</span>
          </div>
          <button
            type="button"
            onClick={close}
            className="mt-2 w-full rounded-control py-1.5 font-text text-[0.9375rem] font-semibold text-reading hover:bg-ground-sunk"
          >
            {t('speed.done')}
          </button>
        </div>
      ) : null}
    </div>
  )
}
