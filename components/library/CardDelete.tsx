'use client'

import { useRouter } from 'next/navigation'
import { Trash2 } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useDeleteBook } from '@/hooks/useDeleteBook'

/**
 * Delete, offered from the shelf.
 *
 * Rendered as a SIBLING of the card's link, never inside it: a button nested
 * in an anchor is invalid, and every click on it would also follow the link.
 * It is absolutely positioned over the card's corner instead, which keeps the
 * whole card clickable while giving this its own hit area.
 *
 * On confirmation it covers the card rather than opening a dialogue. The
 * question is about this book, so it belongs on this book - and a modal over
 * a grid makes the reader check which one they were pointing at.
 */
export function CardDelete({ bookId, title }: { bookId: string; title: string }) {
  const t = useTranslations('library')
  const router = useRouter()
  // refresh(), not a push: the shelf is where we already are, and a server
  // re-render is what drops the deleted card out of the grid.
  const { phase, confirm, cancel, destroy } = useDeleteBook(bookId, {
    onDeleted: () => router.refresh(),
  })

  if (phase.kind === 'confirming' || phase.kind === 'deleting') {
    const deleting = phase.kind === 'deleting'
    return (
      <div className="m-fade absolute inset-x-0 top-0 z-20 flex h-[var(--cover-h)] w-[var(--cover-w)] flex-col justify-center gap-3 rounded-cover border border-rule bg-ground p-3 text-center">
        <p role="alert" className="font-text text-[0.875rem] leading-snug text-ink [overflow-wrap:anywhere]">
          {t.rich('cardDelete.confirm', { title, b: (c) => <span className="font-semibold">{c}</span> })}
        </p>
        <div className="flex flex-col gap-1.5">
          <button
            type="button"
            onClick={destroy}
            disabled={deleting}
            className="press rounded-control bg-failed px-2 py-1.5 font-text text-[0.8125rem] font-semibold text-ground transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {deleting ? t('deleteBook.deleting') : t('cardDelete.delete')}
          </button>
          <button
            type="button"
            onClick={cancel}
            disabled={deleting}
            className="rounded-control px-2 py-1 font-text text-[0.8125rem] text-ink-soft transition-colors hover:text-ink disabled:opacity-50"
          >
            {t('deleteBook.keepIt')}
          </button>
        </div>
      </div>
    )
  }

  return (
    <>
      <button
        type="button"
        onClick={confirm}
        aria-label={t('cardDelete.deleteTitle', { title })}
        data-tip={t('cardDelete.delete')}
        // Shown on hover and on focus; on a touch screen, which has no hover,
        // always - it only asks, and the card's own confirmation is the guard.
        // (It was once hidden there, for the crowd of buttons; Select is
        // still the way to delete several.)
        className="press absolute right-1.5 top-1.5 z-20 grid h-8 w-8 place-items-center rounded-control border border-rule bg-ground text-ink-faint opacity-0 transition-[opacity,color,border-color] hover:border-failed hover:text-failed focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100"
      >
        <Trash2 aria-hidden className="h-3.5 w-3.5" />
      </button>
      {phase.kind === 'failed' && (
        <p
          role="alert"
          className="absolute inset-x-0 top-[calc(var(--cover-h)-1.75rem)] z-20 w-[var(--cover-w)] bg-ground px-2 py-1 font-text text-[0.75rem] leading-snug text-ink"
        >
          {t('cardDelete.failed')}
        </p>
      )}
    </>
  )
}
