'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { cleanupMessage, listTitles, type CleanupNotice } from '@/lib/billing/cleanup-message'

/**
 * What a lapsed membership's day-14 cleanup removed, said once on the shelf.
 *
 * The server decides whether there is anything to say (unseenCleanup) and
 * passes the counts down, so the banner is in the first paint. Dismissing
 * hides it at once and tells the server in the background; if that call
 * fails the banner is back on the next visit, which is the safe way to be
 * wrong about a message about deleted books.
 */
export function CleanupBanner({ notice }: { notice: CleanupNotice }) {
  const t = useTranslations('library')
  const [open, setOpen] = useState(true)
  if (!open) return null
  return (
    <div
      role="status"
      className="m-rise mb-6 flex flex-col gap-3 rounded-control border border-rule bg-ground-sunk px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="min-w-0">
        <p className="font-text text-[0.9375rem] leading-relaxed text-ink">{cleanupMessage(notice)}</p>
        {notice.deletedBooks.length > 0 ? (
          <p className="mt-1 font-text text-[0.8125rem] leading-snug text-ink-faint">{t('cleanupBanner.removed', { titles: listTitles(notice.deletedBooks) })}</p>
        ) : null}
        {notice.clearedAudio.length > 0 ? (
          <p className="mt-1 font-text text-[0.8125rem] leading-snug text-ink-faint">{t('cleanupBanner.audioCleared', { titles: listTitles(notice.clearedAudio) })}</p>
        ) : null}
      </div>
      <button
        type="button"
        onClick={() => {
          setOpen(false)
          void fetch('/api/account/cleanup-seen', { method: 'POST' }).catch(() => {})
        }}
        className="press inline-flex h-9 shrink-0 items-center justify-center rounded-control border border-rule-strong px-3 font-text text-[0.875rem] font-semibold text-ink hover:bg-ground focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
      >
        {t('cleanupBanner.dismiss')}
      </button>
    </div>
  )
}
