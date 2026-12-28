'use client'

import { Cloud, Laptop } from 'lucide-react'
import { useTranslations } from 'next-intl'

/**
 * A real radio group for "where this book's audio lives" - the choice
 * before a book's first run (spec §12), and the header of the Studio's
 * "Where it lives" section once a book already has a home.
 */
export function HomeControl({
  home,
  onChoose,
  cloudDisabledReason,
}: {
  home: 'cloud' | 'device'
  onChoose: (to: 'cloud' | 'device') => void
  cloudDisabledReason?: string
}) {
  const t = useTranslations('storage')
  const option = (to: 'cloud' | 'device', label: string, Icon: typeof Cloud, disabled?: boolean) => (
    <label
      className={`press flex h-9 flex-1 cursor-pointer items-center justify-center gap-2 rounded-control border font-text text-sm ${
        home === to ? 'border-ink bg-ink text-ground' : 'border-rule text-ink hover:bg-ground-sunk'
      } ${disabled ? 'cursor-not-allowed opacity-45' : ''}`}
    >
      <input
        type="radio"
        name="audio-home"
        value={to}
        checked={home === to}
        disabled={disabled}
        onChange={() => onChoose(to)}
        className="sr-only"
      />
      <Icon aria-hidden className="h-4 w-4" /> {label}
    </label>
  )
  return (
    <fieldset>
      <legend className="sr-only">{t('home.legend')}</legend>
      <div className="flex gap-2">
        {option('cloud', t('home.cloud'), Cloud, Boolean(cloudDisabledReason))}
        {option('device', t('home.device'), Laptop)}
      </div>
      {cloudDisabledReason ? <p className="mt-2 text-xs text-ink-soft">{cloudDisabledReason}</p> : null}
    </fieldset>
  )
}
