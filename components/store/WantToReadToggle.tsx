'use client'

import { useState } from 'react'
import { Bookmark, BookmarkCheck } from 'lucide-react'
import { useTranslations } from 'next-intl'

const focusRing =
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]'

/**
 * Saves a Store book for later, optimistically: the toggle flips at once
 * and puts itself back, with a word, if the server refuses.
 */
export function WantToReadToggle({
  id,
  saved: initial,
  variant,
  label,
  onChange,
}: {
  id: number
  saved: boolean
  variant: 'icon' | 'button'
  /** The accessible name; the Library's remove control says what it does. */
  label?: string
  onChange?: (saved: boolean) => void
}) {
  const t = useTranslations('store')
  const name = label ?? t('wantToRead.label')
  const [saved, setSaved] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function toggle() {
    const next = !saved
    setSaved(next)
    setError(null)
    setBusy(true)
    try {
      const response = await fetch(`/api/want-to-read/${id}`, { method: next ? 'PUT' : 'DELETE' })
      // Removing something already gone is the outcome asked for.
      if (!response.ok && !(response.status === 404 && !next)) throw new Error(String(response.status))
      onChange?.(next)
    } catch {
      setSaved(!next)
      setError(next ? t('wantToRead.saveFailed') : t('wantToRead.removeFailed'))
    } finally {
      setBusy(false)
    }
  }

  const Icon = saved ? BookmarkCheck : Bookmark
  return (
    <span className={`relative ${variant === 'button' ? 'flex sm:inline-flex' : 'inline-flex'}`}>
      {variant === 'icon' ? (
        <button
          type="button"
          aria-pressed={saved}
          aria-label={name}
          data-tip={name}
          disabled={busy}
          onClick={() => void toggle()}
          className={`press grid h-8 w-8 place-items-center rounded-control border border-rule bg-ground text-ink-soft hover:border-rule-strong hover:text-ink aria-pressed:border-ink aria-pressed:bg-ink aria-pressed:text-ground ${focusRing}`}
        >
          <Icon aria-hidden className="h-4 w-4" />
        </button>
      ) : (
        <button
          type="button"
          aria-pressed={saved}
          disabled={busy}
          onClick={() => void toggle()}
          className={`press inline-flex h-11 w-full items-center justify-center gap-2 rounded-control border border-rule-strong px-5 sm:w-auto font-text text-[0.9375rem] font-semibold text-ink hover:bg-ground-sunk aria-pressed:border-ink ${focusRing}`}
        >
          <Icon aria-hidden className="h-4 w-4" />
          {saved ? t('wantToRead.saved') : t('wantToRead.label')}
        </button>
      )}
      {error ? (
        <span
          role="status"
          className={`absolute top-full z-10 mt-1 whitespace-nowrap rounded-control border border-rule bg-ground px-2 py-1 font-text text-[0.8125rem] text-ink shadow-float ${variant === 'icon' ? 'right-0' : 'left-0'}`}
        >
          {error}
        </span>
      ) : null}
    </span>
  )
}
