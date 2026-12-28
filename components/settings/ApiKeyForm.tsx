'use client'

import { useState } from 'react'
import { Loader2 } from 'lucide-react'
import { useTranslations } from 'next-intl'

type Status = { hasKey: boolean; masked: string | null }

export function ApiKeyForm({ initial }: { initial: Status }) {
  const t = useTranslations('settings')
  const [status, setStatus] = useState<Status>(initial)
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function save(key: string | null) {
    setBusy(true)
    setError(null)
    try {
      const response = await fetch('/api/settings', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ key }),
      })
      // Read the body defensively: a non-JSON error response (e.g. a proxy's
      // HTML error page) must still fall through to the generic message
      // below, not surface response.json()'s raw SyntaxError to the user.
      let data: unknown = null
      try {
        data = await response.json()
      } catch {
        data = null
      }
      const errorMessage =
        data && typeof data === 'object' && typeof (data as { error?: unknown }).error === 'string'
          ? (data as { error: string }).error
          : t('apiKey.saveFailed')
      if (!response.ok) throw new Error(errorMessage)
      if (!data || typeof data !== 'object') throw new Error(t('apiKey.saveFailed'))
      setStatus(data as Status)
      setValue('')
    } catch (err) {
      setError(err instanceof Error ? err.message : t('apiKey.saveFailed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    // Ruled, not boxed: the same treatment the narration panel gets, so
    // Settings reads as the same product rather than a page that escaped it.
    <section className="border-t border-rule pt-6">
      {/* Named for what it unlocks rather than repeating the field's own
          label directly above the field. */}
      <h2 className="font-display text-[1.375rem] font-semibold leading-tight tracking-[-0.01em] text-ink">
        {t('apiKey.title')}
      </h2>

      <p className="mt-3 max-w-[62ch] font-text text-[0.9375rem] leading-relaxed text-ink-soft">
        {t('apiKey.intro')}
      </p>

      <p className="mt-4 font-text text-[0.9375rem]">
        {status.hasKey ? (
          <span className="text-ink">
            {t.rich('apiKey.saved', {
              key: status.masked ?? '',
              masked: (c) => <span className="font-code text-ink-soft">{c}</span>,
            })}
          </span>
        ) : (
          <span className="text-ink-faint">{t('apiKey.none')}</span>
        )}
      </p>

      <label
        htmlFor="gemini-key"
        className="mb-1 mt-5 block font-text text-[0.875rem] font-semibold text-ink"
      >
        {t('apiKey.label')}
      </label>
      <input
        id="gemini-key"
        type="password"
        autoComplete="off"
        value={value}
        disabled={busy}
        onChange={(e) => setValue(e.target.value)}
        placeholder="AIza..."
        className="h-9 w-full max-w-md rounded-control border border-field-edge bg-ground px-2.5 font-code text-sm text-ink transition-colors placeholder:text-ink-faint hover:border-ink-faint disabled:cursor-not-allowed disabled:opacity-45"
      />

      <div className="mt-4 flex flex-wrap gap-3">
        <button
          type="button"
          disabled={busy || !value.trim()}
          onClick={() => void save(value.trim())}
          className="press inline-flex h-9 items-center gap-2 rounded-control bg-ink px-3.5 font-text text-[0.9375rem] font-semibold text-ground hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
          {t('apiKey.save')}
        </button>
        {status.hasKey && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void save(null)}
            className="press inline-flex h-9 items-center rounded-control border border-rule-strong px-3.5 font-text text-[0.9375rem] text-ink hover:bg-ground-sunk disabled:cursor-not-allowed disabled:opacity-45"
          >
            {t('apiKey.remove')}
          </button>
        )}
      </div>

      {error && (
        <div className="mt-4 flex gap-3">
          <span aria-hidden className="w-px shrink-0 bg-failed" />
          <p className="max-w-[62ch] font-text text-[0.9375rem] leading-relaxed text-ink-soft">{error}</p>
        </div>
      )}
    </section>
  )
}
