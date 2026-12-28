'use client'

import { Trash2 } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useDeleteBook } from '@/hooks/useDeleteBook'
import { DELETE_FAILED_MESSAGE } from '@/lib/library/delete-book'

/**
 * Removes a book and everything made from it.
 *
 * Two deliberate frictions. It takes two presses, because the audio is the
 * output of hours of inference and there is no undo; and the confirmation
 * states what is actually about to go, in the reader's own numbers, rather
 * than asking "are you sure?" about an unnamed quantity.
 *
 * The act itself lives in useDeleteBook, because the shelf offers the same
 * thing from a card and two copies of "clear the local audio, but only after
 * the server agrees" would eventually be two different behaviours.
 */
export function DeleteBook({
  bookId,
  title,
  generatedCount,
  totalCount,
}: {
  bookId: string
  title: string
  generatedCount: number
  totalCount: number
}) {
  const t = useTranslations('library')
  const { phase, confirm, cancel, destroy } = useDeleteBook(bookId)

  if (phase.kind === 'confirming' || phase.kind === 'deleting') {
    const deleting = phase.kind === 'deleting'
    return (
      <div className="m-fade flex flex-col gap-3">
        <p role="alert" className="text-sm leading-relaxed text-ink-soft">
          {t.rich(generatedCount > 0 ? 'deleteBook.confirmWithAudio' : 'deleteBook.confirm', {
            title,
            b: (c) => <span className="text-ink">{c}</span>,
          })}
        </p>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={destroy}
            disabled={deleting}
            className="press inline-flex h-11 items-center justify-center rounded-control bg-failed px-4 font-text text-[0.9375rem] font-semibold text-on-series hover:opacity-90 disabled:opacity-50"
          >
            {deleting ? t('deleteBook.deleting') : t('deleteBook.deletePermanently')}
          </button>
          <button
            type="button"
            onClick={cancel}
            disabled={deleting}
            className="press inline-flex h-11 items-center justify-center rounded-control border border-rule-strong px-4 font-text text-[0.9375rem] font-semibold text-ink hover:bg-ground-sunk disabled:opacity-50"
          >
            {t('deleteBook.keepIt')}
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        onClick={confirm}
        className="press inline-flex h-11 w-full items-center justify-center gap-2 rounded-control border border-failed px-4 font-text text-[0.9375rem] font-semibold text-failed transition-colors hover:bg-failed hover:text-on-series focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
      >
        <Trash2 aria-hidden className="h-4 w-4" />
        {t('deleteBook.delete')}
      </button>
      {phase.kind === 'failed' && (
        <p className="m-rise max-w-[56ch] text-sm leading-relaxed text-ink-soft">
          {phase.message === DELETE_FAILED_MESSAGE ? t('deleteBook.failed') : phase.message}
        </p>
      )}
    </div>
  )
}
