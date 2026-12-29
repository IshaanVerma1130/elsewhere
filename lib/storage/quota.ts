import { and, eq, isNull, sql } from 'drizzle-orm'
import { statfs } from 'node:fs/promises'
import { db } from '@/lib/db'
import { audioRenditions, books, chapters, chunks, storageReservations } from '@/lib/db/schema'
import { limits } from '@/lib/storage/limits'
import { NotFoundError } from '@/lib/pipeline/ingest'
import { ReservationBusyError, WrongDeviceError } from '@/lib/storage/errors'
import { lockUserStorage } from '@/lib/storage/lock'
import { BYTES_PER_CHAR, ESTIMATE_MARGIN, estimateAudioBytes } from '@/lib/storage/estimate-constants'

export { BYTES_PER_CHAR, ESTIMATE_MARGIN }
export const RESERVATION_TTL_MS = 7 * 24 * 60 * 60 * 1000

export type CloudUsage = { quotaBytes: number; storedBytes: number; reservedBytes: number; freeBytes: number }

// drizzle-orm/postgres-js infers the transaction callback's argument type
// from db.transaction itself, so this stays correct across drizzle upgrades
// rather than hand-naming a type that could drift from it.
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

export class QuotaError extends Error {
  constructor(readonly needed: number, readonly free: number) {
    super(`Needs ${needed} bytes; ${free} free.`)
    this.name = 'QuotaError'
  }
}
export class ServerFullError extends Error {
  constructor() {
    super('The server is short of disk space.')
    this.name = 'ServerFullError'
  }
}
// ReservationBusyError and WrongDeviceError live in lib/storage/errors.ts -
// this module and lib/storage/home.ts each throw one of the other's
// errors, and defining them in either would make the two import each other.
export type MissingRendition = { chunkId: string; providerId: string; voiceId: string }
export class IncompleteError extends Error {
  constructor(readonly missing: MissingRendition[]) {
    super(`${missing.length} passages are not in the cloud yet.`)
    this.name = 'IncompleteError'
  }
}
/**
 * A settle or a cancel found no reservation for this book, and the book is
 * not already cloud-home - so there is nothing to make idempotent this
 * call against (compare the no-op `return` when a reservation this call
 * itself just settled is retried, or a cancelled reservation's generate
 * branch already moved the book to 'cloud'). The caller must not treat
 * this as success: a queue that does would delete its only copy of audio
 * that was never actually moved anywhere.
 */
export class NoReservationError extends Error {
  constructor() {
    super('There is no reservation for this book.')
    this.name = 'NoReservationError'
  }
}
/**
 * A reservation kind that does not match where the book already lives:
 * generate-to-cloud on a device-home book (its audio would sit on the
 * server outside the quota, and outside what that device plays), or
 * move-to-cloud on a book that is not device-home (there is nothing to
 * move).
 */
export class WrongHomeError extends Error {
  constructor() {
    super('This book is not eligible for that kind of reservation.')
    this.name = 'WrongHomeError'
  }
}

/**
 * Test-only seam. Called in reserve(), after usage is read but before the
 * quota check and the insert; a no-op outside tests. The concurrent-
 * reservation test overrides it to rendezvous two reservations at this
 * exact point, so the race lockUserStorage (lib/storage/lock.ts) prevents
 * is reproduced on every run rather than depending on how two queries
 * happen to interleave in practice.
 */
export const testHooks = {
  afterUsageCheck: async (): Promise<void> => {},
}

/**
 * stored + reserved. Bytes uploaded under a reservation that has not settled
 * belong to the reservation, so they are counted once.
 *
 * Both sums are scalar subqueries in ONE statement, not two separate
 * queries, so a settle or a cancel that commits between them can never be
 * read as "reserved nowhere" (its reservation already gone) and "not yet
 * stored either" (its rendition write not yet visible) at once - a single
 * snapshot sees the reservation, or the settled rendition, but never
 * neither.
 */
export async function cloudUsage(userId: string, tx: Tx | typeof db = db): Promise<CloudUsage> {
  const rows = await tx.execute(sql`
    select
      coalesce((
        select sum(${audioRenditions.sizeBytes})
        from ${audioRenditions}
        inner join ${chunks} on ${chunks.id} = ${audioRenditions.chunkId}
        inner join ${books} on ${books.id} = ${chunks.bookId}
        where ${books.userId} = ${userId}
          and ${books.audioHome} = 'cloud'
          and ${audioRenditions.storageKey} is not null
          and ${audioRenditions.reservationId} is null
      ), 0)::bigint as stored,
      coalesce((
        select sum(${storageReservations.bytes})
        from ${storageReservations}
        where ${storageReservations.userId} = ${userId}
      ), 0)::bigint as reserved
  `)
  const row = rows[0] as { stored: string | number; reserved: string | number } | undefined
  const storedBytes = Number(row?.stored ?? 0)
  const reservedBytes = Number(row?.reserved ?? 0)
  // With no cap set, an account may use what the disk has room for.
  const quotaBytes = limits().cloudAudioBytes ?? storedBytes + reservedBytes + (await diskRoom())
  return {
    quotaBytes,
    storedBytes,
    reservedBytes,
    freeBytes: Math.max(0, quotaBytes - storedBytes - reservedBytes),
  }
}

function storageDir(): string {
  const dir = process.env.LOCAL_STORAGE_DIR
  // Misconfiguration, not a full disk - a deployment that forgot to set
  // this needs a different message than "free up space".
  if (!dir) throw new Error('LOCAL_STORAGE_DIR is required to keep audio on the server.')
  return dir
}

/** Free bytes above the floor kept for everything else on the disk. */
async function diskRoom(): Promise<number> {
  const s = await statfs(storageDir())
  return Math.max(0, s.bavail * s.bsize - limits().diskFloorBytes)
}

async function assertDiskHasRoom(): Promise<void> {
  // A full disk stops Postgres, which takes every book down with it.
  if ((await diskRoom()) <= 0) throw new ServerFullError()
}

async function ownedBookRow(tx: Tx, userId: string, bookId: string) {
  const [book] = await tx
    .select()
    .from(books)
    .where(and(eq(books.id, bookId), eq(books.userId, userId)))
    .limit(1)
  if (!book) throw new NotFoundError()
  return book
}

export async function reserve(
  userId: string,
  bookId: string,
  input: { kind: 'move-to-cloud' | 'generate-to-cloud'; bytes: number; deviceId: string },
): Promise<{ id: string; bytes: number; expiresAt: Date }> {
  await assertDiskHasRoom()
  return db.transaction(async (tx) => {
    await lockUserStorage(tx, userId)
    const book = await ownedBookRow(tx, userId, bookId)
    // A book's home is chosen once and changed only by a move: generating
    // to the cloud from a device-home book would put audio on the server
    // that the quota never sees and that device never plays, and moving a
    // book that isn't device-home has nothing to move.
    if (input.kind === 'generate-to-cloud' && book.audioHome === 'device') {
      throw new WrongHomeError()
    }
    if (input.kind === 'move-to-cloud' && book.audioHome !== 'device') {
      throw new WrongHomeError()
    }
    // I4 (final review, Part 2 ruling carried forward): a move must come
    // from the book's OWN device - otherwise any browser could stage (and,
    // on settle, delete) a device book's bytes it never actually held.
    // Unclaimed (audioDeviceId null) is not "another device" - the same
    // rule setDeviceHome already applies to claiming one.
    if (
      input.kind === 'move-to-cloud' &&
      book.audioDeviceId !== null &&
      book.audioDeviceId !== input.deviceId
    ) {
      throw new WrongDeviceError()
    }
    const [busy] = await tx
      .select({ id: storageReservations.id })
      .from(storageReservations)
      .where(eq(storageReservations.bookId, bookId))
      .limit(1)
    if (busy) throw new ReservationBusyError()
    const usage = await cloudUsage(userId, tx)
    await testHooks.afterUsageCheck()
    if (input.bytes > usage.freeBytes) throw new QuotaError(input.bytes, usage.freeBytes)
    const expiresAt = new Date(Date.now() + RESERVATION_TTL_MS)
    const [row] = await tx
      .insert(storageReservations)
      .values({ userId, bookId, kind: input.kind, bytes: input.bytes, deviceId: input.deviceId, expiresAt })
      .returning({ id: storageReservations.id, bytes: storageReservations.bytes, expiresAt: storageReservations.expiresAt })
    // A book with no audio yet takes its home from its first run.
    if (input.kind === 'generate-to-cloud' && book.audioHome === null) {
      await tx.update(books).set({ audioHome: 'cloud' }).where(eq(books.id, bookId))
    }
    // Part 4 I2, item 2: a move-to-cloud reservation on an UNCLAIMED device
    // book (audioDeviceId null - nobody has opened it since it was
    // ingested, or a reset cleared it) claims the book for the requesting
    // device, in this same transaction. Without this, the reservation and
    // the book's own claim could otherwise only ever be set by two
    // different calls, leaving a window where a live reservation exists
    // for a book that still reads as belonging to nobody in particular -
    // exactly the gap presence() (I2, item 1) and setDeviceHome (I2, item
    // 3) both have to defend against on the read side.
    if (input.kind === 'move-to-cloud' && book.audioDeviceId === null) {
      await tx.update(books).set({ audioDeviceId: input.deviceId }).where(eq(books.id, bookId))
    }
    return row
  })
}

/**
 * The body of settleReservation, taking an already-open, already-locked
 * transaction rather than opening its own - so cancelReservation can settle
 * an abandoned generate run without nesting transactions (drizzle-orm's
 * postgres-js driver does not support that) or letting go of the lock
 * between its own read of the reservation and this settling it.
 *
 * `deviceId`, when given, scopes this to the device that holds the
 * reservation (A, residual review): a runEnded signal - or any other
 * settle - from a DIFFERENT device must never be able to flip another
 * device's in-progress move or generate run. Left undefined by
 * cancelReservation's own call below, deliberately: the book's OWNER may
 * cancel from any device, not only the one that opened the reservation.
 */
async function settleReservationTx(tx: Tx, userId: string, bookId: string, deviceId?: string): Promise<void> {
  const book = await ownedBookRow(tx, userId, bookId)
  const [res] = await tx
    .select()
    .from(storageReservations)
    .where(eq(storageReservations.bookId, bookId))
    .limit(1)
  if (!res) {
    // Idempotent for a settle retried after it already landed (the move
    // branch below already flipped audioHome to 'cloud' and deleted the
    // reservation) and for a generate run this same transaction just
    // settled via cancelReservation's generate branch. But a book that
    // never had a reservation and still isn't cloud-home has nothing this
    // call actually finished - answering success would tell a queue to
    // delete its only copy of audio that was never moved anywhere.
    if (book.audioHome !== 'cloud') throw new NoReservationError()
    return
  }
  if (deviceId !== undefined && res.deviceId !== deviceId) throw new WrongDeviceError()
  if (res.kind === 'move-to-cloud') {
    const missing = await tx
      .select({
        chunkId: audioRenditions.chunkId,
        providerId: audioRenditions.providerId,
        voiceId: audioRenditions.voiceId,
      })
      .from(audioRenditions)
      .innerJoin(chunks, eq(chunks.id, audioRenditions.chunkId))
      .where(and(eq(chunks.bookId, bookId), isNull(audioRenditions.storageKey)))
    if (missing.length > 0) throw new IncompleteError(missing)
    await tx
      .update(books)
      .set({ audioHome: 'cloud', audioDeviceId: null, audioDeviceLabel: null })
      .where(eq(books.id, bookId))
  }
  await tx
    .update(audioRenditions)
    .set({ reservationId: null })
    .where(eq(audioRenditions.reservationId, res.id))
  await tx.delete(storageReservations).where(eq(storageReservations.id, res.id))
}

/**
 * The end of a reservation that went right.
 *
 * generate-to-cloud: the book is already a cloud book; its new files become
 * stored bytes and whatever the estimate over-counted is released.
 *
 * move-to-cloud: the flip. Every rendition of the book must have a file on
 * the server, or nothing changes; then, in the same transaction, the book
 * becomes a cloud book.
 *
 * Holds lockUserStorage for the whole thing, so a concurrent cancel of the
 * same reservation cannot read it as still cancellable after this has
 * already flipped the book's home and cleared reservation_id on its
 * renditions - the race that used to leave a cloud-home book with
 * keyless renditions and deleted files.
 *
 * `deviceId` is required here (unlike cancelReservation) - this is what
 * the upload queue calls, on its own initiative, whenever it believes a
 * book's uploads are done; it must never be able to settle a reservation
 * some OTHER device on this account still holds.
 */
export async function settleReservation(userId: string, bookId: string, deviceId: string): Promise<void> {
  await db.transaction(async (tx) => {
    await lockUserStorage(tx, userId)
    await settleReservationTx(tx, userId, bookId, deviceId)
  })
}

/**
 * The end of a reservation that did not. A move leaves the book on its
 * device and removes what was staged; a run is settled instead, because its
 * book is already a cloud book and what arrived is real.
 * Returns the storage keys the caller must delete after this commits.
 *
 * Everything - reading the reservation, choosing which branch, and either
 * settling or clearing keys - happens inside one locked transaction, so a
 * concurrent settle of the same reservation is either fully before this
 * (this then finds no reservation and returns []) or fully after
 * (impossible: this holds the lock until it commits or throws).
 *
 * `opts.expiredBefore` (Part 4 R13a) is the nightly sweep's own seam: the
 * sweep's initial SELECT of expired reservations runs outside any lock, so
 * by the time this call actually takes lockUserStorage, an upload
 * (storeRendition) may have already extended the same reservation's
 * `expiresAt` past that moment - the reservation is alive again, and
 * cancelling it would delete files a device is still actively uploading.
 * Re-checked here, under the lock, against the live row rather than the
 * sweep's stale copy: when the reservation no longer qualifies, this
 * returns `null` rather than `[]`, so the sweep can tell "nothing to do,
 * an upload saved it" apart from "cancelled, and there happened to be no
 * keys" (a settled generate-to-cloud reservation legitimately returns `[]`
 * too - conflating the two would make the sweep either miss real
 * cancellations or double-count reservations it never touched).
 */
export async function cancelReservation(userId: string, bookId: string): Promise<string[]>
export async function cancelReservation(
  userId: string,
  bookId: string,
  opts: { expiredBefore: Date },
): Promise<string[] | null>
/**
 * P5-4 (Part 5 controller ruling): `opts.deviceId`, when given, scopes a
 * cancel of a generate-to-cloud reservation to the device that opened it -
 * moveToDevice's own settle-then-move call for its own run, not the book's
 * OWNER cancelling a stuck move-to-cloud from a different browser (that
 * stays unscoped, the same as this call with no deviceId at all). A
 * move-to-cloud reservation is never scoped this way: the book's owner may
 * cancel a move-to-cloud from any device, exactly as before.
 */
export async function cancelReservation(
  userId: string,
  bookId: string,
  opts: { deviceId: string },
): Promise<string[]>
export async function cancelReservation(
  userId: string,
  bookId: string,
  opts?: { expiredBefore?: Date; deviceId?: string },
): Promise<string[] | null> {
  return db.transaction(async (tx) => {
    await lockUserStorage(tx, userId)
    await ownedBookRow(tx, userId, bookId)
    const [res] = await tx
      .select()
      .from(storageReservations)
      .where(eq(storageReservations.bookId, bookId))
      .limit(1)
    if (!res) return opts?.expiredBefore ? null : []
    if (opts?.expiredBefore && !(res.expiresAt < opts.expiredBefore)) return null
    // P5-4: scoped only for generate-to-cloud, and only when the caller
    // supplied a deviceId at all - the sweep (expiredBefore, no deviceId)
    // and the book's owner cancelling a move-to-cloud from any device both
    // pass none, and both must stay exactly as unscoped as before.
    if (opts?.deviceId !== undefined && res.kind === 'generate-to-cloud' && res.deviceId !== opts.deviceId) {
      throw new WrongDeviceError()
    }
    if (res.kind === 'generate-to-cloud') {
      await settleReservationTx(tx, userId, bookId)
      return []
    }
    const staged = await tx
      .select({ id: audioRenditions.id, key: audioRenditions.storageKey })
      .from(audioRenditions)
      .where(eq(audioRenditions.reservationId, res.id))
    await tx
      .update(audioRenditions)
      .set({ storageKey: null, sizeBytes: null, reservationId: null })
      .where(eq(audioRenditions.reservationId, res.id))
    await tx.delete(storageReservations).where(eq(storageReservations.id, res.id))
    return staged.flatMap((s) => (s.key ? [s.key] : []))
  })
}

/** Characters still to be spoken in a run, at the measured rate, plus a margin. */
export async function estimateRunBytes(
  userId: string,
  bookId: string,
  voiceId: string,
  providerId: string,
  chapterId?: string,
): Promise<number> {
  const [row] = await db
    .select({
      chars: sql<number>`coalesce(sum(length(coalesce(${chunks.normalizedText}, ${chunks.rawText}))), 0)::bigint`,
    })
    .from(chunks)
    .innerJoin(books, eq(books.id, chunks.bookId))
    .innerJoin(chapters, eq(chapters.id, chunks.chapterId))
    .leftJoin(
      audioRenditions,
      and(
        eq(audioRenditions.chunkId, chunks.id),
        eq(audioRenditions.voiceId, voiceId),
        eq(audioRenditions.providerId, providerId),
      ),
    )
    .where(
      and(
        eq(books.id, bookId),
        eq(books.userId, userId),
        eq(chapters.matter, 'body'),
        eq(chunks.narrated, true),
        isNull(audioRenditions.storageKey),
        chapterId ? eq(chunks.chapterId, chapterId) : undefined,
      ),
    )
  return estimateAudioBytes(Number(row?.chars ?? 0), providerId)
}
