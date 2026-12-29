'use client'

import { useMemo } from 'react'
import { buildTimeline, overlayLocal, type Timeline } from '@/lib/player/timeline'
import { useLocalAudio } from '@/components/player/LocalAudio'
import type { ManifestEntry } from '@/lib/player/manifest'

/**
 * The timeline as THIS device sees it.
 *
 * On a browser-storage deployment the server's manifest reports every
 * rendition with a null storage key - the bytes never reached it - so the
 * server's honest answer is "nothing is generated". Only the local overlay
 * puts back what this browser is holding.
 *
 * A hook rather than two lines at each call site, because three components
 * build this timeline and only the reader remembered the overlay. The
 * transport therefore said "No audio yet - generate some segments above"
 * with 23 segments sitting in IndexedDB, and the head's reading-position line
 * never appeared. Forgetting it is silent and looks exactly like
 * having generated nothing, so the only real fix is to make it unforgettable.
 */
export function useLocalTimeline(entries: ManifestEntry[]): Timeline {
  const { held } = useLocalAudio()
  return useMemo(() => overlayLocal(buildTimeline(entries), held), [entries, held])
}
