'use client'

import Link from 'next/link'
import { Plus } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { downloads, showLimitSheet, useDownloads } from '@/lib/gutenberg/downloads'
import { percentOf } from '@/lib/gutenberg/download-manager'

const focusRing =
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]'

/**
 * Adds a Store book through the download manager, which outlives this page
 * and refreshes the route once the book is added (DownloadManagerHost), so
 * the server's "In your Library" catches up on its own.
 */
export function AddToLibraryButton({
  id,
  title,
  inLibrary,
  size = 'large',
}: {
  id: number
  title: string
  /** This reader's book id, when the server already knows it is in the Library. */
  inLibrary: string | null
  size?: 'large' | 'small'
}) {
  const t = useTranslations('store')
  const download = useDownloads().find((d) => d.id === id)
  const status = download?.status
  const shape =
    size === 'large'
      ? 'h-11 px-5 text-[0.9375rem]'
      : 'h-8 px-3 text-[0.8125rem]'
  const primary = `press inline-flex items-center justify-center gap-2 rounded-control bg-ink font-text font-semibold text-ground hover:opacity-90 disabled:opacity-70 ${shape} ${focusRing}`

  const bookId = inLibrary ?? ((status === 'added' || status === 'duplicate') && download?.book ? download.book.id : null)
  if (bookId) {
    return (
      <Link href={`/books/${bookId}`} className={primary}>
        {t('addButton.inLibrary')}
      </Link>
    )
  }

  if (status === 'queued' || status === 'downloading' || status === 'retrying' || status === 'adding') {
    const pct = percentOf(download!)
    return (
      <button type="button" disabled className={primary} aria-label={t('addButton.addingTitle', { title })}>
        {pct === null ? t('addButton.adding') : t('addButton.addingPercent', { percent: pct })}
      </button>
    )
  }

  if (status === 'paused') {
    return (
      <button type="button" onClick={() => downloads().resume(id)} className={primary}>
        {t('addButton.resume')}
      </button>
    )
  }

  if (status === 'failed') {
    return (
      <span className="inline-flex flex-col items-start gap-1.5">
        {/* Trying again at a full shelf fails the same way, so the sheet is the way on. */}
        {download?.limit ? (
          <button type="button" onClick={() => showLimitSheet(download.limit!)} className={primary}>
            {t('addButton.seeOptions')}
          </button>
        ) : (
          <button type="button" onClick={() => downloads().retry(id)} className={primary}>
            {t('addButton.tryAgain')}
          </button>
        )}
        <span role="alert" className="max-w-[40ch] font-text text-[0.8125rem] text-ink-soft">
          {download?.error ?? t('addButton.failed')}
        </span>
      </span>
    )
  }

  return (
    <button type="button" onClick={() => downloads().start({ id, title })} className={primary}>
      <Plus aria-hidden className={size === 'large' ? 'h-4 w-4' : 'h-3.5 w-3.5'} />
      {t('addButton.add')}
    </button>
  )
}
