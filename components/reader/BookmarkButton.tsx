'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { Bookmark } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { usePresence } from '@/hooks/usePresence'
import { PLAYER_BAR_HEIGHT_VAR } from '@/hooks/usePublishedBarHeight'
import { useBookmarksStore } from '@/stores/bookmarksStore'
import { useMarksStore } from '@/stores/marksStore'
import { useViewedBook } from '@/components/player/ViewedBook'
import { bookmarksOnPage, firstVisiblePoint } from '@/lib/reader/visible-chunk'
import { useBookmarkedHere } from '@/hooks/useBookmarkedHere'

/** Long enough to read the note. */
const NOTE_MS = 2400

const ICON =
  'press grid h-8 w-8 shrink-0 place-items-center rounded-control font-text text-xs text-ink-soft transition-colors hover:bg-ground-sunk hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]'

/**
 * The bookmark button: marks the spot on screen, or - when a bookmark
 * already sits on the page - takes it away again. Filled while one does,
 * so what it shows is what pressing it will do.
 *
 * A bookmark is a passage and the first word showing, so it means the same
 * thing in Pages and in Scroll. It only marks; it moves nothing. Where the
 * reader left off is kept on its own, without being asked (see
 * useKeepReadingPlace), and the list of bookmarks is the Bookmarks panel's.
 */
export function BookmarkButton({
  className = ICON,
  children,
  onDone,
}: {
  className?: string
  /** The button's face, given whether a bookmark is on the page; the bookmark alone when left out. */
  children?: (marked: boolean) => ReactNode
  /** Run once the bookmark is made or removed: a menu closing itself. */
  onDone?: () => void
} = {}) {
  const t = useTranslations('reader')
  const viewed = useViewedBook()
  const marked = useBookmarkedHere()
  // A nonce, so a second click restarts the timer.
  const [asked, setAsked] = useState<{ n: number; text: string } | null>(null)
  const [shown, setShown] = useState(false)
  useEffect(() => {
    if (!asked) return
    setShown(true)
    const id = window.setTimeout(() => setShown(false), NOTE_MS)
    return () => window.clearTimeout(id)
  }, [asked])
  const note = usePresence<HTMLParagraphElement>(shown, { direction: 'fade' })

  const onClick = async () => {
    const say = (text: string) => setAsked((a) => ({ n: (a?.n ?? 0) + 1, text }))
    const point = firstVisiblePoint()
    const chunk = point ? useMarksStore.getState().chunks.find((c) => c.index === point.chunkIndex) : null
    if (!point || !chunk || !viewed) return say(t('bookmarkButton.noText'))

    const store = useBookmarksStore.getState()
    // Every bookmark whose word is on the page: the fill says one is here,
    // so pressing must take it away wherever on the page it sits.
    const here = bookmarksOnPage(store.bookmarks)
    if (here.length > 0) {
      for (const b of here) {
        store.remove(b.id)
        void fetch(`/api/bookmarks/${b.id}`, { method: 'DELETE' }).catch(() => {})
      }
      onDone?.()
      return say(t('bookmarkButton.removed'))
    }

    // The word it points at, not the middle of one.
    let start = Math.min(point.start, chunk.rawText.length)
    while (start > 0 && !/\s/.test(chunk.rawText[start - 1])) start--
    try {
      const res = await fetch('/api/bookmarks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chunkId: chunk.id, start }),
      })
      if (!res.ok) return say(t('bookmarkButton.failed'))
      const saved = (await res.json()) as { id: string; chunkId: string; start: number; createdAt: string }
      store.add({ id: saved.id, chunkId: saved.chunkId, start: saved.start, createdAt: saved.createdAt })
      onDone?.()
      say(t('bookmarkButton.added'))
    } catch {
      say(t('bookmarkButton.failed'))
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => void onClick()}
        aria-label={children ? undefined : marked ? t('bookmarkButton.remove') : t('bookmarkButton.add')}
        data-tip={children ? undefined : marked ? t('bookmarkButton.remove') : t('bookmarkButton.add')}
        data-tip-align="end"
        className={className}
      >
        {children ? children(marked) : <Bookmark aria-hidden className="h-4 w-4" fill={marked ? 'currentColor' : 'none'} />}
      </button>
      {note.mounted && asked ? (
        <p
          ref={note.ref}
          role="status"
          style={{ bottom: `calc(var(${PLAYER_BAR_HEIGHT_VAR}, 0px) + 1rem)` }}
          className="m-rise pointer-events-none fixed left-1/2 z-30 -translate-x-1/2 whitespace-nowrap rounded-control border border-rule bg-ground px-3 py-1.5 font-text text-[13px] text-ink-soft shadow-float"
        >
          {asked.text}
        </p>
      ) : null}
    </>
  )
}
