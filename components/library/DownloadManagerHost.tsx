'use client'

import { useEffect } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Pause, Play, RotateCw, X } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { downloads, setOnAdded, showLimitSheet, useDownloads, useLimitSheet } from '@/lib/gutenberg/downloads'
import { LimitSheet } from '@/components/billing/LimitSheet'
import { percentOf, type Download } from '@/lib/gutenberg/download-manager'
import type { Translator } from '@/i18n/types'

/** A finished line clears itself after this; a failure or a duplicate waits to be read. */
const ADDED_LINGER_MS = 6000

const focusRing =
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]'

function megabytes(bytes: number): string {
  return `${(bytes / 1_000_000).toFixed(1)} MB`
}

function statusLine(d: Download, t: Translator): string {
  const pct = percentOf(d)
  switch (d.status) {
    case 'queued':
      return t('downloads.queued')
    case 'downloading':
      return d.total
        ? t('downloads.downloadingOf', { percent: pct ?? 0, size: megabytes(d.total) })
        : t('downloads.downloading', { size: megabytes(d.received) })
    case 'retrying':
      return t('downloads.retrying', { size: megabytes(d.received) })
    case 'paused':
      return d.total ? t('downloads.pausedAt', { percent: pct ?? 0 }) : t('downloads.paused')
    case 'adding':
      return t('downloads.adding')
    case 'added':
      return d.similar ? t('downloads.addedSimilar', { title: d.similar.title }) : t('downloads.added')
    case 'duplicate':
      return t('downloads.duplicate')
    case 'failed':
      return d.error ?? t('downloads.failed')
  }
}

/**
 * Mounted once in the root layout, like UploadQueueHost: the download
 * manager is module-level and outlives any page, so a book still coming down
 * when the reader opens another page carries on, and this tray is where it
 * can be seen, paused or stopped from anywhere.
 *
 * It also decides what "added" means for the page: refresh the router, so
 * the shelf shows the new book without a reload.
 */
export function DownloadManagerHost() {
  const t = useTranslations('library')
  const router = useRouter()
  const list = useDownloads()

  useEffect(() => {
    setOnAdded(() => router.refresh())
    return () => setOnAdded(null)
  }, [router])

  // A line that says "Added" has done its job after a moment.
  useEffect(() => {
    const timers = list
      // A "similar" note is something to read, so it stays until dismissed.
      .filter((d) => d.status === 'added' && !d.similar)
      .map((d) => setTimeout(() => downloads().dismiss(d.id), ADDED_LINGER_MS))
    return () => timers.forEach(clearTimeout)
  }, [list])

  const limit = useLimitSheet()

  return (
    <>
      {/* The one limit sheet for a refused add (the tray's line and the store's
          button both open it). The same place in the tree whether or not the
          tray has lines - it can be open after its line is dismissed - so it
          is never remounted, and kept mounted while closed so the dialog's own
          close() runs and focus goes back to what opened it. */}
      <LimitSheet reason={limit} open={limit !== null} onClose={() => showLimitSheet(null)} />
      {list.length > 0 ? (
        <section
          aria-label={t('downloads.label')}
          className="fixed left-4 right-4 z-40 flex flex-col gap-2 sm:right-auto sm:w-[22rem]"
          style={{ bottom: 'calc(var(--player-bar-height, 0px) + 1rem + env(safe-area-inset-bottom))' }}
        >
          {list.map((d) => (
            <Line key={d.id} d={d} />
          ))}
        </section>
      ) : null}
    </>
  )
}

function Line({ d }: { d: Download }) {
  const t = useTranslations('library')
  const pct = percentOf(d)
  const live = d.status === 'downloading' || d.status === 'adding'
  const fraction = d.status === 'adding' ? d.addFraction : d.total ? d.received / d.total : 0
  const m = downloads()
  return (
    <div className="m-rise overflow-hidden rounded-float border border-rule bg-ground text-ink shadow-float">
      <div className="flex items-start gap-2 px-3 py-2.5">
        <div className="min-w-0 flex-1">
          <p className="truncate font-text text-sm font-semibold">{d.title}</p>
          {/* Words only, and polite: the bytes would chatter. */}
          <p
            role={d.status === 'failed' ? 'alert' : 'status'}
            className="mt-0.5 text-[13px] leading-snug text-ink-soft tnum [overflow-wrap:anywhere]"
          >
            {statusLine(d, t)}
            {(d.status === 'added' || d.status === 'duplicate') && d.book ? (
              <>
                {' '}
                <Link
                  href={`/books/${d.book.id}`}
                  className={`text-reading underline underline-offset-4 hover:text-ink ${focusRing}`}
                >
                  {t('downloads.open')}
                </Link>
              </>
            ) : null}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          {d.status === 'downloading' || d.status === 'retrying' || d.status === 'queued' ? (
            <IconButton label={t('downloads.pause', { title: d.title })} onClick={() => m.pause(d.id)}>
              <Pause aria-hidden className="h-4 w-4" />
            </IconButton>
          ) : null}
          {d.status === 'paused' ? (
            <IconButton label={t('downloads.resume', { title: d.title })} onClick={() => m.resume(d.id)}>
              <Play aria-hidden className="h-4 w-4" />
            </IconButton>
          ) : null}
          {d.status === 'failed' && d.limit ? (
            // Beside Retry, not instead of it: once room is made, the held
            // file can still be sent without downloading it again.
            <button
              type="button"
              onClick={() => showLimitSheet(d.limit!)}
              className={`press h-8 rounded-control px-2 font-text text-[13px] font-semibold text-ink hover:bg-ground-sunk ${focusRing}`}
            >
              {t('downloads.seeOptions')}
            </button>
          ) : null}
          {d.status === 'failed' ? (
            <IconButton label={t('downloads.retry', { title: d.title })} onClick={() => m.retry(d.id)}>
              <RotateCw aria-hidden className="h-4 w-4" />
            </IconButton>
          ) : null}
          {d.status !== 'adding' ? (
            <IconButton
              label={
                d.status === 'added' || d.status === 'duplicate' || d.status === 'failed'
                  ? t('downloads.dismiss', { title: d.title })
                  : t('downloads.cancel', { title: d.title })
              }
              onClick={() => (['added', 'duplicate', 'failed'].includes(d.status) ? m.dismiss(d.id) : m.cancel(d.id))}
            >
              <X aria-hidden className="h-4 w-4" />
            </IconButton>
          ) : null}
        </div>
      </div>
      {/* The rule under the line is the progress, like a band printed across. */}
      {live || d.status === 'paused' || d.status === 'retrying' ? (
        <div
          role="progressbar"
          aria-label={t('downloads.progress', { title: d.title })}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct ?? undefined}
          className="h-[3px] bg-ground-sunk"
        >
          <div
            className="h-full origin-left bg-cut transition-transform duration-200 ease-linear motion-reduce:transition-none"
            style={{ transform: `scaleX(${fraction})` }}
          />
        </div>
      ) : null}
    </div>
  )
}

function IconButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className={`press grid h-8 w-8 place-items-center rounded-control text-ink-soft hover:bg-ground-sunk hover:text-ink ${focusRing}`}
    >
      {children}
    </button>
  )
}
