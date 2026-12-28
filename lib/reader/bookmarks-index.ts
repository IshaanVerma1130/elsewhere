import type { ReaderChunk } from '@/components/reader/ReaderPane'
import { chapterAt, type ChapterStart } from '@/lib/reader/chapter-position'
import type { Bookmark } from '@/stores/bookmarksStore'

export type BookmarkRow = {
  id: string
  chunkId: string
  chunkIndex: number
  start: number
  chapterTitle: string
  /** The words from the bookmarked spot on. */
  excerpt: string
  createdAt: string
}

const EXCERPT_CHARS = 110

/**
 * The reader's bookmarks in the order the book reads, each with the words
 * it points at.
 *
 * A bookmark stores an offset, not words; the words are sliced from the
 * passage. Ordered by position in the text rather than by when they were
 * made, so the list reads like the book. One whose passage the reader no
 * longer holds is left out rather than shown blank.
 */
export function bookmarksIndex(
  bookmarks: Bookmark[],
  chunks: ReaderChunk[],
  starts: ChapterStart[],
): BookmarkRow[] {
  const byId = new Map(chunks.map((c) => [c.id, c]))
  const rows: BookmarkRow[] = []
  for (const b of bookmarks) {
    const chunk = byId.get(b.chunkId)
    if (!chunk) continue
    rows.push({
      id: b.id,
      chunkId: b.chunkId,
      chunkIndex: chunk.index,
      start: b.start,
      chapterTitle: chapterAt(starts, chunk.index)?.title ?? '',
      excerpt: chunk.rawText.slice(b.start, b.start + EXCERPT_CHARS).replace(/\s+/g, ' ').trim(),
      createdAt: b.createdAt,
    })
  }
  return rows.sort((a, b) => a.chunkIndex - b.chunkIndex || a.start - b.start)
}
