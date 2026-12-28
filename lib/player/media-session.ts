import type { ChapterStart } from '@/lib/reader/chapter-position'
import { chapterAt } from '@/lib/reader/chapter-position'
import { nextGeneratedIndex, type Timeline } from '@/lib/player/timeline'

/**
 * What the OS is told is playing. Lock screens, Bluetooth headsets and car
 * screens read this through the Media Session API; without it they show the
 * browser's name, or nothing.
 */
export type MediaInfo = { title: string; author: string | null; artworkUrl: string | null }

/** The sizes are a hint to the OS; one image at every size is allowed. */
const ARTWORK_SIZES = ['96x96', '256x256', '512x512']

/**
 * The chapter leads: a lock screen shows two lines, and "what part am I
 * in" is the one a listener cannot get from the cover. The book and its
 * author share the second line; a book with no chapters falls back to its
 * own title on the first.
 */
export function metadataInit(media: MediaInfo, chapterTitle: string | null): MediaMetadataInit {
  const src = media.artworkUrl
  const byline = media.author ? `${media.title} \u2014 ${media.author}` : media.title
  return {
    title: chapterTitle ?? media.title,
    artist: chapterTitle ? byline : (media.author ?? ''),
    album: media.title,
    artwork: src ? ARTWORK_SIZES.map((sizes) => ({ src, sizes })) : [],
  }
}

/** Seconds, clamped: setPositionState throws if position exceeds duration. */
export function positionState(globalMs: number, totalMs: number, speed: number): MediaPositionState {
  const duration = Math.max(0, totalMs / 1000)
  return { duration, position: Math.min(Math.max(0, globalMs / 1000), duration), playbackRate: speed }
}

/** Within this long of a chapter's start, "previous" means the chapter before. */
const RESTART_WINDOW_MS = 3_000

/**
 * The chunk a chapter jump lands on: the first generated chunk at or after
 * the target chapter's start, or null when there is nowhere to go.
 */
export function chapterTarget(
  starts: ChapterStart[],
  timeline: Timeline,
  chunkIndex: number,
  msIntoChapter: number,
  dir: 1 | -1,
): number | null {
  if (starts.length === 0) return null
  const current = chapterAt(starts, chunkIndex)
  const at = current ? starts.indexOf(current) : 0
  const target =
    dir === 1
      ? starts[at + 1]
      : msIntoChapter > RESTART_WINDOW_MS
        ? starts[at]
        : (starts[at - 1] ?? starts[at])
  if (!target) return null
  return nextGeneratedIndex(timeline, target.startIndex)
}
