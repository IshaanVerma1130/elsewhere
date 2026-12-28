'use client'

import { useSyncExternalStore } from 'react'
import { uploadBook, DuplicateUploadError, LimitReachedError, type UploadLimitReason } from '@/lib/upload/client'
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
    asLimit: (err) => (err instanceof LimitReachedError ? err.reason : null),
    sleep,
    backoffMs,
    maxAttempts: 6,
    onAdded: (book) => onAdded?.(book),
  })
  return manager
}

/*
 * The limit sheet for a refused add. One sheet for the tab, mounted by the
 * DownloadManagerHost in the root layout; the store's button and the tray's
 * line only say which limit to show.
 */
let limitSheet: UploadLimitReason | null = null
const limitListeners = new Set<() => void>()

export function showLimitSheet(reason: UploadLimitReason | null): void {
  limitSheet = reason
  for (const l of limitListeners) l()
}

export function useLimitSheet(): UploadLimitReason | null {
  return useSyncExternalStore(
    (l) => {
      limitListeners.add(l)
      return () => limitListeners.delete(l)
    },
    () => limitSheet,
    () => null,
  )
}

const NONE: readonly Download[] = []

export function useDownloads(): readonly Download[] {
  const m = downloads()
  return useSyncExternalStore(m.subscribe, m.getSnapshot, () => NONE)
}
