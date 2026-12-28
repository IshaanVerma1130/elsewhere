'use client'

import { useLayoutEffect, useRef } from 'react'
import { useTranslations } from 'next-intl'
import { bandSegments } from '@/lib/storage/band'
import type { CloudUsage } from '@/lib/storage/quota'
import { formatBytes } from '@/lib/storage/format'

/**
 * One band for the reader's gigabyte: stored ink, reserved hatch, free
 * ground, and - while a move is being considered - this book as an
 * outlined Reading blue segment, running past the band's end when it does
 * not fit (spec §12).
 */
export function StorageBand({
  usage,
  previewBytes,
  moving,
}: {
  usage: CloudUsage
  previewBytes?: number
  moving?: boolean
}) {
  const t = useTranslations('storage')
  const { segments, fits, shortBy } = bandSegments(usage, previewBytes)
  const reservedRef = useRef<HTMLDivElement>(null)
  const lastReserved = useRef(usage.reservedBytes)

  // The focal beat: when reserved space becomes stored, the hatch is
  // printed solid left to right - ink laid across a band (DESIGN.md,
  // Reserved Is Hatched).
  useLayoutEffect(() => {
    const el = reservedRef.current
    if (el && usage.reservedBytes < lastReserved.current && typeof el.animate === 'function') {
      el.animate(
        [{ clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 0 0 0)' }],
        { duration: 820, easing: 'cubic-bezier(0.65, 0, 0.35, 1)' },
      )
    }
    lastReserved.current = usage.reservedBytes
  }, [usage.reservedBytes])

  return (
    <div>
      <div
        className="relative h-2.5 w-full bg-ground-sunk"
        role="img"
        aria-label={t('band.aria', {
          stored: formatBytes(usage.storedBytes),
          reserved: formatBytes(usage.reservedBytes),
          free: formatBytes(usage.freeBytes),
          quota: formatBytes(usage.quotaBytes),
        })}
      >
        {segments.map((s) => (
          <div
            key={s.kind}
            ref={s.kind === 'reserved' ? reservedRef : undefined}
            data-moving={s.kind === 'reserved' && moving ? '' : undefined}
            className={`absolute inset-y-0 origin-left transition-[left,width] duration-[560ms] ease-[var(--ease-out)] ${
              s.kind === 'stored'
                ? 'bg-ink'
                : s.kind === 'reserved'
                  ? 'band-hatch'
                  : s.kind === 'preview'
                    ? 'border border-reading bg-reading/15'
                    : 'border border-dashed border-ink-soft bg-ink-soft/10'
            }`}
            style={{ left: `${s.from * 100}%`, width: `${(s.to - s.from) * 100}%` }}
          />
        ))}
        {/* The 1 GB mark, drawn only when something runs past it. */}
        {!fits ? <div aria-hidden className="absolute -inset-y-1 right-0 w-px bg-ink" /> : null}
      </div>
      <p className="mt-2 flex justify-between gap-4 font-text text-xs text-ink-soft tnum">
        <span>
          {t('band.legend', {
            stored: formatBytes(usage.storedBytes),
            reserved: formatBytes(usage.reservedBytes),
            free: formatBytes(usage.freeBytes),
          })}
        </span>
        <span className="text-ink-faint">{t('band.of', { quota: formatBytes(usage.quotaBytes) })}</span>
      </p>
      {previewBytes && !fits ? (
        <p className="mt-2 text-xs text-ink">
          {t.rich('band.needs', {
            needed: formatBytes(previewBytes),
            free: formatBytes(usage.freeBytes),
            short: formatBytes(shortBy),
            link: (chunks) => (
              <a href="/account#cloud-storage" className="underline underline-offset-2">
                {chunks}
              </a>
            ),
          })}
        </p>
      ) : null}
    </div>
  )
}
