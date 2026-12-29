'use client'

import { useState } from 'react'
import { usePlayerStore } from '@/stores/playerStore'
import type { ManifestEntry } from '@/lib/player/manifest'
import { useViewedBook } from './ViewedBook'

type EntriesState = [ManifestEntry[], (entries: ManifestEntry[]) => void]

/**
 * What audio exists for a book, shared by everything that needs it.
 *
 * Before this was shared, the transport kept its own copy and two other
 * surfaces built theirs from the server's page-load snapshot. After a voice
 * change they disagreed: the reader apportioned its highlight using the OLD
 * voice's durations against the NEW voice's media time, so a slower voice ran
 * the highlight ahead of the narration and pinned it to the last sentence of
 * every chunk. And once the player learned to pick up audio generated during
 * the session, the reader could not highlight any of it.
 *
 * The owner is now the player store while it carries the book, and the page
 * (BookSession) while it does not. This is the transport's side: the shared
 * copy when its book is the one the store carries, its own state when it is
 * rendered alone - the sample, and tests - so it never needs a page above it.
 */
export function useBookEntries(initial: ManifestEntry[], bookId?: string): EntriesState {
  const shared = usePlayerStore((s) => (bookId !== undefined && s.book?.bookId === bookId ? s.entries : null))
  const setShared = usePlayerStore((s) => s.setEntries)
  const local = useState(initial)
  return shared ? [shared, setShared] : local
}

/**
 * Read-only access for surfaces that never change the entries themselves:
 * the player's copy when the player carries this page's book, the page's own
 * otherwise, and `fallback` when there is no page at all.
 */
export function useBookEntriesValue(fallback: ManifestEntry[]): ManifestEntry[] {
  const viewed = useViewedBook()
  const carried = usePlayerStore((s) => (viewed && s.book?.bookId === viewed.bookId ? s.entries : null))
  return carried ?? viewed?.entries ?? fallback
}
