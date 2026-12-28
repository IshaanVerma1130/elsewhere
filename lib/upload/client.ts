import { parseEpub, type ParsedBook, type ParsedChapter, type ParsedImage } from '@/lib/epub/parse'
import { openBook } from '@/lib/book/open'
import { openPdf } from '@/lib/pdf/open'
import { bookFormat, bookSizeProblem } from '@/lib/book/formats'
import { clientLog } from '@/lib/log/client'
import { funnel } from '@/lib/log/funnel'
import { sha256Hex } from '@/lib/upload/hash'
import { splitOversizedChapters } from '@/lib/upload/split'

const MAX_BATCH_BYTES = 1_000_000
const IMAGE_CONCURRENCY = 4

/**
 * Where an upload is, in the reader's terms: reading the file, finding its
 * chapters (the parse), sending the text, sending the pictures, done.
 */
export type UploadPhase = 'reading' | 'chapters' | 'text' | 'images' | 'ready'

/**
 * `fraction` is what a progress ring shows, 0..1. Through `reading` and
 * `chapters` it is the parse's own progress. From `text` on it is bytes sent
 * over bytes to send, so it restarts at 0 when the sending begins: it
 * measures the phase's own work rather than pretending the two are one scale.
 */
export type UploadStage = { phase: UploadPhase; fraction: number }

const encoder = new TextEncoder()

function byteLength(text: string): number {
  return encoder.encode(text).length
}

export function batchChapters(
  chapters: ParsedChapter[],
  maxBytes: number = MAX_BATCH_BYTES,
): ParsedChapter[][] {
  const batches: ParsedChapter[][] = []
  let current: ParsedChapter[] = []
  let size = 0

  for (const original of chapters) {
    // A chapter whose markup would not fit a request goes without it: it
    // reads from its blocks, as every book before the markup did, rather
    // than costing the reader the upload.
    let chapter = original
    if (chapter.html !== undefined && byteLength(chapter.text) + byteLength(chapter.html) > maxBytes) {
      const { html: _dropped, ...rest } = chapter
      chapter = rest
    }
    const chapterBytes = byteLength(chapter.text) + (chapter.html ? byteLength(chapter.html) : 0)

    if (chapterBytes > maxBytes) {
      throw new Error(
        `Chapter "${chapter.title}" is too large to upload on its own (${chapterBytes} bytes exceeds the ${maxBytes}-byte limit).`,
      )
    }

    if (current.length > 0 && size + chapterBytes > maxBytes) {
      batches.push(current)
      current = []
      size = 0
    }
    current.push(chapter)
    size += chapterBytes
  }

  if (current.length > 0) batches.push(current)
  return batches
}

/** The server refused the file because this exact book is already on the shelf. */
export class DuplicateUploadError extends Error {
  constructor(readonly book: { id: string; title: string }) {
    super('Already on your shelf')
    this.name = 'DuplicateUploadError'
  }
}

/**
 * The server refused because the account's plan has no room: a sixth book on
 * Free. Not a failure to show as a sentence -
 * `reason` is what the limit sheet opens on, with the way forward.
 */
export type UploadLimitReason = 'books'

export class LimitReachedError extends Error {
  constructor(message: string, readonly reason: UploadLimitReason) {
    super(message)
    this.name = 'LimitReachedError'
  }
}

// A deploy swaps the app's containers one at a time, and a request can land
// in the gap: the proxy answers 502/503/504, or Cloudflare answers 52x, or
// the connection drops. None of those says the server refused anything, and
// the calls made here are safe to repeat, so they are tried again after a
// short, jittered wait - about a quarter of a minute in all, which spans a
// swap. Anything else (a 400, a 409, a plan-limit 429) is an answer, not an
// outage, and is returned at once.
const RETRY_DELAYS_MS = [500, 2_000, 8_000]
const TRANSIENT_STATUSES = new Set([502, 503, 504, 520, 521, 522, 523, 524])
const MAX_RETRY_AFTER_MS = 10_000

function retryDelay(attempt: number, response: Response | null): number {
  const asked = Number(response?.headers.get('retry-after'))
  if (Number.isFinite(asked) && asked > 0) return Math.min(asked * 1000, MAX_RETRY_AFTER_MS)
  // Jittered so a crowd of tabs that all failed together does not return together.
  return RETRY_DELAYS_MS[attempt] * (0.5 + Math.random())
}

// Sends a request, tried again on a transient failure (see above). Returns the
// raw response: judging it is the caller's business. `retry: false` for a
// call that is not safe to repeat.
async function fetchWithRetry(url: string, init: RequestInit, retry: boolean): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const retriesLeft = retry && attempt < RETRY_DELAYS_MS.length
    let response: Response | null = null
    try {
      response = await fetch(url, init)
    } catch (err) {
      if (!retriesLeft) throw err
    }
    if (response && !(retriesLeft && TRANSIENT_STATUSES.has(response.status))) return response
    await new Promise((resolve) => setTimeout(resolve, retryDelay(attempt, response)))
  }
}

// Takes the body already serialised: a chapter batch's size is counted on
// the exact string that is sent, so it is stringified once, by the caller.
async function postJson(url: string, body: string, { retry = true }: { retry?: boolean } = {}): Promise<Response> {
  return checked(
    await fetchWithRetry(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body }, retry),
  )
}

async function checked(response: Response): Promise<Response> {
  if (!response.ok) {
    const detail = await response.json().catch(() => ({}))
    // Recognised before the generic failure: a 409 here is the server
    // answering a question, not an error to show as a sentence.
    if (response.status === 409 && detail.error === 'duplicate' && detail.book) {
      throw new DuplicateUploadError(detail.book)
    }
    // Only a 429 that names a plan limit: the rate limiter answers 429 too,
    // with no reason, and that is not something a membership fixes.
    if (response.status === 429 && detail.reason === 'books') {
      throw new LimitReachedError(detail.error ?? 'Plan limit reached', detail.reason)
    }
    throw new Error(detail.error ?? `Request failed (${response.status})`)
  }
  return response
}

/**
 * Sends one picture as raw bytes.
 *
 * Raw rather than base64 in a JSON body: base64 inflates by a third, and a
 * cover is already the largest single thing this upload carries. Still
 * swallows its own failure by design - see the call site - but never
 * silently: a refused image used to leave no trace anywhere, so a book that
 * arrived without its plates looked like a parser bug rather than a rejected
 * request. Both the thrown case and the "fetch succeeded, server said no"
 * case are reported, because a 429 or a 413 is a successful fetch.
 */
export async function putImage(bookId: string, image: ParsedImage, isCover: boolean): Promise<void> {
  try {
    const query = new URLSearchParams({ href: image.href })
    if (isCover) query.set('cover', '1')
    const response = await fetch(`/api/books/${bookId}/images?${query.toString()}`, {
      method: 'POST',
      headers: { 'content-type': image.mediaType },
      body: image.bytes as BodyInit,
    })
    if (!response.ok) {
      // The status alone said a picture was refused and never why: a book
      // lost its equations to an unsupported type and the log could not say.
      const detail = await response.json().catch(() => ({}))
      clientLog({
        level: 'warn',
        event: 'app.upload.image_rejected',
        msg: `Image was not stored (${response.status})`,
        bookId,
        status: response.status,
        isCover,
        mediaType: image.mediaType,
        reason: typeof detail?.error === 'string' ? detail.error.slice(0, 120) : undefined,
      })
    }
  } catch (err) {
    clientLog({
      level: 'warn',
      event: 'app.upload.image_failed',
      msg: 'Image upload request failed',
      bookId,
      isCover,
      err:
        err instanceof Error
          ? { name: err.name, message: err.message, stack: err.stack }
          : { name: 'NonError', message: String(err) },
    })
  }
}

/**
 * The funnel's account of a failed upload: what went wrong, in the error's
 * own words, short. Anything in double quotes is dropped first - the one
 * message that quotes something (a chapter too large to send) quotes the
 * book's own chapter title, and a funnel event keeps no book text.
 */
function failureReason(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err)
  return message.replace(/"[^"]*"/g, '"…"').slice(0, 120)
}

/**
 * The book in the file, through foliate (lib/book/open.ts), which keeps the
 * book's own markup for the reader. An EPUB foliate cannot open is read the
 * way every EPUB was before - text and structure, no markup - because a
 * book that reads from its blocks beats a refused upload.
 */
async function readBook(
  file: File,
  buffer: ArrayBuffer,
  onProgress: (done: number, total: number) => void,
): Promise<ParsedBook> {
  if (bookFormat(file) === 'pdf') return openPdf(file, onProgress)
  try {
    return await openBook(file, onProgress)
  } catch (err) {
    if (!/\.epub$/i.test(file.name)) throw err
    clientLog({
      level: 'warn',
      event: 'app.upload.foliate_failed',
      msg: 'foliate could not open the EPUB; reading it without its markup',
      err: err instanceof Error ? { name: err.name, message: err.message } : { name: 'NonError', message: String(err) },
    })
    return parseEpub(buffer, onProgress)
  }
}

export async function uploadBook(
  file: File,
  onStage: (stage: UploadStage) => void,
  /** The Store's add says which Gutenberg book this is. */
  meta: { gutenbergId?: number } = {},
): Promise<{ id: string; similar: { id: string; title: string } | null }> {
  clientLog(funnel('funnel.upload_started', { bytes: file.size }))
  // Filled in as soon as the server has made the book, so a failure after
  // that can say which one.
  const progress: { bookId?: string } = {}
  try {
    return await performUpload(file, onStage, progress, meta)
  } catch (err) {
    // A duplicate is the server answering a question and has its own event
    // (recorded server-side, where the existing book is known).
    if (!(err instanceof DuplicateUploadError)) {
      clientLog(funnel('funnel.upload_failed', { ...progress, reason: failureReason(err) }))
    }
    throw err
  }
}

async function performUpload(
  file: File,
  onStage: (stage: UploadStage) => void,
  progress: { bookId?: string },
  meta: { gutenbergId?: number },
): Promise<{ id: string; similar: { id: string; title: string } | null }> {
  // Before the file is read at all: arrayBuffer() is the first copy.
  const tooLarge = bookSizeProblem(file)
  if (tooLarge) throw new Error(tooLarge)
  onStage({ phase: 'reading', fraction: 0 })
  const buffer = await file.arrayBuffer()
  const contentHash = await sha256Hex(buffer)

  const onProgress = (done: number, total: number) =>
    onStage({ phase: 'chapters', fraction: total > 0 ? Math.min(1, done / total) : 0 })
  const book: ParsedBook & { notice?: string | null } = await readBook(file, buffer, onProgress)
  const format = bookFormat(file)

  const created = await postJson(
    '/api/books',
    JSON.stringify({
      title: book.title,
      author: book.author,
      sourceFilename: file.name,
      ...(book.css ? { css: book.css } : {}),
      ...(format ? { format } : {}),
      ...(book.notice ? { notice: book.notice } : {}),
      // Omitted when the browser cannot hash: no hash, no duplicate check.
      ...(contentHash ? { contentHash } : {}),
      ...(meta.gutenbergId ? { gutenbergId: meta.gutenbergId } : {}),
    }),
    // Repeated only with a hash: if the first attempt did create the book and
    // the answer was lost, the hash makes the repeat find it and carry on. With
    // none, a repeat would make a second book.
    { retry: Boolean(contentHash) },
  )
  const { id, similar, have } = (await created.json()) as {
    id: string
    similar?: { id: string; title: string } | null
    /** Chapter indexes already stored, when this continues an unfinished upload. */
    have?: number[]
  }
  progress.bookId = id
  const stored = new Set(have ?? [])

  try {
    // Everything that will go up is known once the parse is done, so the
    // ring can be real bytes: each batch's body as it will be sent, plus the
    // pictures. It advances when a request completes, not mid-request -
    // batches are at most 1 MB, and XHR upload events would change the error
    // paths the duplicate and limit handling depend on.
    // A chapter too big for a request becomes several, so the stored
    // indexes above and the count below are of these, not of the parse.
    const chapters = splitOversizedChapters(book.chapters, MAX_BATCH_BYTES)
    const bodies = batchChapters(chapters.filter((chapter) => !stored.has(chapter.index))).map((batch) =>
      JSON.stringify({ chapters: batch }),
    )
    const pictures = book.cover ? [book.cover, ...book.images] : book.images
    const total =
      bodies.reduce((sum, body) => sum + byteLength(body), 0) +
      pictures.reduce((sum, image) => sum + image.bytes.byteLength, 0)
    let sent = 0
    const report = (phase: UploadPhase) =>
      onStage({ phase, fraction: total > 0 ? Math.min(1, sent / total) : 1 })

    if (bodies.length > 0) report('text')
    for (const body of bodies) {
      await postJson(`/api/books/${id}/chapters`, body)
      sent += byteLength(body)
      report('text')
    }

    // After the text, and never allowed to fail the upload. A book with no
    // cover is a complete book; refusing the whole import over a picture
    // would trade the thing the reader wanted for the thing they did not.
    // A few at a time rather than all at once: a book of plates is hundreds
    // of requests, and one after another each waits out a full round trip
    // (about a third of a second from a laptop through the proxy, against
    // ~50 ms on the server), which made 400 pictures take two and a half
    // minutes. Firing every one at once is how an upload becomes a denial
    // of service against a Raspberry Pi, so the pool is small. A refused
    // picture still counts as sent, or the ring would stop short of full.
    if (pictures.length > 0) report('images')
    let nextPicture = 0
    const sendPictures = async () => {
      while (nextPicture < pictures.length) {
        const i = nextPicture++
        await putImage(id, pictures[i], i === 0 && book.cover !== null)
        sent += pictures[i].bytes.byteLength
        report('images')
      }
    }
    await Promise.all(Array.from({ length: Math.min(IMAGE_CONCURRENCY, pictures.length) }, sendPictures))

    await postJson(`/api/books/${id}/finalize`, JSON.stringify({ chapters: chapters.length }))
    onStage({ phase: 'ready', fraction: 1 })
    return { id, similar: similar ?? null }
  } catch (err) {
    // Retried like the upload itself: the upload usually failed because the
    // server was unreachable, and a single delete into the same outage left
    // the half-built book on the shelf. (If this fails too, adding the same
    // file again continues that book.) It costs the failure message up to
    // ~15 s, only when the server is down.
    try {
      await fetchWithRetry(`/api/books/${id}`, { method: 'DELETE' }, true)
    } catch {
      // Best-effort cleanup only — never let a failed cleanup mask the
      // original error that caused the upload to fail.
    }
    throw err
  }
}
