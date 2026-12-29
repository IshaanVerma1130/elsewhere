'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useFormatter, useTranslations } from 'next-intl'
import { Sheet } from '@/components/chrome/Sheet'
import { useMarksStore } from '@/stores/marksStore'
import { usePlayerStore } from '@/stores/playerStore'
import { usePagePlayer } from './ViewedBook'
import { useSynthesisStore } from '@/stores/synthesisStore'
import { marksIndex, notesMarkdown, notesFilename } from '@/lib/reader/marks-index'
import { formatMinutes } from '@/lib/reader/chapter-readiness'
import type { ChapterStart } from '@/lib/reader/chapter-position'
import type { ExportMeta } from '@/lib/audio/export'

const ACTION_CLASS =
  'press inline-flex h-10 w-full items-center justify-center gap-2 rounded-control border border-rule px-4 font-text text-sm text-ink hover:border-rule-strong hover:bg-ground-sunk focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]'
const PRIMARY_CLASS =
  'press inline-flex h-10 w-full items-center justify-center gap-2 rounded-control bg-ink px-4 font-text text-sm font-semibold text-ground hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]'

/**
 * The sheet that opens once, when the last passage of the book ends.
 *
 * Latches on `justFinished`: `done` moves from false to true the first
 * time the panel opens (or starts true for a book already finished in an
 * earlier session) and never moves back, so replaying the final passage in
 * this same session does not reopen it.
 *
 * The export button here opens the Audio Studio, where the real export
 * control lives, rather than being a second export implementation:
 * ExportControls needs the book's chapter list and manifest fallback,
 * which this panel's own props (fixed by the plan) do not carry, and
 * rendering it a second time here would mean two live copies of the same
 * export state.
 */
export function FinishPanel({
  bookId,
  meta,
  starts,
  voiceName,
  narrationMs,
  alreadyFinished,
}: {
  bookId: string
  meta: ExportMeta
  starts: ChapterStart[]
  voiceName: string
  narrationMs: number
  alreadyFinished: boolean
}) {
  const t = useTranslations('player')
  const format = useFormatter()
  // Only the book the transport finished: another book's page open beside it
  // has not been finished by anyone.
  const justFinished = usePagePlayer((s) => s.justFinished)
  const clearFinished = usePlayerStore((s) => s.clearFinished)
  const marks = useMarksStore((s) => s.marks)
  const chunks = useMarksStore((s) => s.chunks)
  const [done, setDone] = useState(alreadyFinished)
  const [open, setOpen] = useState(false)
  // Computed client-side when the panel actually opens, not during server
  // render - the server has no notion of "today" for this reader's clock.
  const [date, setDate] = useState('')

  useEffect(() => {
    if (!justFinished || done) return
    setDone(true)
    setOpen(true)
    setDate(format.dateTime(new Date(), { dateStyle: 'long' }))
    void fetch(`/api/books/${bookId}/finished`, { method: 'POST' })
  }, [justFinished, done, bookId, format])

  const close = () => {
    setOpen(false)
    clearFinished()
  }

  const exportNotes = () => {
    const rows = marksIndex(marks, chunks, starts)
    const blob = new Blob([notesMarkdown(rows, meta)], { type: 'text/markdown' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = notesFilename(meta)
    a.click()
    URL.revokeObjectURL(url)
  }

  // Through the synthesis handle, the one channel into the panel that owns
  // the studio. Closing removes this sheet in the same commit, before the
  // studio's showModal() runs, so the two are never modal at once.
  const openExport = () => {
    close()
    useSynthesisStore.getState().handle?.openStudio()
  }

  // Nothing in the DOM until it has opened once - no dialog for a screen
  // reader, or a test, to trip over. After that it stays, closed, so the
  // sheet can slide out instead of vanishing mid-frame.
  const [opened, setOpened] = useState(false)
  if (open && !opened) setOpened(true)
  if (!opened) return null

  return (
    <Sheet open={open} onClose={close} title={t('finish.title')}>
      <h2 className="font-text text-lg font-semibold text-ink">{meta.title}</h2>
      {meta.author && <p className="mt-1 text-sm text-ink-soft">{meta.author}</p>}

      <dl className="mt-5 space-y-2 text-sm">
        <div className="flex items-baseline justify-between gap-4">
          <dt className="text-ink-soft">{t('finish.narrationLength')}</dt>
          <dd className="tnum text-ink">{formatMinutes(narrationMs)}</dd>
        </div>
        <div className="flex items-baseline justify-between gap-4">
          <dt className="text-ink-soft">{t('finish.voice')}</dt>
          <dd className="text-ink">{voiceName}</dd>
        </div>
        <div className="flex items-baseline justify-between gap-4">
          <dt className="text-ink-soft">{t('finish.marks')}</dt>
          <dd className="tnum text-ink">{marks.length}</dd>
        </div>
        <div className="flex items-baseline justify-between gap-4">
          <dt className="text-ink-soft">{t('finish.finished')}</dt>
          <dd className="text-ink">{date}</dd>
        </div>
      </dl>

      <div className="mt-7 flex flex-col gap-2.5">
        {/* Where a finished reader goes next is the shelf; that leads. */}
        <Link href="/library" className={PRIMARY_CLASS}>
          {t('finish.backToLibrary')}
        </Link>
        <button type="button" onClick={openExport} className={ACTION_CLASS}>
          {t('finish.exportM4b')}
        </button>
        {/* Not offered with nothing to export: an empty file downloaded at
            the end of a book reads as a broken button. */}
        {marks.length > 0 ? (
          <button type="button" onClick={exportNotes} className={ACTION_CLASS}>
            {t('finish.downloadNotes')}
          </button>
        ) : null}
      </div>
    </Sheet>
  )
}
