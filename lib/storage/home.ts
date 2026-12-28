import { and, eq, inArray, isNotNull } from 'drizzle-orm'
import { db } from '@/lib/db'
import { audioRenditions, bookImages, books, chunks, storageReservations } from '@/lib/db/schema'
import { getFileStorage } from '@/lib/adapters'
import { NotFoundError } from '@/lib/pipeline/ingest'
import { lockUserStorage } from '@/lib/storage/lock'
import { ReservationBusyError, WrongDeviceError, MovingError } from '@/lib/storage/errors'

// ReservationBusyError and WrongDeviceError live in lib/storage/errors.ts -
// see the comment there for why (this module and quota.ts would otherwise
// import each other). Every caller of setDeviceHome that needs to catch
// WrongDeviceError imports it from '@/lib/storage/errors' directly, not
// from here - no re-export, so the import graph says plainly where each
// class actually lives.

export class NoHomeError extends Error {
  constructor() {
    super('Choose where this book\'s audio lives first.')
    this.name = 'NoHomeError'
  }
}
export class ReservationExceededError extends Error {
  constructor() {
    super('This book has outgrown the space reserved for it.')
    this.name = 'ReservationExceededError'
  }
}
export class NotDeviceError extends Error {
  constructor() {
    super('This book lives in the cloud; move it instead.')
    this.name = 'NotDeviceError'
  }
}
/** Part 4 R11a: moveHomeToDevice on a book that isn't cloud-home has nothing to move off. */
export class NotCloudError extends Error {
  constructor() {
    super('This book is not in the cloud.')
    this.name = 'NotCloudError'
  }
}
/**
 * Part 4 I1: the client's own `verified` list (built from its own
 * IndexedDB, right before this call) does not cover every one of the
 * book's current rendition rows - keyed or keyless. A row this device
 * cannot vouch for holding must never be silently dropped from the flip;
 * this refuses instead, and moveHomeToDevice changes nothing.
 */
export class MoveIncompleteError extends Error {
  constructor(readonly missing: { chunkId: string; providerId: string; voiceId: string }[]) {
    super(`${missing.length} passages were not verified as held on this device.`)
    this.name = 'MoveIncompleteError'
  }
}

/**
 * Make one browser the home of a book's audio.
 *
 * reset: "Generate it here instead" - the audio is in a browser this one
 * cannot reach (or one whose storage was cleared), so the book's rendition
 * rows are deleted and it generates from scratch here. Without the reset the
 * old rows would stay keyless forever, and a later move to the cloud could
 * never flip.
 *
 * takeover: a restore from a backup file onto a browser that is not the
 * book's recorded home (Part 5 final review, C1). The bytes were just
 * written into this browser against the very rendition rows a reset would
 * delete - so a takeover claims the home WITHOUT deleting a single row, and
 * without the wrong-device check (the whole point is that this browser is
 * not the one on record). Every row keeps its durationMs (invariant 6), and
 * the backup stays usable for a later restore. Passages the old device held
 * and the backup lacked simply read as missing here. Still refused while
 * any reservation is live for the book, like a reset: a run or a move is
 * staging bytes against the device this would take the book away from.
 *
 * lockUserStorage is the first statement of the transaction (see
 * lib/storage/quota.ts) - this changes a book's home exactly the same way a
 * reservation changes what a book's storage looks like, and both must be
 * serialised against every other writer of this user's storage state.
 */
export async function setDeviceHome(
  userId: string, bookId: string, device: { id: string; label: string },
  opts: { reset: boolean; takeover?: boolean },
): Promise<void> {
  await db.transaction(async (tx) => {
    await lockUserStorage(tx, userId)
    const [book] = await tx.select().from(books)
      .where(and(eq(books.id, bookId), eq(books.userId, userId))).limit(1)
    if (!book) throw new NotFoundError()
    if (book.audioHome === 'cloud') throw new NotDeviceError()

    if (opts.takeover) {
      const [live] = await tx.select({ id: storageReservations.id }).from(storageReservations)
        .where(eq(storageReservations.bookId, bookId)).limit(1)
      if (live) throw new ReservationBusyError()
    } else if (opts.reset) {
      // A reset while a move or a run is staging bytes for this book would
      // delete the very rows that reservation is tracking, out from under
      // it - refuse instead, the same way a second reservation on a busy
      // book is refused.
      const [live] = await tx.select({ id: storageReservations.id }).from(storageReservations)
        .where(eq(storageReservations.bookId, bookId)).limit(1)
      if (live) throw new ReservationBusyError()
      const ids = tx.select({ id: chunks.id }).from(chunks).where(eq(chunks.bookId, bookId))
      await tx.delete(audioRenditions).where(inArray(audioRenditions.chunkId, ids))
    } else {
      // Part 4 I2, item 3: a live reservation belonging to a DIFFERENT
      // device refuses the ordinary claim too, not just a reset - defence
      // in depth alongside the audioDeviceId check just below. reserve()
      // (lib/storage/quota.ts, I2 item 2) claims an unclaimed device book's
      // audioDeviceId in the SAME transaction it creates a move-to-cloud
      // reservation, so the two checks agree once that write has landed;
      // this one also catches a reservation whose claim did not (or has
      // not yet, or - for a row created before this ruling shipped -
      // never will) update audioDeviceId, which the plain device-id check
      // below cannot see on its own.
      const [live] = await tx.select({ deviceId: storageReservations.deviceId, kind: storageReservations.kind })
        .from(storageReservations).where(eq(storageReservations.bookId, bookId)).limit(1)
      if (live && live.deviceId !== device.id) throw new ReservationBusyError()
      // P5-1: this device's OWN live move-to-cloud reservation - the check
      // above never catches it (the deviceId matches), but the upload it is
      // tracking is still reading exactly what this device holds, and a run
      // starting now would write new passages out from under that read.
      if (live && live.kind === 'move-to-cloud') throw new MovingError()
      if (
        book.audioHome === 'device' &&
        book.audioDeviceId !== null &&
        book.audioDeviceId !== device.id
      ) {
        // An unclaimed device book (audioDeviceId null) is never "another
        // device" - the first browser to ask claims it, below.
        throw new WrongDeviceError()
      }
    }

    await tx.update(books)
      .set({ audioHome: 'device', audioDeviceId: device.id, audioDeviceLabel: device.label.slice(0, 80) })
      .where(eq(books.id, bookId))
  })
}

/** Every rendition row for a book, ownership-checked. Durations, keys and sizes only - the invariant this design keeps is that none of them change when a book's home does (invariant 6). */
export async function listRenditions(userId: string, bookId: string): Promise<{
  id: string
  chunkId: string
  providerId: string
  voiceId: string
  storageKey: string | null
  sizeBytes: number | null
  durationMs: number
}[]> {
  const [book] = await db.select({ id: books.id }).from(books)
    .where(and(eq(books.id, bookId), eq(books.userId, userId))).limit(1)
  if (!book) throw new NotFoundError()
  return db.select({
    id: audioRenditions.id,
    chunkId: audioRenditions.chunkId,
    providerId: audioRenditions.providerId,
    voiceId: audioRenditions.voiceId,
    storageKey: audioRenditions.storageKey,
    sizeBytes: audioRenditions.sizeBytes,
    durationMs: audioRenditions.durationMs,
  }).from(audioRenditions)
    .innerJoin(chunks, eq(chunks.id, audioRenditions.chunkId))
    .where(eq(chunks.bookId, bookId))
}

/**
 * Everything the renditions list page needs about one book in one call
 * (Part 4 R11c): where its audio lives, who is uploading it if anyone, and
 * the rendition rows themselves.
 */
export async function renditionsSummary(userId: string, bookId: string): Promise<{
  home: 'cloud' | 'device' | null
  deviceId: string | null
  deviceLabel: string | null
  reservation: { kind: string; deviceId: string } | null
  renditions: Awaited<ReturnType<typeof listRenditions>>
}> {
  const [book] = await db.select({
    id: books.id,
    audioHome: books.audioHome,
    audioDeviceId: books.audioDeviceId,
    audioDeviceLabel: books.audioDeviceLabel,
  }).from(books).where(and(eq(books.id, bookId), eq(books.userId, userId))).limit(1)
  if (!book) throw new NotFoundError()
  const [res] = await db.select({
    kind: storageReservations.kind,
    deviceId: storageReservations.deviceId,
  }).from(storageReservations).where(eq(storageReservations.bookId, bookId)).limit(1)
  return {
    home: book.audioHome,
    deviceId: book.audioDeviceId,
    deviceLabel: book.audioDeviceLabel,
    reservation: res ? { kind: res.kind, deviceId: res.deviceId } : null,
    renditions: await listRenditions(userId, bookId),
  }
}

/**
 * The flip for a move off the cloud. The client calls this only after it has
 * downloaded every passage and checked each size; the server cannot see into
 * a browser, and the only thing a lying client risks is its own audio.
 *
 * Part 4 R11a (controller ruling, overrides the task-11 brief's pseudocode):
 * refuses a book that isn't cloud-home (NotCloudError - there is nothing to
 * move off), and refuses while any reservation is live for the book
 * (ReservationBusyError) - a generate run or another move is still staging
 * bytes against renditions this would clear out from under it.
 */
export async function moveHomeToDevice(
  userId: string, bookId: string, device: { id: string; label: string },
  verified: { chunkId: string; providerId: string; voiceId: string }[],
): Promise<string[]> {
  return db.transaction(async (tx) => {
    await lockUserStorage(tx, userId)
    const [book] = await tx.select().from(books)
      .where(and(eq(books.id, bookId), eq(books.userId, userId))).limit(1)
    if (!book) throw new NotFoundError()
    if (book.audioHome !== 'cloud') throw new NotCloudError()
    const [live] = await tx.select({ id: storageReservations.id }).from(storageReservations)
      .where(eq(storageReservations.bookId, bookId)).limit(1)
    if (live) throw new ReservationBusyError()

    const ids = tx.select({ id: chunks.id }).from(chunks).where(eq(chunks.bookId, bookId))
    const rows = await tx.select({
      chunkId: audioRenditions.chunkId,
      providerId: audioRenditions.providerId,
      voiceId: audioRenditions.voiceId,
      key: audioRenditions.storageKey,
    }).from(audioRenditions).where(inArray(audioRenditions.chunkId, ids))

    // Part 4 I1: the client verified every row it is about to claim to
    // hold - a keyed row at its exact server-recorded size (checked
    // client-side, immediately before this call), a keyless row simply by
    // still being present in its own IndexedDB (I4: generated on this
    // device, never uploaded). A row this device did not vouch for must
    // never be silently dropped from the flip - refuse and change nothing,
    // the same "book moves whole" guarantee moveHomeToDevice already gives
    // the reservation check above.
    const verifiedSet = new Set(verified.map((v) => `${v.chunkId}:${v.providerId}:${v.voiceId}`))
    const missing = rows.filter((r) => !verifiedSet.has(`${r.chunkId}:${r.providerId}:${r.voiceId}`))
    if (missing.length > 0) {
      throw new MoveIncompleteError(
        missing.map((m) => ({ chunkId: m.chunkId, providerId: m.providerId, voiceId: m.voiceId })),
      )
    }

    const stored = rows.filter((r) => r.key !== null)
    await tx.update(audioRenditions).set({ storageKey: null, sizeBytes: null, reservationId: null })
      .where(inArray(audioRenditions.chunkId, ids))
    await tx.update(books)
      .set({ audioHome: 'device', audioDeviceId: device.id, audioDeviceLabel: device.label.slice(0, 80) })
      .where(eq(books.id, bookId))
    return stored.flatMap((s) => (s.key ? [s.key] : []))
  })
}

/**
 * "Delete audio": keeps the book, its text, marks and position, and deletes
 * its renditions - every voice, or one voice when `voice` is given. When no
 * rendition is left the book returns to the state of one never generated:
 * audio_home (and the device id/label) go to null, which is what offers
 * "Store in" again.
 *
 * Task 16D wrote this for Settings, cloud books only. The Studio's "Manage
 * audio" (studio-audio-and-export) widens it, without loosening anything
 * Settings relies on:
 *
 * - `home` is the home the CALLER saw, defaulting to 'cloud' (Settings).
 *   A book whose home has changed since is refused, untouched: Part 5's I1
 *   - a stale Settings list asking to delete a book that has moved to a
 *   device, whose rows describe audio whose only copy is in a browser.
 * - A device book is deleted only from its own device (`deviceId`), or
 *   while unclaimed. From any other browser it is that browser's copy the
 *   reader would be destroying without being able to see it.
 * - Refused while any reservation is live for the book, whoever holds it:
 *   a run or a move is staging bytes against the rows this would delete.
 *   This is the guard for work in flight on another device; the client
 *   guards its own tab and browser before it ever calls.
 *
 * Locked under the user's storage lock and ownership-checked (404, never
 * 403). Returns the storage keys to unlink with deleteUnreferenced after
 * this commits, the two-step every cloud-file removal here follows.
 */
export async function deleteBookAudio(
  userId: string,
  bookId: string,
  opts: { home?: 'cloud' | 'device'; deviceId?: string; voice?: { providerId: string; voiceId: string } } = {},
): Promise<string[]> {
  const expected = opts.home ?? 'cloud'
  return db.transaction(async (tx) => {
    await lockUserStorage(tx, userId)
    const [book] = await tx.select({ id: books.id, audioHome: books.audioHome, audioDeviceId: books.audioDeviceId })
      .from(books).where(and(eq(books.id, bookId), eq(books.userId, userId))).limit(1)
    if (!book) throw new NotFoundError()
    if (book.audioHome !== expected) throw expected === 'cloud' ? new NotCloudError() : new NotDeviceError()
    if (expected === 'device' && book.audioDeviceId !== null && book.audioDeviceId !== opts.deviceId) {
      throw new WrongDeviceError()
    }
    const [live] = await tx.select({ id: storageReservations.id }).from(storageReservations)
      .where(eq(storageReservations.bookId, bookId)).limit(1)
    if (live) throw new ReservationBusyError()

    const ids = tx.select({ id: chunks.id }).from(chunks).where(eq(chunks.bookId, bookId))
    const scope = opts.voice
      ? and(
          inArray(audioRenditions.chunkId, ids),
          eq(audioRenditions.providerId, opts.voice.providerId),
          eq(audioRenditions.voiceId, opts.voice.voiceId),
        )
      : inArray(audioRenditions.chunkId, ids)
    const rows = await tx.select({ key: audioRenditions.storageKey }).from(audioRenditions).where(scope)
    await tx.delete(audioRenditions).where(scope)
    const [left] = await tx.select({ id: audioRenditions.id }).from(audioRenditions)
      .where(inArray(audioRenditions.chunkId, ids)).limit(1)
    if (!left) {
      await tx.update(books)
        .set({ audioHome: null, audioDeviceId: null, audioDeviceLabel: null })
        .where(eq(books.id, bookId))
    }
    return rows.flatMap((r) => (r.key ? [r.key] : []))
  })
}

/**
 * The one place a file is actually unlinked once nothing in the database
 * still names it (Part 4 R11b). Called after a move off the cloud, after a
 * cancelled reservation, and by the nightly sweep (Part 4, T13).
 *
 * Takes its own short lock and re-checks both audio_renditions and
 * book_images for a row still pointing at each key before deleting it - the
 * caller's own transaction already stopped naming the key, but this runs
 * after that transaction has committed, and only the lock makes "nothing
 * references this key right now" a trustworthy thing to have just checked.
 *
 * M4 (Part 4 final review): the delete itself runs INSIDE this same locked
 * transaction, right after the re-check, rather than after it commits.
 * renditionKey() (lib/pipeline/synthesize.ts) is a pure function of
 * chunkId/providerId/voiceId, so re-uploading the identical passage always
 * recomputes the identical storage key - a storeRendition() upload for that
 * exact passage takes this same lockUserStorage before writing its row, so
 * with the unlink outside the transaction it could land in the window
 * between this re-check committing and the unlink actually running,
 * leaving a fresh row pointing at a file this call had already decided (a
 * moment earlier) was safe to delete. Holding the lock across the unlink
 * closes that window: the write and the delete can no longer interleave.
 * Deletes are still best-effort: a failed unlink leaves an orphan file with
 * no row pointing at it, which the sweep's orphan pass cleans up on its own.
 */
export async function deleteUnreferenced(userId: string, keys: string[]): Promise<void> {
  if (keys.length === 0) return
  const storage = getFileStorage()
  await db.transaction(async (tx) => {
    await lockUserStorage(tx, userId)
    const stillAudio = await tx.select({ key: audioRenditions.storageKey }).from(audioRenditions)
      .where(inArray(audioRenditions.storageKey, keys))
    const stillImage = await tx.select({ key: bookImages.storageKey }).from(bookImages)
      .where(inArray(bookImages.storageKey, keys))
    const referenced = new Set(
      [...stillAudio, ...stillImage].flatMap((r) => (r.key ? [r.key] : [])),
    )
    const toDelete = keys.filter((k) => !referenced.has(k))
    for (const key of toDelete) await storage.delete(key).catch(() => {})
  })
}
