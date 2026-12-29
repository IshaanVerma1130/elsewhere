'use client'

import { useLayoutEffect, type ComponentProps } from 'react'
import { useSynthesisStore } from '@/stores/synthesisStore'
import { useReaderView, type ReaderView } from '@/stores/readerViewStore'
import { useBookmarksStore, type Bookmark } from '@/stores/bookmarksStore'
import { ReaderChrome } from './ReaderChrome'

/**
 * The chrome as the server page mounts it. The page cannot hand a function
 * down, and the Studio's opener lives with the synthesis panel's handle -
 * for this book only, never another book's that is still registered.
 */
export function ReaderChromeHost({
  bookId,
  defaultView,
  bookmarks,
  ...props
}: Omit<ComponentProps<typeof ReaderChrome>, 'onAudio'> & {
  bookId: string
  /** The account's default view, null until chosen. */
  defaultView: ReaderView | null
  /** What the reader has bookmarked in this book, from the server. */
  bookmarks: Bookmark[]
}) {
  const openStudio = useSynthesisStore((s) => (s.handle?.bookId === bookId ? s.handle.openStudio : undefined))
  // A layout effect, so the view is settled before the reader's own
  // (passive) effect starts watching it - no Scroll flash before Pages.
  useLayoutEffect(() => {
    useReaderView.getState().configure(bookId, defaultView)
  }, [bookId, defaultView])
  useLayoutEffect(() => {
    useBookmarksStore.getState().set(bookmarks)
    return () => useBookmarksStore.getState().set([])
  }, [bookmarks])
  return <ReaderChrome {...props} onAudio={() => openStudio?.()} />
}
