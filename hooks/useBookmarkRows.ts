'use client'

import { useMemo } from 'react'
import { useBookmarksStore } from '@/stores/bookmarksStore'
import { useMarksStore } from '@/stores/marksStore'
import { bookmarksIndex, type BookmarkRow } from '@/lib/reader/bookmarks-index'
import type { ChapterStart } from '@/lib/reader/chapter-position'

/** The book's bookmarks, in reading order: what the panel lists and the bar counts. */
export function useBookmarkRows(starts: ChapterStart[]): BookmarkRow[] {
  const bookmarks = useBookmarksStore((s) => s.bookmarks)
  const chunks = useMarksStore((s) => s.chunks)
  return useMemo(() => bookmarksIndex(bookmarks, chunks, starts), [bookmarks, chunks, starts])
}
