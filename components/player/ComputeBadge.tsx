'use client'

import { useTranslations } from 'next-intl'
import type { Compute } from '@/lib/adapters/tts/engines'

/**
 * Where this voice's audio is generated, as a small box beside its name: CPU
 * for Piper, GPU for Supertonic. Plain letters, the same in every language;
 * the tooltip and assistive name say it in words.
 */
export function ComputeBadge({ compute }: { compute: Compute }) {
  const t = useTranslations('player')
  const label = t(`voice.compute.${compute}`)
  return (
    <span
      title={label}
      aria-label={label}
      className="inline-block rounded-control border border-rule px-1 py-px font-text text-[0.625rem] font-semibold leading-none tracking-wide text-ink-faint"
    >
      {compute.toUpperCase()}
    </span>
  )
}
