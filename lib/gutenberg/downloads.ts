'use client'

import { useSyncExternalStore } from 'react'
import { uploadBook, DuplicateUploadError } from '@/lib/upload/client'
import {
  DownloadManager,
  backoffMs,
  sleep,
  type Download,
} from '@/lib/gutenberg/download-manager'

/**
 * The one download manager for this tab. Module-level, so it outlives any
 * page: the root layout mounts DownloadManagerHost, which wires the shelf's
 * refresh to it, and a download started in the library carries on while the
 * reader moves to another page.
 */
let manager: DownloadManager | null = null
let onAdded: ((book: { id: string; title: string }) => void) | null = null

/** What happens after a book lands on the shelf. Set by the host; cleared when it unmounts. */
export function setOnAdded(fn: ((book: { id: string; title: string }) => void) | null): void {
  onAdded = fn
}

export function downloads(): DownloadManager {
  manager ??= new DownloadManager({
    fetch: (input, init) => fetch(input, init),
    // The existing path, unchanged: parse, hash, duplicate check, send.
    addToLibrary: uploadBook,
    asDuplicate: (err) => (err instanceof DuplicateUploadError ? err.book : null),
    sleep,
    backoffMs,
    maxAttempts: 6,
    onAdded: (book) => onAdded?.(book),
  })
  return manager
}

const NONE: readonly Download[] = []

export function useDownloads(): readonly Download[] {
  const m = downloads()
  return useSyncExternalStore(m.subscribe, m.getSnapshot, () => NONE)
}
