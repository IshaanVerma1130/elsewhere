'use client'

import { usePagePlayer } from '@/components/player/ViewedBook'
import { useReaderStore } from '@/stores/readerStore'
import { chapterAt, type ChapterStart } from '@/lib/reader/chapter-position'

export type { ChapterStart }

/**
 * The chapter the reader is actually in, named in the running head - which
 * is what a running head is for. A segment number on its own ("segment 296
 * of 448") locates you in the file, not in the book.
 *
 * The lookup is shared with the contents list, which highlights the same
 * chapter. Two copies of it would eventually disagree, and the head naming
 * one chapter while the sidebar marks another is worse than neither.
 */
export function RunningChapter({ starts }: { starts: ChapterStart[] }) {
  const chunkIndex = usePagePlayer((s) => s.chunkIndex)
  const viewChapterId = useReaderStore((s) => s.viewChapterId)
  // The chapter on screen; the narration's until the page has been
  // measured. See readerStore.viewChapterId.
  const title =
    (viewChapterId ? starts.find((s) => s.chapterId === viewChapterId) : chapterAt(starts, chunkIndex))?.title ?? ''
  // Keyed on the title so a new chapter drops into the band rather than
  // being swapped under the reader's eye.
  return (
    <span key={title} data-running-chapter className="m-sink block truncate">
      {title}
    </span>
  )
}
