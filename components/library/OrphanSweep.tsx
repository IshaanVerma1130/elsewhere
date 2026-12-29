'use client'

import { useAudioStore, useOrphanSweep } from '@/hooks/useAudioStore'

/**
 * Drops audio this browser is holding for books the account no longer has.
 *
 * Rendered on the shelf because that is the one page that knows the whole
 * list. A book deleted on ANOTHER device leaves its blobs here forever - the
 * server cascade cannot reach them, and the delete that would have is not
 * happening in this browser - so without this a drive quietly fills with
 * audio for books that no longer exist.
 *
 * Renders nothing. It is housekeeping, and reporting it would be telling the
 * reader about a problem they never had.
 */
export function OrphanSweep({ bookIds }: { bookIds: string[] }) {
  // Every book may hold local audio now - a device book's own copy, or a
  // cloud book's passages still in transit - so the sweep always runs.
  const { store } = useAudioStore(true)
  useOrphanSweep(store, bookIds)
  return null
}
