import { usePlayerStore } from '@/stores/playerStore'
import { htmlChunkRangeByIndex } from './html-chapters'

/**
 * The word a reader stopped on, for the book they are in.
 *
 * The transport names a place by second, and a second resolves to a
 * sentence at best - or to the top of the passage in a book with no audio.
 * Passages run 150 to 250 words, so landing on the passage start puts a
 * reader up to a page behind where they were. This is the finer place, the
 * one a bookmark keeps: a character offset into the passage, which no
 * width, text size or view changes.
 */
type Place = { bookId: string; chunkIndex: number; charOffset: number }

let place: Place | null = null

export function setReadingPlace(bookId: string, chunkIndex: number, charOffset: number | null): void {
  place = charOffset === null ? null : { bookId, chunkIndex, charOffset }
}

// The word belongs to a reader who is looking, not listening: once the
// transport plays or is moved, it is no longer where they are.
if (typeof window !== 'undefined') {
  let seek = usePlayerStore.getState().seekId
  usePlayerStore.subscribe((s) => {
    const moved = s.seekId !== seek
    seek = s.seekId
    if (place && (s.isPlaying || moved)) place = null
  })
}

/**
 * What to bring to the reading line for a word of a passage: its Range in a
 * chapter in the book's own markup, otherwise the piece of the passage that
 * holds it. Null when the passage is not on the page yet.
 */
export function wordTarget(chunkIndex: number, charOffset: number): Element | Range | null {
  const range = htmlChunkRangeByIndex(chunkIndex, charOffset, charOffset + 1)
  if (range) return range
  let el: HTMLElement | null = null
  for (const piece of document.querySelectorAll<HTMLElement>(`[data-chunk-index="${chunkIndex}"]`)) {
    if (Number(piece.dataset.chunkOffset ?? 0) > charOffset) break
    el = piece
  }
  return el
}

/** wordTarget for the saved word, when there is one for this passage. */
export function readingPlaceTarget(bookId: string | undefined, chunkIndex: number): Element | Range | null {
  if (!place || place.bookId !== bookId || place.chunkIndex !== chunkIndex) return null
  return wordTarget(chunkIndex, place.charOffset)
}

/**
 * The word to save beside a transport position. Every save from the bar
 * would otherwise write null, and the reader's word - saved a moment
 * earlier - would be gone before the book was next opened. Only while the
 * transport is still where the reader left it: a second the audio moved to
 * is not a word.
 */
export function readingWordFor(
  bookId: string,
  chunkIndex: number,
  offsetMs: number,
): { charOffset: number } | Record<string, never> {
  return place && offsetMs === 0 && place.bookId === bookId && place.chunkIndex === chunkIndex
    ? { charOffset: place.charOffset }
    : {}
}
