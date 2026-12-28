/**
 * Downloads Project Gutenberg books in the browser, one at a time, and hands
 * each finished EPUB to the normal upload path.
 *
 * Browser-side on purpose: the bytes land in the reader's tab, where the
 * existing upload (lib/upload/client.ts) parses, hashes and de-duplicates
 * them exactly as if the reader had dropped the file. Nothing here reaches
 * for a second ingest path.
 *
 * A connection that drops half way is the normal case, not the exception
 * (a long file over a phone, a laptop lid, a proxy that gives up), so the
 * bytes already held are kept and the next attempt asks for the REST with a
 * Range header. Starting over from byte zero on every drop is what makes a
 * 20 MB book on a bad connection never finish.
 *
 * Plain TypeScript with injected dependencies; the React side is
 * components/library/DownloadManagerHost.tsx.
 */

// Type only: this file stays free of the upload path's runtime.
import type { UploadLimitReason } from '@/lib/upload/client'

export type DownloadStatus =
  | 'queued'
  | 'downloading'
  /** Waiting out a backoff after a failed attempt; the bytes so far are kept. */
  | 'retrying'
  | 'paused'
  /** Downloaded; the upload path is parsing and sending it. */
  | 'adding'
  | 'added'
  /** The upload path refused it: this exact book is already on the shelf. */
  | 'duplicate'
  | 'failed'

export type Download = {
  /** Project Gutenberg's book number. */
  id: number
  title: string
  status: DownloadStatus
  /** Bytes held so far. */
  received: number
  /** The whole file's size once known, else null. */
  total: number | null
  /** 0..1 of the upload path's own work, while `adding`. */
  addFraction: number
  /** Failed attempts since bytes last arrived. */
  attempt: number
  error?: string
  /**
   * Set with a `failed` status when the add was refused by the plan (a full
   * shelf, too much text). Trying again fails the same way, so the tray and
   * the store offer the limit sheet instead.
   */
  limit?: UploadLimitReason
  /** The shelf's book, once added or found to be a duplicate. */
  book?: { id: string; title: string }
  /** Added, but the shelf already had a book with this title: the reader may have meant to keep one. */
  similar?: { id: string; title: string }
}

export type AddToLibrary = (
  file: File,
  onStage: (stage: { phase: string; fraction: number }) => void,
  meta: { gutenbergId: number },
) => Promise<{ id: string; similar?: { id: string; title: string } | null }>

export type DownloadDeps = {
  fetch: typeof fetch
  /** lib/upload/client's uploadBook. */
  addToLibrary: AddToLibrary
  /** True when `err` is the upload path saying the book is already on the shelf. */
  asDuplicate: (err: unknown) => { id: string; title: string } | null
  /** The plan limit `err` is the upload path reporting, or null for any other failure. */
  asLimit: (err: unknown) => UploadLimitReason | null
  sleep: (ms: number, signal: AbortSignal) => Promise<void>
  backoffMs: (attempt: number) => number
  maxAttempts: number
  /** Called after a book has been added, so the shelf can refresh. */
  onAdded?: (book: { id: string; title: string }) => void
}

/** The status says no, and asking again will not change the answer. */
class Fatal extends Error {}
/** Worth another attempt, from where the bytes stopped. */
class Retryable extends Error {
  constructor(message: string, readonly waitMs?: number) {
    super(message)
  }
}

type Entry = {
  pub: Download
  chunks: Uint8Array[]
  etag: string | null
  abort: AbortController | null
  /** Set by pause(): an aborted attempt is a pause, not a failure. */
  paused: boolean
  file: File | null
}

/** 0-100 for a progress label, or null while the size is not known. */
export function percentOf(d: Download): number | null {
  if (d.status === 'adding') return Math.round(d.addFraction * 100)
  if (d.total && d.total > 0) return Math.min(100, Math.floor((d.received / d.total) * 100))
  return null
}

export function epubUrl(id: number): string {
  return `/api/gutenberg/${id}/epub`
}

/** "Pride & Prejudice: a novel" -> "Pride & Prejudice a novel.epub". A filename, not a title. */
export function fileNameFor(title: string): string {
  const cleaned = title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim()
  return `${cleaned.slice(0, 120) || 'book'}.epub`
}

/** `bytes 100-199/5000` -> { start: 100, total: 5000 }. */
function parseContentRange(value: string | null): { start: number; total: number | null } | null {
  const match = value ? /^bytes\s+(\d+)-\d+\/(\d+|\*)$/.exec(value.trim()) : null
  if (!match) return null
  return { start: Number(match[1]), total: match[2] === '*' ? null : Number(match[2]) }
}

/** How often progress is announced. Chunks arrive far faster than a screen can use. */
const PROGRESS_NOTIFY_MS = 120

export class DownloadManager {
  private entries: Entry[] = []
  private listeners = new Set<() => void>()
  private snapshot: readonly Download[] = []
  private running = false
  private lastNotify = 0

  constructor(private deps: DownloadDeps) {}

  // Bound, because useSyncExternalStore takes them as bare functions.
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  getSnapshot = (): readonly Download[] => this.snapshot

  /** Queues a book. A book already queued, downloading or paused is left as it is. */
  start(book: { id: number; title: string }): void {
    const existing = this.entries.find((e) => e.pub.id === book.id)
    if (existing) {
      // A finished or failed entry is replaced by a fresh one; a live one is not doubled.
      if (['added', 'duplicate', 'failed'].includes(existing.pub.status)) this.drop(book.id)
      else return
    }
    this.entries.push({
      pub: {
        id: book.id,
        title: book.title,
        status: 'queued',
        received: 0,
        total: null,
        addFraction: 0,
        attempt: 0,
      },
      chunks: [],
      etag: null,
      abort: null,
      paused: false,
      file: null,
    })
    this.publish(true)
    void this.pump()
  }

  pause(id: number): void {
    const entry = this.find(id)
    if (!entry) return
    const { status } = entry.pub
    if (status === 'queued') {
      entry.paused = true
      this.set(entry, { status: 'paused' })
    } else if (status === 'downloading' || status === 'retrying') {
      entry.paused = true
      entry.abort?.abort()
    }
  }

  resume(id: number): void {
    const entry = this.find(id)
    if (!entry || entry.pub.status !== 'paused') return
    entry.paused = false
    this.set(entry, { status: 'queued' })
    void this.pump()
  }

  /** Stops it and forgets the bytes. Not offered once the upload path has the file. */
  cancel(id: number): void {
    const entry = this.find(id)
    if (!entry || entry.pub.status === 'adding') return
    entry.abort?.abort()
    this.drop(id)
  }

  /** A failed download goes again from the bytes it holds; a failed add goes again with the file it holds. */
  retry(id: number): void {
    const entry = this.find(id)
    if (!entry || entry.pub.status !== 'failed') return
    entry.paused = false
    this.set(entry, { status: 'queued', attempt: 0, error: undefined, limit: undefined })
    void this.pump()
  }

  /** Removes a finished line (added, duplicate or failed) from the tray. */
  dismiss(id: number): void {
    const entry = this.find(id)
    if (entry && ['added', 'duplicate', 'failed'].includes(entry.pub.status)) this.drop(id)
  }

  /**
   * The shelf's book `bookId` was deleted: a finished line that points at
   * it would offer "In your Library · Open" for a book that is gone.
   */
  forgetBook(bookId: string): void {
    const gone = this.entries.filter(
      (e) => e.pub.book?.id === bookId && (e.pub.status === 'added' || e.pub.status === 'duplicate'),
    )
    for (const e of gone) this.drop(e.pub.id)
  }

  /** Resolves when nothing is queued, running or waiting to retry. Paused entries do not count. */
  async idle(): Promise<void> {
    while (this.running || this.entries.some((e) => e.pub.status === 'queued')) {
      await new Promise((r) => setTimeout(r, 5))
    }
  }

  // ---------------------------------------------------------------------

  private find(id: number): Entry | undefined {
    return this.entries.find((e) => e.pub.id === id)
  }

  private drop(id: number): void {
    this.entries = this.entries.filter((e) => e.pub.id !== id)
    this.publish(true)
  }

  private set(entry: Entry, patch: Partial<Download>, quiet = false): void {
    entry.pub = { ...entry.pub, ...patch }
    this.publish(!quiet)
  }

  /** `force` for state changes; progress ticks are rate-limited. */
  private publish(force: boolean): void {
    const now = Date.now()
    if (!force && now - this.lastNotify < PROGRESS_NOTIFY_MS) return
    this.lastNotify = now
    this.snapshot = this.entries.map((e) => e.pub)
    for (const l of this.listeners) l()
  }

  /** One book at a time, in the order they were asked for. */
  private async pump(): Promise<void> {
    if (this.running) return
    this.running = true
    try {
      for (;;) {
        const next = this.entries.find((e) => e.pub.status === 'queued')
        if (!next) return
        await this.process(next)
      }
    } finally {
      this.running = false
    }
  }

  private async process(entry: Entry): Promise<void> {
    if (!entry.file) {
      for (;;) {
        this.set(entry, { status: 'downloading' })
        try {
          await this.attempt(entry)
          break
        } catch (err) {
          if (!this.entries.includes(entry)) return // cancelled
          if (entry.paused) {
            this.set(entry, { status: 'paused' })
            return
          }
          if (err instanceof Fatal) return this.fail(entry, err.message)
          const reason = err instanceof Error ? err.message : 'Download interrupted'
          if (entry.pub.attempt + 1 >= this.deps.maxAttempts) {
            return this.fail(entry, `${reason}. Try again to continue from where it stopped.`)
          }
          const attempt = entry.pub.attempt + 1
          this.set(entry, { status: 'retrying', attempt })
          const wait = err instanceof Retryable && err.waitMs !== undefined ? err.waitMs : this.deps.backoffMs(attempt)
          entry.abort = new AbortController()
          try {
            await this.deps.sleep(wait, entry.abort.signal)
          } catch {
            // Woken by pause or cancel; the checks at the top of the next
            // pass (or just below) say which.
          }
          if (!this.entries.includes(entry)) return
          if (entry.paused) {
            this.set(entry, { status: 'paused' })
            return
          }
        }
      }
      entry.file = new File(entry.chunks as BlobPart[], fileNameFor(entry.pub.title), {
        type: 'application/epub+zip',
      })
      entry.chunks = []
    }

    this.set(entry, { status: 'adding', addFraction: 0 })
    try {
      const book = await this.deps.addToLibrary(
        entry.file,
        (stage) => this.set(entry, { addFraction: stage.fraction }, true),
        { gutenbergId: entry.pub.id },
      )
      entry.file = null
      this.set(entry, {
        status: 'added',
        book: { id: book.id, title: entry.pub.title },
        similar: book.similar ?? undefined,
      })
      this.deps.onAdded?.({ id: book.id, title: entry.pub.title })
    } catch (err) {
      const duplicate = this.deps.asDuplicate(err)
      if (duplicate) {
        entry.file = null
        this.set(entry, { status: 'duplicate', book: duplicate })
        return
      }
      // The file is kept, so Retry sends it again rather than downloading it again.
      this.fail(entry, err instanceof Error ? err.message : 'Could not add the book', this.deps.asLimit(err))
    }
  }

  private fail(entry: Entry, error: string, limit: UploadLimitReason | null = null): void {
    this.set(entry, { status: 'failed', error, limit: limit ?? undefined })
  }

  /** One request, from the byte after the last one held, until the stream ends. */
  private async attempt(entry: Entry): Promise<void> {
    const abort = new AbortController()
    entry.abort = abort
    const headers: Record<string, string> = {}
    if (entry.pub.received > 0) {
      headers.range = `bytes=${entry.pub.received}-`
      // If the file has changed since, the server sends the whole new one
      // (200) rather than the tail of a different one.
      if (entry.etag) headers['if-range'] = entry.etag
    }

    let response: Response
    try {
      response = await this.deps.fetch(epubUrl(entry.pub.id), { headers, signal: abort.signal })
    } catch (err) {
      if (abort.signal.aborted) throw err
      throw new Retryable('Connection lost')
    }

    if (response.status === 416) {
      await response.body?.cancel().catch(() => {})
      // Asked for bytes past the end: either everything is already here, or
      // what is held belongs to a file that no longer exists.
      if (entry.pub.total !== null && entry.pub.received === entry.pub.total) return
      this.reset(entry)
      throw new Retryable('The file changed, starting again')
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {})
      if (response.status === 429 || response.status >= 500 || response.status === 408) {
        const retryAfter = Number(response.headers.get('retry-after'))
        throw new Retryable(
          response.status === 429 ? 'Too many requests' : 'Project Gutenberg is not answering',
          Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter, 60) * 1000 : undefined,
        )
      }
      throw new Fatal(
        response.status === 404
          ? 'Project Gutenberg has no EPUB for this book'
          : response.status === 413
            ? 'This book is larger than the size limit'
            : response.status === 401
              ? 'Sign in again to download'
              : `The download was refused (${response.status})`,
      )
    }

    if (response.status === 206) {
      const range = parseContentRange(response.headers.get('content-range'))
      if (!range || range.start !== entry.pub.received) {
        await response.body?.cancel().catch(() => {})
        this.reset(entry)
        throw new Retryable('The server resumed at the wrong place, starting again')
      }
      this.set(entry, { total: range.total ?? entry.pub.total }, true)
    } else {
      // 200: the whole file, whatever was asked for. Bytes already held are
      // from a different request and are discarded rather than joined to it.
      if (entry.pub.received > 0) this.reset(entry)
      const length = Number(response.headers.get('content-length'))
      this.set(entry, { total: Number.isFinite(length) && length > 0 ? length : null }, true)
    }
    entry.etag = response.headers.get('etag') ?? entry.etag

    if (!response.body) throw new Retryable('Project Gutenberg sent no data')
    const reader = response.body.getReader()
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        entry.chunks.push(value)
        // Any bytes at all mean the connection is working: the retry budget
        // is for attempts that get nowhere.
        this.set(entry, { received: entry.pub.received + value.byteLength, attempt: 0 }, true)
      }
    } catch (err) {
      if (abort.signal.aborted) throw err
      throw new Retryable('Connection lost')
    }
    // A stream that ends cleanly but short is a connection that closed early.
    if (entry.pub.total !== null && entry.pub.received < entry.pub.total) {
      throw new Retryable('Connection closed early')
    }
    this.publish(true)
  }

  private reset(entry: Entry): void {
    entry.chunks = []
    entry.etag = null
    this.set(entry, { received: 0, total: null }, true)
  }
}

// ---------------------------------------------------------------------------

/** 1s, 2s, 4s ... capped at 15s: long enough for a handover or a proxy hiccup, short enough to notice. */
export function backoffMs(attempt: number): number {
  return Math.min(15_000, 1000 * 2 ** Math.max(0, attempt - 1))
}

export function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new Error('aborted'))
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(new Error('aborted'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}
