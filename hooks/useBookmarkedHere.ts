'use client'

import { useEffect, useState } from 'react'
import { useBookmarksStore } from '@/stores/bookmarksStore'
import { useReaderView } from '@/stores/readerViewStore'
import { bookmarksOnPage } from '@/lib/reader/visible-chunk'

/** How long the page must rest before it is looked at: a scroll moves it every frame. */
const SETTLE_MS = 150

/** Whether a bookmark sits on the page now showing: what the button's fill says. */
export function useBookmarkedHere(): boolean {
  const bookmarks = useBookmarksStore((s) => s.bookmarks)
  const [marked, setMarked] = useState(false)

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    const look = () => {
      timer = null
      setMarked(bookmarksOnPage(useBookmarksStore.getState().bookmarks).length > 0)
    }
    const soon = (ms: number) => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(look, ms)
    }
    const moved = () => soon(SETTLE_MS)
    // Once the page has laid out and glided to where it opened.
    soon(600)
    window.addEventListener('scroll', moved, { passive: true })
    window.addEventListener('resize', moved)
    const unsubscribe = useReaderView.subscribe((now, before) => {
      if (now.position !== before.position || now.pages !== before.pages) moved()
    })
    return () => {
      window.removeEventListener('scroll', moved)
      window.removeEventListener('resize', moved)
      unsubscribe()
      if (timer) clearTimeout(timer)
    }
  }, [])

  // A bookmark added or removed changes the answer without the page moving.
  useEffect(() => {
    setMarked(bookmarksOnPage(bookmarks).length > 0)
  }, [bookmarks])

  return marked
}
