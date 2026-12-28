'use client'

import { createContext, useCallback, useContext, useMemo } from 'react'
import type { ManifestEntry } from '@/lib/player/manifest'
import type { ExportMeta } from '@/lib/audio/export'
import type { ExportChapterInput, ExportChunk } from '@/lib/audio/export'
import { useBookEntriesValue } from '@/components/player/BookEntries'
import { useViewedBook } from '@/components/player/ViewedBook'
import { fetchManifest } from '@/lib/player/manifest-client'
import type { BytesForChunk } from '@/lib/audio/export'
import { useLocalAudio } from '@/components/player/LocalAudio'
import { useLocalTimeline } from '@/hooks/useLocalTimeline'
import { audioUrl } from '@/hooks/useAudiobookPlayer'
import { ExportSection } from './ExportSection'
import { useNotesRows } from '@/hooks/useNotesRows'
import type { ChapterStart } from '@/lib/reader/chapter-position'

const NO_STARTS: ChapterStart[] = []

function toChunks(entries: ManifestEntry[]): ExportChunk[] {
  return entries.map((e) => ({
    chunkId: e.chunkId,
    chapterId: e.chapterId,
    // Zero is safe rather than wrong: a chunk with no duration has no
    // rendition, so it has no storage key, so the bytes lookup returns null
    // and planExport skips it before this number reaches a marker.
    durationMs: e.durationMs ?? 0,
  }))
}

/**
 * The emphasis the place showing these controls wants, for a caller that
 * cannot pass a prop: the Studio is handed them ready-made by the book
 * page, a server component, as a lazy reference it cannot clone.
 */
export const ExportEmphasis = createContext<'primary' | 'secondary' | undefined>(undefined)

/**
 * Supplies the Studio's Export section with this deployment's answer to
 * "where are the bytes", and with the book's notes - from the same
 * useNotesRows the Notes sheet lists, so the two never disagree.
 *
 * A separate client component rather than logic on the book page, because
 * that page is a server component and cannot hold a callback. It reads the
 * shared entries so an export started after generating mid-session includes
 * the audio that just appeared, instead of the page-load snapshot.
 */
export function ExportControls({
  meta,
  chapters,
  fallback,
  starts = NO_STARTS,
  layout,
  emphasis,
}: {
  meta: ExportMeta
  chapters: ExportChapterInput[]
  fallback: ManifestEntry[]
  /** Chapter boundaries, for the notes' Chapter lines. */
  starts?: ChapterStart[]
  layout?: 'picker' | 'buttons'
  emphasis?: 'primary' | 'secondary'
}) {
  const placed = useContext(ExportEmphasis)
  const rows = useNotesRows(starts)
  const entries = useBookEntriesValue(fallback)
  const local = useLocalAudio()

  // Same timeline the ribbon's "N min ready to play" sums - server manifest
  // for this voice, overlaid with whatever this browser is holding - so the
  // button's count can never disagree with the line above it, and moves the
  // moment a run in this tab finishes a chunk.
  const timeline = useLocalTimeline(entries)
  const readyMs = useMemo(
    () => timeline.slots.filter((s) => s.generated).reduce((sum, s) => sum + s.durationMs, 0),
    [timeline],
  )

  const chunks = useMemo(() => toChunks(entries), [entries])

  const bytesFrom = useCallback(
    (from: ManifestEntry[]): BytesForChunk =>
      async (chunkId) => {
        // This browser's own copy first: it is free, and it is the only copy
        // for audio generated here that has not been uploaded yet. A null is
        // not "no audio" - the store is mounted for every book, so a cloud
        // book read on a fresh device gets null here for every chunk - it
        // means "not held here", and the server may still have it.
        if (local.store) {
          const held = await local.store.get(chunkId, local.providerId, local.voiceId)
          if (held) return held
        }

        const entry = from.find((e) => e.chunkId === chunkId)
        if (!entry?.storageKey) return null
        const res = await fetch(audioUrl(entry.storageKey, entry.renditionId))
        // One missing object costs one chunk. Failing the whole export because
        // a single file 404'd would make a four-hour render unexportable.
        if (!res.ok) return null
        return res.blob()
      },
    [local.store, local.providerId, local.voiceId],
  )
  const bytesForChunk = useMemo(() => bytesFrom(entries), [bytesFrom, entries])

  // The shared entries are refreshed at most once per throttle window while
  // a run is in flight, so the last passages of a cloud book can still read
  // "no storage key, no duration" for ten seconds after the Studio says
  // ready. An export started in that window found nothing for them and
  // offered a partial book. Asking the server at the moment of export closes
  // the window; if the ask fails, the shared entries are what we have.
  const viewed = useViewedBook()
  const bookId = viewed?.bookId
  const fresh = useCallback(async () => {
    if (!bookId) return null
    const latest = await fetchManifest(bookId, local.voiceId)
    return { chunks: toChunks(latest), bytesForChunk: bytesFrom(latest) }
  }, [bookId, local.voiceId, bytesFrom])

  return (
    <ExportSection
      meta={meta}
      chunks={chunks}
      chapters={chapters}
      bytesForChunk={bytesForChunk}
      fresh={fresh}
      readyMs={readyMs}
      rows={rows}
      layout={layout}
      emphasis={emphasis ?? placed}
    />
  )
}
