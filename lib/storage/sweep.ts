import { and, eq, isNotNull, lt, sql } from 'drizzle-orm'
import { readdir, rmdir } from 'node:fs/promises'
import path from 'node:path'
import { db } from '@/lib/db'
import { audioRenditions, bookImages, storageReservations } from '@/lib/db/schema'
import { getFileStorage } from '@/lib/adapters'
import { LocalAudioStorage } from '@/lib/adapters/storage/local'
import { cancelReservation } from './quota'
import { deleteUnreferenced } from './home'
import { getLogger } from '@/lib/log'

/** `.incoming/` files older than this are a crash or a cut upload, not one still in flight. */
const INCOMING_MAX_AGE_MS = 24 * 60 * 60 * 1000
/**
 * Part 4 R13b: storeRendition writes the file, then the row, inside one
 * locked transaction - but the write and the commit are still two
 * different moments, and a file can sit on disk for a few milliseconds (a
 * slow disk, a paused event loop) with no row naming it yet. Anything
 * younger than this survives on the chance it is mid-write, not orphaned.
 */
const ORPHAN_MIN_AGE_MS = 10 * 60 * 1000

/**
 * Part 4 R13b: "remove empty directories under images/<bookId>/ afterwards".
 * Image keys are exactly two segments deep (`images/<bookId>/<hash>.<ext>`,
 * lib/pipeline/ingest.ts's imageKey), so only the immediate children of
 * `images/` can ever be left empty by the orphan pass above - nothing
 * recursive is needed.
 */
async function removeEmptyImageDirs(imagesRoot: string): Promise<void> {
  for (const entry of await readdir(imagesRoot, { withFileTypes: true }).catch(() => [])) {
    if (!entry.isDirectory()) continue
    const dir = path.join(imagesRoot, entry.name)
    const inner = await readdir(dir).catch(() => null)
    if (inner !== null && inner.length === 0) await rmdir(dir).catch(() => {})
  }
}

/**
 * The daily sweep. Everything here is best-effort
 * cleanup of state the rest of the system already treats as authoritative -
 * a row is the truth, a file or a reservation that has drifted from what
 * its row says is the thing being corrected - so nothing in here ever
 * deletes a row a rendition depends on, only keys, files and reservations
 * nothing references any more.
 *
 * `now` is a parameter, not `Date.now()` read inline, so a test can move
 * time forward without waiting on a real clock or writing files with
 * backdated mtimes for the reservation-expiry pass.
 */
export async function sweep(now = new Date()): Promise<{
  expired: number
  strays: number
  orphans: number
  missing: number
}> {
  const storage = getFileStorage()
  let expired = 0
  let strays = 0
  let orphans = 0
  let missing = 0

  // 1. Reservations nobody finished: a move is undone, a run is settled.
  // This SELECT runs with no lock held, so it is only ever a starting
  // point - cancelReservation re-checks each row's expiry live, under
  // lockUserStorage, and returns null (R13a) rather than touch anything
  // when an upload has since extended it.
  const stale = await db
    .select({ bookId: storageReservations.bookId, userId: storageReservations.userId })
    .from(storageReservations)
    .where(lt(storageReservations.expiresAt, now))
  for (const r of stale) {
    // Part 4 M1: each cancel in its own try/catch - a book deleted between
    // the SELECT above and this call (cascading its reservation away with
    // it) throws NotFoundError, and one book that already cleaned up on its
    // own must not stop the sweep from reaching every other stale
    // reservation behind it.
    try {
      const keys = await cancelReservation(r.userId, r.bookId, { expiredBefore: now })
      if (keys === null) continue
      // R11b: deleteUnreferenced re-checks under its own lock before it
      // unlinks anything - the same call the move-to-device and cancel
      // routes use, so the sweep never deletes a key some other row picked
      // up in the meantime.
      if (keys.length > 0) await deleteUnreferenced(r.userId, keys)
      expired++
    } catch (err) {
      getLogger().log({
        level: 'error',
        event: 'storage.sweep.reservation_cancel_failed',
        bookId: r.bookId,
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }

  // 2. Temporary files from interrupted writes (LocalAudioStorage.put
  // writes here first, then renames into place). A bucket has no staging
  // area, so this pass only exists on local disk.
  if (storage instanceof LocalAudioStorage) {
    strays = await storage.sweepIncoming(INCOMING_MAX_AGE_MS, now)
  }

  // 3. Files no row points at, and rows pointing at a file that is gone or
  // the wrong size. The referenced-key set is read once, up front, before
  // any row below is corrected - a rendition this pass is about to clear
  // still names its (stale) key at this point, which is exactly what keeps
  // the orphan pass from deleting that file out from under it; it becomes
  // a real orphan, aged out on a later run, only once the row no longer
  // names it.
  const audioRows = await db
    .select({ key: audioRenditions.storageKey, sizeBytes: audioRenditions.sizeBytes })
    .from(audioRenditions)
    .where(isNotNull(audioRenditions.storageKey))
  const imageRows = await db
    .select({ key: bookImages.storageKey })
    .from(bookImages)
    .where(isNotNull(bookImages.storageKey))
  const referenced = new Set<string>([
    ...audioRows.map((r) => r.key!),
    ...imageRows.map((r) => r.key!),
  ])

  for (const prefix of ['renditions/', 'images/'] as const) {
    for (const { key, modifiedMs } of await storage.list(prefix)) {
      if (referenced.has(key)) continue
      if (now.getTime() - modifiedMs <= ORPHAN_MIN_AGE_MS) continue
      // M1: delete tolerates the object already being gone - another
      // pass, sweep run or deleteUnreferenced may have removed it between
      // the listing above and this call.
      await storage.delete(key)
      orphans++
    }
  }
  if (storage instanceof LocalAudioStorage) {
    await removeEmptyImageDirs(path.join(path.resolve(storage.root), 'images'))
  }

  // Renditions: a missing or wrong-size file can never be trusted for
  // playback, so the row is corrected back to "not on the server" - the
  // upload queue (or a future move) is what re-populates it. Images have
  // no such path (R13c: "images can't be regenerated"), so a missing image
  // file is only ever logged, never cleared off its row.
  for (const row of audioRows) {
    const key = row.key!
    // Part 4 M3: a keyed row with no recorded size cannot be size-checked
    // at all - clearing it here would be a guess (missing vs. mismatched),
    // and leaving the row untouched risks nothing this pass can fix
    // either way. Logged so it stays visible, never cleared.
    if (row.sizeBytes === null) {
      getLogger().log({ level: 'error', event: 'storage.file.unsized', storageKey: key })
      continue
    }
    const size = await storage.size(key)
    // Part 4 M2: the UPDATE is conditioned on size_bytes still matching the
    // snapshot this pass read it as (`IS NOT DISTINCT FROM`, since a
    // legitimately re-cleared row has size_bytes NULL) - a concurrent
    // storeRendition() re-upload of this exact passage (renditionKey() is
    // deterministic, so it reuses this same key) can write a NEW row
    // between this read and the UPDATE below; without the guard this
    // clears that fresh upload's size right back out from under it.
    if (size === null) {
      await db
        .update(audioRenditions)
        .set({ storageKey: null, sizeBytes: null })
        .where(and(eq(audioRenditions.storageKey, key), sql`${audioRenditions.sizeBytes} is not distinct from ${row.sizeBytes}`))
      getLogger().log({ level: 'error', event: 'storage.file.missing', storageKey: key })
      missing++
    } else if (size !== row.sizeBytes) {
      await db
        .update(audioRenditions)
        .set({ storageKey: null, sizeBytes: null })
        .where(and(eq(audioRenditions.storageKey, key), sql`${audioRenditions.sizeBytes} is not distinct from ${row.sizeBytes}`))
      getLogger().log({
        level: 'error',
        event: 'storage.file.size_mismatch',
        storageKey: key,
        expected: row.sizeBytes,
        actual: size,
      })
      missing++
    }
  }
  for (const row of imageRows) {
    const key = row.key!
    if ((await storage.size(key)) === null) {
      getLogger().log({ level: 'error', event: 'storage.file.missing', storageKey: key })
    }
  }

  return { expired, strays, orphans, missing }
}

const HOUR_MS = 60 * 60 * 1000

/** Runs the sweep once a day from the server itself, the first an hour after it starts. A failure is logged and tried again the next day. */
export function sweepDaily(): void {
  const run = () =>
    sweep()
      .then((result) => getLogger().log({ level: 'info', event: 'storage.sweep.completed', ...result }))
      .catch((err: unknown) =>
        getLogger().log({
          level: 'error',
          event: 'storage.sweep.failed',
          err: err instanceof Error ? { name: err.name, message: err.message, stack: err.stack } : { name: 'NonError', message: String(err) },
        }),
      )
  setTimeout(() => {
    void run()
    setInterval(() => void run(), 24 * HOUR_MS).unref()
  }, HOUR_MS).unref()
}
