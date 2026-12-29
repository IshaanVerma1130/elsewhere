'use client'

import { useEffect, useRef } from 'react'
import { ChevronRight } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { Sheet } from '@/components/chrome/Sheet'
import { ChapterNav } from '@/components/reader/ChapterNav'
import type { ReaderChapter } from '@/components/reader/ReaderPane'
import type { ChapterStart } from '@/lib/reader/chapter-position'
import { useReaderChrome } from '@/stores/readerChromeStore'
import { usePagePlayer } from '@/components/player/ViewedBook'
import { useLocalTimeline } from '@/hooks/useLocalTimeline'
import { useBookEntriesValue } from '@/components/player/BookEntries'
import { bookPosition } from '@/lib/player/timeline'

const EMPTY_ENTRIES: never[] = []

/**
 * The book's contents, one tap from the reader's bar or menu. The same list
 * that used to stand beside the text the whole time - now out of the way
 * until asked for, and opened at the chapter being read rather than the top.
 */
export function ContentsPanel({
  chapters,
  starts,
  openingPages = false,
}: {
  chapters: ReaderChapter[]
  starts: ChapterStart[]
  /** The book has a cover, title page or copyright page to look at. */
  openingPages?: boolean
}) {
  const t = useTranslations('reader')
  const open = useReaderChrome((s) => s.panel === 'contents')
  const close = useReaderChrome((s) => s.close)
  const openPanel = useReaderChrome((s) => s.open)
  const chunkIndex = usePagePlayer((s) => s.chunkIndex)
  const offsetMs = usePagePlayer((s) => s.offsetMs)
  const timeline = useLocalTimeline(useBookEntriesValue(EMPTY_ENTRIES))
  const through = bookPosition(timeline, chunkIndex, offsetMs)

  // In a book of 86 chapters, a reader in chapter 50 should not have to
  // scroll the list to find where they are.
  const body = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (!open) return
    const frame = requestAnimationFrame(() => {
      body.current?.querySelector('a[aria-current="page"]')?.scrollIntoView({ block: 'center' })
    })
    return () => cancelAnimationFrame(frame)
  }, [open])

  return (
    <Sheet
      open={open}
      // Handing over to the opening pages closes this one too, and its
      // close event arrives after the panel has already changed.
      onClose={() => useReaderChrome.getState().panel === 'contents' && close()}
      title={t('contents.title')}
      anchor="left"
      // Pinned, not first in the list: the list opens scrolled to the
      // chapter being read, which in a long book is far below the top.
      pinned={
        openingPages ? (
          <button
            type="button"
            onClick={() => openPanel('opening')}
            // A row of the list below it, not a button: no height class, so
            // the capsule rule leaves it alone, and the same fill on hover.
            className="press relative flex w-full items-center justify-between gap-2 rounded-control px-2 py-1.5 font-text text-[13px] font-semibold leading-snug text-ink-soft transition-colors duration-300 ease-[var(--ease-out)] hover:bg-ground-active/60 hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
          >
            {t('contents.openingPages')}
            <ChevronRight aria-hidden className="h-3.5 w-3.5" />
          </button>
        ) : null
      }
    >
      <div ref={body}>
        {through !== null ? (
          <p className="mb-3 px-2 font-text text-xs text-ink-faint tnum">{t('contents.through', { percent: Math.round(through * 100) })}</p>
        ) : null}
        <ChapterNav chapters={chapters} starts={starts} heading={false} onNavigate={close} />
      </div>
    </Sheet>
  )
}
