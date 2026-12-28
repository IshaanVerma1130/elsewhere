import { createHash } from 'node:crypto'
import { and, eq, asc, desc, inArray, ne, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import {
  audioRenditions,
  bookImages,
  books,
  chapters,
  chunks,
  type Book,
  type BookStatus,
  type ChapterBlock,
  type ChapterMatter,
  type Chapter,
  type Chunk,
  type NewChunk,
  wantToRead,
} from '@/lib/db/schema'
import { prepareChapter } from '@/lib/text/prepare'
import { chunkText } from '@/lib/text/chunk'
import { getLogger } from '@/lib/log'
import { getAdapters, getFileStorage, selectTtsKind } from '@/lib/adapters'
import { NEW_BOOK_PIPER_VOICE } from '@/lib/adapters/tts/piper-voices'
import { defaultVoiceFor } from '@/lib/player/default-voice'
import { ValidationError } from '@/lib/api/validation'
import { assertCanCreateBook } from '@/lib/limits'
// lockUserStorage lives in its own module (lib/storage/lock.ts), not
// lib/storage/quota.ts - quota.ts imports NotFoundError from this file, so
// importing the lock from quota.ts here would make the two import each
// other (fix round 1).
import { lockUserStorage } from '@/lib/storage/lock'
import { clothFromImage } from '@/lib/cloth/from-image'

const IMAGE_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
  'image/avif': 'avif',
}

/**
 * One file per (book, href), so a retried upload overwrites rather than
 * piling up copies. Hashed because an href is an arbitrary path from inside
 * the EPUB, and assertSafeKey accepts no dots but the extension's.
 */
export function imageKey(bookId: string, href: string, mediaType: string): string {
  const hash = createHash('sha256').update(href).digest('hex').slice(0, 16)
  return `images/${bookId}/${hash}.${IMAGE_EXT[mediaType] ?? 'bin'}`
}

export type ChapterInput = {
  index: number
  title: string
  text: string
  /** Nesting level from the book's contents list. Absent on older clients. */
  depth?: number
  /** Where this sits relative to the book. Absent on older clients. */
  matter?: ChapterMatter
  /**
   * The chapter's structure, as ranges over its text. Absent on older
   * clients. Typed loosely because it arrives across the wire: the route's
   * validator has already checked every kind against the allowed set, and
   * repeating that here as a type assertion would only hide it.
   */
  blocks?: { kind: string; start: number; end: number; marks: { start: number; end: number; kind: string }[]; ordered?: boolean; href?: string }[]
  /** The chapter's own cleaned markup, when the browser opened it through foliate. */
  html?: string | null
}

export class NotFoundError extends Error {
  constructor(message = 'Book not found') {
    super(message)
    this.name = 'NotFoundError'
  }
}

async function ownedBook(userId: string, bookId: string): Promise<Book> {
  const [book] = await db
    .select()
    .from(books)
    .where(and(eq(books.id, bookId), eq(books.userId, userId)))
    .limit(1)
  if (!book) throw new NotFoundError()
  return book
}

/** The reader already has this exact file on their shelf. */
export class DuplicateBookError extends Error {
  constructor(readonly book: { id: string; title: string }) {
    super('Already on your shelf')
    this.name = 'DuplicateBookError'
  }
}

const CONTENT_HASH_INDEX = 'books_user_content_hash_uq'

function isContentHashViolation(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false
  const e = err as { code?: unknown; constraint_name?: unknown }
  return e.code === '23505' && e.constraint_name === CONTENT_HASH_INDEX
}

async function bookWithHash(
  userId: string,
  contentHash: string,
): Promise<{ id: string; title: string; status: BookStatus } | undefined> {
  const [row] = await db
    .select({ id: books.id, title: books.title, status: books.status })
    .from(books)
    .where(and(eq(books.userId, userId), eq(books.contentHash, contentHash)))
    .limit(1)
  return row
}

/**
 * Not ready, and not something the reader has narrated: an upload that
 * began and never finished, because a request failed or the tab closed.
 * 'parsing' is only ever set by addChapters, so these two states are
 * exactly "still being uploaded".
 */
function isUnfinishedUpload(status: BookStatus): boolean {
  return status === 'uploaded' || status === 'parsing'
}

async function storedChapterIndexes(bookId: string): Promise<number[]> {
  const rows = await db.select({ index: chapters.index }).from(chapters).where(eq(chapters.bookId, bookId))
  return rows.map((r) => r.index).sort((a, b) => a - b)
}

/** The book's chapters are not all there, so it must not be marked ready. */
export class IncompleteUploadError extends Error {
  constructor(readonly have: number) {
    super('Upload is incomplete')
    this.name = 'IncompleteUploadError'
  }
}

export async function createBook(
  userId: string,
  input: {
    title: string
    author: string | null
    sourceFilename: string
    /**
     * Optional so callers with no file to hash (and the many tests that
     * build a book directly) need not pass one; absent skips the duplicate
     * check. The route always passes it, null when the browser sent none.
     */
    contentHash?: string | null
    /** Project Gutenberg's number, when the Store added it. */
    gutenbergId?: number | null
    /** The book's own stylesheet, cleaned and scoped (lib/book/css-clean.ts). */
    css?: string | null
    /** 'pdf' or 'cbz' for those; null for an ordinary ebook. */
    format?: 'pdf' | 'cbz' | null
    /** A PDF's scanned pages that were left out, in a sentence. */
    notice?: string | null
  },
): Promise<{
  id: string
  similar: { id: string; title: string } | null
  /**
   * Set when this file's upload was left unfinished and is being continued:
   * `id` is that book, and `have` lists the chapter indexes already stored,
   * so the browser sends only the rest. A deploy swaps the container
   * mid-upload often enough that "start again" is not an acceptable answer.
   */
  resumed?: true
  have?: number[]
}> {
  // Before the book cap: a re-upload of a book already on the shelf would
  // not add one, so a full shelf must still answer "already on your shelf".
  const contentHash = input.contentHash ?? null
  if (contentHash) {
    const existing = await bookWithHash(userId, contentHash)
    if (existing) {
      if (isUnfinishedUpload(existing.status)) {
        return { id: existing.id, similar: null, resumed: true, have: await storedChapterIndexes(existing.id) }
      }
      if (input.gutenbergId) await claimGutenbergId(userId, existing.id, input.gutenbergId)
      throw new DuplicateBookError(existing)
    }
  }

  await assertCanCreateBook(userId)

  // A different file with the same title and author: allowed, but worth a
  // word to the reader (a second edition, or a re-export). Null authors
  // match each other.
  const [similar] = await db
    .select({ id: books.id, title: books.title })
    .from(books)
    .where(
      and(
        eq(books.userId, userId),
        sql`lower(trim(${books.title})) = lower(trim(${input.title}))`,
        sql`lower(trim(coalesce(${books.author}, ''))) = lower(trim(coalesce(${input.author}::text, '')))`,
      ),
    )
    // Newest first, so the warning names the most recent look-alike.
    .orderBy(desc(books.createdAt))
    .limit(1)

  try {
    const [row] = await db
      .insert(books)
      .values({
        userId,
        title: input.title,
        author: input.author,
        sourceFilename: input.sourceFilename,
        status: 'uploaded',
        contentHash,
        gutenbergId: input.gutenbergId ?? null,
        css: input.css ?? null,
        format: input.format ?? null,
        notice: input.notice ?? null,
        // Saved with the book rather than left to the provider's fallback,
        // which has to stay where it was for books already narrated in it.
        // The reader's own default (Settings) when they have chosen one.
        voiceId: selectTtsKind(process.env) === 'kokoro' ? ((await defaultVoiceFor(userId)) ?? NEW_BOOK_PIPER_VOICE) : null,
      })
      .returning({ id: books.id })
    if (input.gutenbergId) await leaveWantToRead(userId, input.gutenbergId)
    return { id: row.id, similar: similar ?? null }
  } catch (err) {
    // Two uploads of one file racing past the lookup above: the index
    // refuses the second, and it gets the same answer as the fast path.
    if (contentHash && isContentHashViolation(err)) {
      const existing = await bookWithHash(userId, contentHash)
      if (existing) {
        if (isUnfinishedUpload(existing.status)) {
          return { id: existing.id, similar: null, resumed: true, have: await storedChapterIndexes(existing.id) }
        }
        if (input.gutenbergId) await claimGutenbergId(userId, existing.id, input.gutenbergId)
        throw new DuplicateBookError(existing)
      }
    }
    throw err
  }
}

/** In the Library now, so no longer something to read later. */
async function leaveWantToRead(userId: string, gutenbergId: number): Promise<void> {
  await db.delete(wantToRead).where(and(eq(wantToRead.userId, userId), eq(wantToRead.gutenbergId, gutenbergId)))
}

/**
 * A Store add of a file already on the shelf: the shelf's copy is that
 * Gutenberg book, so label it (when unlabelled) and let the Store show it
 * as "In your Library", rather than leave it saved to read later.
 */
async function claimGutenbergId(userId: string, bookId: string, gutenbergId: number): Promise<void> {
  await db
    .update(books)
    .set({ gutenbergId })
    .where(and(eq(books.id, bookId), eq(books.userId, userId), sql`${books.gutenbergId} is null`))
  await leaveWantToRead(userId, gutenbergId)
}

export async function addChapters(
  userId: string,
  bookId: string,
  input: ChapterInput[],
): Promise<{ chapters: number; chunks: number }> {
  await ownedBook(userId, bookId)

  // A batch whose first attempt committed but whose answer never arrived
  // (the container answering it was swapped out) is sent again. Chapters
  // already stored are skipped, so the resend is a no-op rather than a
  // unique-index failure, and does not count against the character cap twice.
  // A repeated index inside ONE batch is still a malformed batch and still
  // fails in the insert below.
  const stored = new Set(await storedChapterIndexes(bookId))
  const fresh = input.filter((c) => !stored.has(c.index))
  if (fresh.length === 0) return { chapters: 0, chunks: 0 }
  input = fresh

  try {
    const result = await db.transaction(async (tx) => {
      const [{ next }] = await tx
        .select({ next: sql<number>`coalesce(max(${chunks.index}) + 1, 0)` })
        .from(chunks)
        .where(eq(chunks.bookId, bookId))

      let chunkIndex = Number(next)
      let written = 0
      let chars = 0

      for (const chapter of input) {
        // Shared with the /try sample builder, which must reach exactly
        // these chunk boundaries or its highlight drifts against audio
        // this pipeline generated. See lib/text/prepare.ts.
        const {
          text,
          blocks: stored,
          hardBreaks,
          unspoken,
        } = prepareChapter(chapter.text, chapter.blocks as ChapterBlock[] | undefined)
        chars += text.length

        const [row] = await tx
          .insert(chapters)
          .values({
            bookId,
            index: chapter.index,
            title: chapter.title,
            charStart: 0,
            charEnd: text.length,
            depth: chapter.depth ?? 0,
            matter: chapter.matter ?? 'body',
            // Clamped to the CLEANED text: cleanupText can shorten what the
            // browser measured offsets against, and a range past the end
            // would style characters that do not exist.
            blocks: stored,
            html: chapter.html ?? null,
          })
          .returning({ id: chapters.id })

        const pieces = chunkText(text, { hardBreaks })
        if (pieces.length === 0) continue

        const values: NewChunk[] = pieces.map((piece) => ({
          bookId,
          chapterId: row.id,
          index: chunkIndex++,
          rawText: piece.text,
          wordCount: piece.wordCount,
          charStart: piece.charStart,
          charEnd: piece.charEnd,
          sentenceOffsets: piece.sentenceOffsets,
          status: 'pending' as const,
          narrated: !unspoken.some((r) => piece.charStart >= r.start && piece.charEnd <= r.end),
        }))

        await tx.insert(chunks).values(values)
        written += values.length
      }

      await tx
        .update(books)
        .set({ status: 'parsing', updatedAt: new Date() })
        .where(eq(books.id, bookId))

      return { chapters: input.length, chunks: written, chars }
    })

    getLogger().log({
      level: 'info',
      event: 'ingest.epub.parsed',
      bookId,
      chapters: result.chapters,
      chars: result.chars,
    })
    getLogger().log({
      level: 'info',
      event: 'ingest.chunks.created',
      bookId,
      chunks: result.chunks,
    })

    return { chapters: result.chapters, chunks: result.chunks }
  } catch (err) {
    getLogger().log({
      level: 'error',
      event: 'ingest.failed',
      bookId,
      err: err instanceof Error ? { name: err.name, message: err.message, stack: err.stack } : undefined,
    })
    throw err
  }
}

/**
 * Stores a picture that came out of the EPUB.
 *
 * Idempotent on (bookId, href): an EPUB can reference one file from a dozen
 * chapters, and a retried upload must not store it a dozen times. The href is
 * the manifest path, because that is the string chapter markup uses to point
 * at it.
 */
export async function addBookImage(
  userId: string,
  bookId: string,
  image: { href: string; mediaType: string; bytes: Uint8Array; isCover?: boolean },
): Promise<{ id: string }> {
  await ownedBook(userId, bookId)

  if (!image.mediaType.startsWith('image/')) {
    throw new ValidationError(`Not an image media type: ${image.mediaType}`)
  }
  if (image.bytes.byteLength === 0) {
    throw new ValidationError('Image is empty')
  }

  const storageKey = imageKey(bookId, image.href, image.mediaType)
  await getFileStorage().put(storageKey, image.bytes, image.mediaType)

  const [row] = await db
    .insert(bookImages)
    .values({
      bookId,
      href: image.href,
      mediaType: image.mediaType,
      storageKey,
      byteLength: image.bytes.byteLength,
      isCover: image.isCover ?? false,
    })
    .onConflictDoUpdate({
      target: [bookImages.bookId, bookImages.href],
      set: {
        storageKey,
        byteLength: image.bytes.byteLength,
        mediaType: image.mediaType,
        isCover: image.isCover ?? false,
      },
    })
    .returning({ id: bookImages.id })

  if (image.isCover) {
    // The book is bound in its cover's colour. An unreadable cover leaves
    // the column alone and the book keeps its title's cloth.
    const cloth = await clothFromImage(image.bytes)
    if (cloth) await db.update(books).set({ cloth }).where(eq(books.id, bookId))
  }

  return row
}

/**
 * The cover for each of the given books, as an image id.
 *
 * Returned as ids rather than bytes: the shelf renders a grid of these, and
 * loading every cover into the page would turn a list query into megabytes of
 * response. The bytes come back one request at a time, cached.
 */
export async function coverIdsForBooks(
  userId: string,
  bookIds: string[],
): Promise<Map<string, string>> {
  if (bookIds.length === 0) return new Map()
  const rows = await db
    .select({ id: bookImages.id, bookId: bookImages.bookId })
    .from(bookImages)
    .innerJoin(books, eq(books.id, bookImages.bookId))
    .where(
      and(
        eq(books.userId, userId),
        eq(bookImages.isCover, true),
        inArray(bookImages.bookId, bookIds),
      ),
    )
  return new Map(rows.map((r) => [r.bookId, r.id]))
}

/**
 * Binds books whose cover was stored before cloth existed.
 *
 * Called by the shelf with the books it found unbound, and not awaited: the
 * shelf renders them in their title's cloth this once and in their cover's
 * from the next visit. That makes the backfill a property of the app rather
 * than a script someone has to remember to run on each deployment. Capped
 * per call so a large shelf binds over a few visits, not in one slow one.
 */
export async function bindUnboundCovers(userId: string, bookIds: string[]): Promise<void> {
  if (bookIds.length === 0) return
  const rows = await db
    .select({ bookId: bookImages.bookId, storageKey: bookImages.storageKey })
    .from(bookImages)
    .innerJoin(books, eq(books.id, bookImages.bookId))
    .where(
      and(
        eq(books.userId, userId),
        sql`${books.cloth} is null`,
        eq(bookImages.isCover, true),
        inArray(bookImages.bookId, bookIds.slice(0, 12)),
      ),
    )
  for (const { bookId, storageKey } of rows) {
    if (!storageKey) continue
    const bytes = await getFileStorage().get(storageKey).catch(() => null)
    const cloth = bytes && (await clothFromImage(bytes))
    if (cloth) await db.update(books).set({ cloth }).where(eq(books.id, bookId))
  }
}

/**
 * An image's storage key, scoped by owner.
 *
 * Another user's image is indistinguishable from one that does not exist,
 * the same rule every other read in this pipeline follows.
 */
export async function getBookImage(
  userId: string,
  imageId: string,
): Promise<{ storageKey: string | null; mediaType: string } | null> {
  const [row] = await db
    .select({
      storageKey: bookImages.storageKey,
      mediaType: bookImages.mediaType,
    })
    .from(bookImages)
    .innerJoin(books, eq(books.id, bookImages.bookId))
    .where(and(eq(bookImages.id, imageId), eq(books.userId, userId)))
    .limit(1)
  return row ?? null
}

/**
 * Every picture in a book, as href to image id.
 *
 * The href is what chapter.imageRefs holds, because that is the name the book
 * itself uses; the id is what the serving route addresses. Ids only - the
 * bytes come back one request at a time, cached for a year.
 */
export async function imageIdsForBook(
  userId: string,
  bookId: string,
): Promise<Map<string, string>> {
  const rows = await db
    .select({ id: bookImages.id, href: bookImages.href })
    .from(bookImages)
    .innerJoin(books, eq(books.id, bookImages.bookId))
    .where(and(eq(bookImages.bookId, bookId), eq(books.userId, userId)))
  return new Map(rows.map((r) => [r.href, r.id]))
}

export async function finalizeBook(userId: string, bookId: string, expectedChapters?: number): Promise<void> {
  await ownedBook(userId, bookId)
  // The browser knows how many chapters it parsed; the server only knows how
  // many arrived. Absent from older clients, which keep the old behaviour.
  if (expectedChapters !== undefined) {
    const have = (await storedChapterIndexes(bookId)).length
    if (have !== expectedChapters) throw new IncompleteUploadError(have)
  }
  await db
    .update(books)
    .set({ status: 'ready', updatedAt: new Date() })
    .where(eq(books.id, bookId))
}

/** How many of this reader's books are ready, for the funnel's second-book step. */
export async function countReadyBooks(userId: string): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(books)
    .where(and(eq(books.userId, userId), eq(books.status, 'ready')))
  return row?.n ?? 0
}

export async function deleteBook(userId: string, bookId: string): Promise<void> {
  // Part 4 R11d (controller ruling, deferred from Part 3 M10): locked before
  // anything else, in the transaction below - a delete that raced a reserve,
  // a settle, or a move-to-device could read this user's stored/reserved
  // bytes, or this book's rendition rows, mid-change. lockUserStorage
  // serialises this against every other writer of the user's storage state
  // the same way it already does for reserve, settle, cancel and the move
  // flip.
  const { stored, images } = await db.transaction(async (tx) => {
    await lockUserStorage(tx, userId)
    const [book] = await tx.select().from(books)
      .where(and(eq(books.id, bookId), eq(books.userId, userId))).limit(1)
    if (!book) throw new NotFoundError()

    // Collected BEFORE the cascade, because after it there is no row left
    // that names these files. Deleting a book used to free zero bytes: the
    // rows went and the audio stayed, roughly 80MB a book at 64kbps for 448
    // chunks - and permanently unreachable too, since canUserAccessKey
    // answers from the rows that no longer exist. Nothing bounded this
    // across re-uploads, which on a Raspberry Pi is a disk that fills up for
    // no visible reason.
    const stored = await tx
      .select({ storageKey: audioRenditions.storageKey })
      .from(audioRenditions)
      .innerJoin(chunks, eq(chunks.id, audioRenditions.chunkId))
      .where(eq(chunks.bookId, bookId))

    // Collected the same way, and for the same reason: once the cascade
    // below runs there is no row left naming which files on disk were this
    // book's.
    const images = await tx
      .select({ storageKey: bookImages.storageKey })
      .from(bookImages)
      .where(eq(bookImages.bookId, bookId))

    // Rows first, then files. The other order risks the opposite failure:
    // files gone while the DB delete fails, leaving a book that still
    // appears in the library and 404s on every chunk. This way a failure
    // mid-unlink leaves orphans - exactly today's behaviour - while the
    // delete the user asked for has definitely happened, and it happens
    // inside the same locked transaction as the reads above it.
    await tx.delete(books).where(eq(books.id, bookId))
    return { stored, images }
  })

  // getAdapters() (and getFileStorage() underneath it) throws when
  // LOCAL_STORAGE_DIR is unset (I3, final review) - fine for a deployment
  // that stores files, not fine for deleting a device-only book, which has
  // no file on this server to unlink at all. Resolved lazily, and only when
  // there is at least one key to delete, so that case needs no storage
  // backend configured.
  const hasStorageKey =
    stored.some((s) => s.storageKey !== null) || images.some((i) => i.storageKey !== null)
  const storage = hasStorageKey ? getAdapters().storage : null

  for (const { storageKey } of stored) {
    // Nothing to unlink for a device-home rendition: its bytes live in the
    // listener's own IndexedDB, and the client clears them when the delete
    // succeeds. A null key says exactly that, per row.
    if (storageKey === null) continue
    try {
      await storage!.delete(storageKey)
    } catch (err) {
      // Best-effort on purpose: one unlink failing must not leave the user
      // unable to remove a book. Logged at `warn` rather than swallowed, so
      // a disk quietly refusing writes is findable instead of showing up
      // months later as missing space.
      getLogger().log({
        level: 'warn',
        event: 'book.audio.delete.failed',
        bookId,
        userId,
        storageKey,
        err:
          err instanceof Error
            ? { name: err.name, message: err.message }
            : { name: 'Error', message: String(err) },
      })
    }
  }

  for (const { storageKey } of images) {
    // Null for a row written before images moved to disk, or before this
    // upload's put() ran - nothing on disk to unlink for either.
    if (storageKey === null) continue
    try {
      await storage!.delete(storageKey)
    } catch (err) {
      // Same best-effort reasoning as the audio loop above: one stuck file
      // must not block the book from being removed.
      getLogger().log({
        level: 'warn',
        event: 'book.image.delete.failed',
        bookId,
        userId,
        storageKey,
        err:
          err instanceof Error
            ? { name: err.name, message: err.message }
            : { name: 'Error', message: String(err) },
      })
    }
  }
}

export async function listBooks(
  userId: string,
): Promise<(Book & { chunkCount: number; chapterCount: number })[]> {
  const rows = await db
    .select({
      book: books,
      // Two scalar subqueries, not a join of chunks and chapters onto books.
      // That join produced chunks x chapters rows per book (a 1341-chunk,
      // 87-chapter book: 115,326 rows, sorted on disk for count(distinct),
      // 667 ms on the production VPS) to arrive at two small numbers.
      chunkCount: sql<number>`(select count(*)::int from chunks where chunks.book_id = books.id)`,
      // Written out, not interpolated: in a one-table select drizzle drops
      // the table prefix from a column, so ${books.id} would render as a bare
      // "id" and bind to the subquery's own table, counting nothing.
      // Front matter is excluded: it is not part of the contents list.
      // Back matter stays counted - it is readable there, just never
      // narrated. Matches the filter getBookWithContent applies.
      chapterCount: sql<number>`(select count(*)::int from chapters where chapters.book_id = books.id and chapters.matter <> 'front')`,
    })
    .from(books)
    .where(eq(books.userId, userId))
    .orderBy(asc(books.createdAt))

  return rows.map((r) => ({ ...r.book, chunkCount: r.chunkCount, chapterCount: r.chapterCount }))
}

export async function getBookWithContent(
  userId: string,
  bookId: string,
): Promise<{
  book: Book
  chapters: Chapter[]
  chunks: Chunk[]
  /** Cover, title page, copyright, contents: readable on request, never narrated. */
  frontMatter: { chapters: Chapter[]; chunks: Chunk[] }
  /** The chunks generation may spend on: the book itself, and nothing else. */
  narratedChunkIds: string[]
} | null> {
  const [book] = await db
    .select()
    .from(books)
    .where(and(eq(books.id, bookId), eq(books.userId, userId)))
    .limit(1)
  if (!book) return null

  const [bookChapters, bookChunks] = await Promise.all([
    db.select().from(chapters).where(eq(chapters.bookId, bookId)).orderBy(asc(chapters.index)),
    db.select().from(chunks).where(eq(chunks.bookId, bookId)).orderBy(asc(chunks.index)),
  ])

  /**
   * Split, rather than filtered away.
   *
   * `chapters` and `chunks` are the READING surface: the book and the
   * apparatus that closes it. `narratedChunkIds` is what may be spoken.
   * Those are different questions, and conflating them is what put the
   * publisher's boilerplate through the TTS in the first place.
   *
   * Separated HERE rather than at each caller because every one of those
   * surfaces comes from this one call, and four independent filters would
   * eventually disagree - the one that forgot would put the publisher's
   * boilerplate through the TTS.
   *
   * Chunk indices are therefore no longer contiguous from zero within
   * `chunks`, which the timeline already handles: every lookup is by
   * chunkIndex value, never by array position.
   */
  const front = new Set(bookChapters.filter((c) => c.matter === 'front').map((c) => c.id))
  const narrated = new Set(bookChapters.filter((c) => c.matter === 'body').map((c) => c.id))

  return {
    book,
    // Back matter belongs here. An index or an acknowledgments page is a
    // real page of the book to read, and only unreadable ALOUD - so it
    // stays in the contents list and in the running text, and is kept out
    // of narratedChunkIds instead.
    chapters: bookChapters.filter((c) => c.matter !== 'front'),
    chunks: bookChunks.filter((c) => !front.has(c.chapterId)),
    frontMatter: {
      chapters: bookChapters.filter((c) => c.matter === 'front'),
      chunks: bookChunks.filter((c) => front.has(c.chapterId)),
    },
    narratedChunkIds: bookChunks
      .filter((c) => c.narrated && narrated.has(c.chapterId))
      .map((c) => c.id),
  }
}
