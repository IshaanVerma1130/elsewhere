'use client'

import { X } from 'lucide-react'
import { useFormatter, useTranslations } from 'next-intl'
import { Sheet } from '@/components/chrome/Sheet'
import { useReaderStore } from '@/stores/readerStore'
import { useReaderChrome } from '@/stores/readerChromeStore'
import { useBookmarksStore } from '@/stores/bookmarksStore'
import { useBookmarkRows } from '@/hooks/useBookmarkRows'
import { glideToElement, glideToRange } from '@/lib/reader/glide'
import { htmlChunkRange } from '@/lib/reader/html-chapters'
import type { BookmarkRow } from '@/lib/reader/bookmarks-index'
import type { ChapterStart } from '@/lib/reader/chapter-position'

const FLASH_MS = 1600

/** "Today", or the day, in the reader's own locale. */
function dayOf(iso: string, t: ReturnType<typeof useTranslations>, format: ReturnType<typeof useFormatter>): string {
  const d = new Date(iso)
  if (d.toDateString() === new Date().toDateString()) return t('bookmarks.today')
  return format.dateTime(d, { day: 'numeric', month: 'short', year: 'numeric' })
}

/** How many bookmarks the book holds, for the bar's and the menu's count. */
export function useBookmarkCount(starts: ChapterStart[]): number {
  return useBookmarkRows(starts).length
}

/**
 * Every bookmark in the book, in reading order, one tap from the bar or the
 * menu: tap one to go to those words, or remove it. Adding is the bookmark
 * button's, not this list's - the list only goes back.
 */
export function BookmarksPanel({ starts }: { starts: ChapterStart[] }) {
  const t = useTranslations('reader')
  const format = useFormatter()
  const open = useReaderChrome((s) => s.panel === 'bookmarks')
  const close = useReaderChrome((s) => s.close)
  const setFollowing = useReaderStore((s) => s.setFollowing)
  const rows = useBookmarkRows(starts)

  const jump = (row: BookmarkRow) => {
    close()
    // The reader chose a place, so the narration must not drag them back.
    setFollowing(false)
    // A chapter in the book's own markup lands on the word itself.
    const range = htmlChunkRange(row.chunkId, row.start, row.start + 1)
    if (range) return glideToRange(range)
    // Otherwise the last piece of the passage that starts at or before it.
    let el: HTMLElement | null = null
    for (const piece of document.querySelectorAll<HTMLElement>(`[data-chunk-id="${CSS.escape(row.chunkId)}"]`)) {
      if (Number(piece.dataset.chunkOffset ?? 0) > row.start) break
      el = piece
    }
    el ??= document.getElementById(`chunk-${row.chunkIndex}`)
    if (!el) return
    const target = el
    glideToElement(target, undefined, () => {
      target.setAttribute('data-flash', '')
      window.setTimeout(() => target.removeAttribute('data-flash'), FLASH_MS)
    })
  }

  const remove = (row: BookmarkRow) => {
    useBookmarksStore.getState().remove(row.id)
    void fetch(`/api/bookmarks/${row.id}`, { method: 'DELETE' }).catch(() => {})
  }

  return (
    <Sheet open={open} onClose={close} title={rows.length ? t('bookmarks.titleCount', { count: rows.length }) : t('bookmarks.title')} anchor="left">
      {rows.length === 0 ? (
        <div>
          <p className="font-text text-sm font-semibold text-ink">{t('bookmarks.emptyTitle')}</p>
          <p className="mt-2 max-w-[40ch] text-[15px] leading-relaxed text-ink-soft">
            {t('bookmarks.emptyBody')}
          </p>
        </div>
      ) : (
        <ul className="-mx-2 flex flex-col">
          {rows.map((row) => (
            <li key={row.id} className="group flex items-start gap-1 rounded-control hover:bg-ground-sunk">
              <button
                type="button"
                onClick={() => jump(row)}
                className="press min-w-0 flex-1 rounded-control px-2 py-2.5 text-left focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--focus)]"
              >
                <span className="block truncate font-[family-name:var(--font-literata)] text-[15px] text-ink">
                  {row.excerpt || row.chapterTitle}
                </span>
                <span className="mt-0.5 flex gap-2 font-text text-[12px] text-ink-faint">
                  <span className="min-w-0 truncate">{row.chapterTitle}</span>
                  <span aria-hidden>·</span>
                  <span className="shrink-0">{dayOf(row.createdAt, t, format)}</span>
                </span>
              </button>
              <button
                type="button"
                onClick={() => remove(row)}
                aria-label={t('bookmarks.remove', { label: row.excerpt || row.chapterTitle })}
                className="press mt-1.5 grid h-8 w-8 shrink-0 place-items-center rounded-control text-ink-faint hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--focus)]"
              >
                <X aria-hidden className="h-4 w-4" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </Sheet>
  )
}
