'use client'

import { useEffect, useSyncExternalStore } from 'react'
import { useRouter } from 'next/navigation'
import { uploadBook, DuplicateUploadError, LimitReachedError, type UploadLimitReason, type UploadStage } from '@/lib/upload/client'
import { isBookFile } from '@/lib/book/formats'

/** How long "Ready" stays after the last book, before the button goes idle. */
const READY_HOLD_MS = 1200

/**
 * What happened to one file, said in words. Only `error` is a failure: a
 * `duplicate` (refused, already on the shelf) and a `similar` (added, but
 * the reader may have meant to keep only one) are information, so they do
 * not borrow the failure colour.
 */
export type UploadNotice = {
  kind: 'error' | 'duplicate' | 'similar'
  file: string
  message?: string
  /** A notice this module words itself; the button says it in the reader's language. */
  code?: 'skipped' | 'notBook' | 'uploadFailed'
  count?: number
  names?: string
  book?: { id: string; title: string }
}

type UploadState = {
  stage: UploadStage | null
  notices: UploadNotice[]
  /** Which book of how many, while a shelf's worth is going up. */
  queue: { at: number; total: number } | null
  /**
   * The last book of the selection failed. The ring stays, in the failed
   * tone and saying so in words, until the next drop or choose.
   */
  failed: boolean
  /** The plan limit the last book ran into, until the limit sheet is closed. */
  limit: UploadLimitReason | null
}

/*
 * One upload per tab, outside any component. The empty Library's button is
 * replaced by the shelf's the moment the first book lands; with the state
 * inside the button, the rest of the selection went on in an unmounted
 * component - no progress, no notices - and the new, idle button would
 * start a second upload beside it.
 */
let state: UploadState = { stage: null, notices: [], queue: null, failed: false, limit: null }
const listeners = new Set<() => void>()
const set = (patch: Partial<UploadState>) => {
  state = { ...state, ...patch }
  for (const l of listeners) l()
}
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}
let running = false
/** Files chosen or dropped while a selection was still going up: they go next. */
let pending: File[] = []
let readyTimer: ReturnType<typeof setTimeout> | undefined
/** The mounted page's refresh, so each book lands on the shelf as it is added. */
let refresh: () => void = () => {}


/**
 * A whole selection, one book at a time.
 *
 * Sequential on purpose. Opening a book is the expensive half and it runs
 * on this thread; two books at once would stall the page, and the server
 * this posts to may be a Raspberry Pi. The wait is the same either way -
 * the work is the same work.
 */
async function handleFiles(chosen: File[]): Promise<void> {
  const files = chosen.filter(isBookFile)
  const skipped = chosen.length - files.length
  const skippedNotice = (n: number): UploadNotice => ({
    kind: 'error',
    file: '',
    code: 'skipped',
    count: n,
  })

  if (running) {
    // Queued behind the books already going up, and said so at the end.
    pending.push(...files)
    if (skipped > 0) set({ notices: [...state.notices, skippedNotice(skipped)] })
    return
  }

  // A new selection answers the last one: its Failed, or its Ready that
  // had not yet run out, goes now.
  clearTimeout(readyTimer)
  set({ failed: false, stage: null })
  if (files.length === 0) {
    set({
      notices:
        skipped > 0
          ? [
              {
                kind: 'error',
                file: '',
                code: 'notBook',
                names: chosen.map((f) => f.name).join(', '),
              },
            ]
          : [],
    })
    return
  }

  running = true
  set({ notices: [] })
  const found: UploadNotice[] = []
  // How the last book ended decides what the button shows afterwards.
  let last: 'ready' | 'failed' | 'answered' = 'ready'
  pending = [...files]
  let done = 0

  while (pending.length > 0) {
    const file = pending.shift()!
    done += 1
    set({ queue: { at: done, total: done + pending.length }, stage: { phase: 'reading', fraction: 0 } })
    try {
      const { similar } = await uploadBook(file, (stage) => set({ stage }))
      last = 'ready'
      if (similar) found.push({ kind: 'similar', file: file.name, book: similar })
      // Per book, not once at the end: the shelf fills in as they land,
      // which is the only progress worth watching on a long selection.
      refresh()
    } catch (err) {
      // A duplicate and a plan limit are the server answering, not failing.
      last = err instanceof DuplicateUploadError || err instanceof LimitReachedError ? 'answered' : 'failed'
      // One bad file does not cancel the rest. Losing four good books
      // because the third was malformed would be the worse failure by
      // far - and the reader would have to work out which one it was.
      if (err instanceof DuplicateUploadError) {
        found.push({ kind: 'duplicate', file: file.name, book: err.book })
      } else if (err instanceof LimitReachedError) {
        // The limit sheet says what stopped the book and what to do, so no
        // sentence is added here. A full shelf refuses every book behind
        // this one too, so they are not parsed only to be refused; text
        // over the limit is per book, and a smaller one may still fit.
        set({ limit: err.reason })
        if (err.reason === 'books') pending = []
      } else {
        found.push(
          err instanceof Error
            ? { kind: 'error', file: file.name, message: err.message }
            : { kind: 'error', file: file.name, code: 'uploadFailed' },
        )
      }
    }
  }

  running = false
  set({ queue: null })
  if (last === 'failed') {
    // The ring is left where the book stopped, and says so.
    set({ failed: true })
  } else if (last === 'ready') {
    readyTimer = setTimeout(() => set({ stage: null }), READY_HOLD_MS)
  } else {
    // Already on the shelf, or the plan's limit: an answer, not an outcome to dwell on.
    set({ stage: null })
  }
  if (skipped > 0) found.push(skippedNotice(skipped))
  // Kept alongside any "not a book" said about a drop made mid-run.
  set({ notices: [...state.notices, ...found] })
}

/** Adding books from this computer: every Add book on the page shows the same upload. */
export function useEpubUpload() {
  const router = useRouter()
  useEffect(() => {
    refresh = () => router.refresh()
  }, [router])
  const s = useSyncExternalStore(subscribe, () => state, () => state)
  const busy = s.stage !== null && s.stage.phase !== 'ready' && !s.failed
  return { ...s, busy, handleFiles, dismiss: () => set({ notices: [] }), closeLimit: () => set({ limit: null }) }
}
