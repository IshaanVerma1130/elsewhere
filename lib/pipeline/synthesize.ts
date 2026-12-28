import { assertCanNarrate } from '@/lib/limits'
import { recordNarration } from '@/lib/billing/entitlements'
import { createHash } from 'node:crypto'
import { and, eq, ne, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { books, chapters, chunks, audioRenditions, storageReservations } from '@/lib/db/schema'
import { NotFoundError } from './ingest'
import {
  encodeMp3,
  durationMs,
  mp3DurationMs,
  assertMp3,
  RenditionValidationError,
} from '@/lib/audio/mp3'
import { QuotaExhaustedError, type TtsProvider } from '@/lib/adapters/tts/types'
import { speaksEnglish } from '@/lib/adapters/tts/engines'
import type { TextNormalizer } from '@/lib/adapters/normalizer/types'
import type { AudioStorage } from '@/lib/adapters/storage/types'
import { getFileStorage } from '@/lib/adapters'
import { getLogger } from '@/lib/log'
import { funnel } from '@/lib/log/funnel'
import { normalizePausesWithMap, normalizeRulesWithMap, type TextEdit } from '@/lib/adapters/normalizer/mapped-text'
import { RESERVATION_TTL_MS, NoReservationError } from '@/lib/storage/quota'
import { NoHomeError, ReservationExceededError } from '@/lib/storage/home'
import { WrongDeviceError } from '@/lib/storage/errors'
import { lockUserStorage } from '@/lib/storage/lock'
import { validTimings } from '@/lib/read-along/word-timing'

// drizzle-orm/postgres-js infers the transaction callback's argument type
// from db.transaction itself - see the identical comment in
// lib/storage/quota.ts, which this type is copied from rather than shared,
// to avoid a cross-module type import that could drift independently.
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

export type SynthesizeDeps = {
  tts: TtsProvider
  normalizer: TextNormalizer
  storage: AudioStorage
}

/** Storage keys must satisfy assertSafeKey: no dots except the extension. */
function slug(value: string): string {
  return value.replace(/[^A-Za-z0-9_-]/g, '-')
}

/**
 * Slugging is lossy (e.g. "a.b" and "a-b" both slug to "a-b"), so two
 * distinct provider/voice ids could otherwise collide on one storage
 * object. Appending a short hash of the raw, unslugged input keeps the key
 * human-readable while guaranteeing distinct inputs never collide.
 */
function shortHash(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 8)
}

export function renditionKey(
  chunkId: string,
  providerId: string,
  voiceId: string,
): string {
  const voiceSegment = `${slug(voiceId)}-${shortHash(`${providerId}:${voiceId}`)}`
  return `renditions/${slug(providerId)}/${voiceSegment}/${slug(chunkId)}.mp3`
}

/** True for Postgres' unique_violation error code (23505). */
function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    (err as { code?: unknown }).code === '23505'
  )
}

async function ownedChunk(userId: string, chunkId: string) {
  const [row] = await db
    .select({ chunk: chunks, bookId: books.id })
    .from(chunks)
    .innerJoin(books, eq(books.id, chunks.bookId))
    .where(and(eq(chunks.id, chunkId), eq(books.userId, userId)))
    .limit(1)
  if (!row) throw new NotFoundError('Chunk not found')
  return row
}

/**
 * Parking a book as 'quota_exhausted' (see the catch in synthesizeChunk) is
 * meant to be a resumable state, but nothing else writes books.status, so
 * without this a book parked at chunk 200 would still report
 * 'quota_exhausted' after all 448 chunks had finished the next day. The
 * WHERE clause keeps this narrow: it only ever un-parks, and never touches a
 * book in any other status.
 */
async function unparkBook(bookId: string): Promise<void> {
  await db
    .update(books)
    .set({ status: 'ready', updatedAt: new Date() })
    .where(and(eq(books.id, bookId), eq(books.status, 'quota_exhausted')))
}

async function findRendition(
  chunkId: string,
  providerId: string,
  voiceId: string,
  dbOrTx: Tx | typeof db = db,
) {
  const [row] = await dbOrTx
    .select()
    .from(audioRenditions)
    .where(
      and(
        eq(audioRenditions.chunkId, chunkId),
        eq(audioRenditions.providerId, providerId),
        eq(audioRenditions.voiceId, voiceId),
      ),
    )
    .limit(1)
  return row
}

/**
 * The shared tail of every cache hit. A rendition can exist while the
 * chunk's own status lags behind it — e.g. the process died between the
 * rendition insert and the final 'ready' update. Repair it here so a cache
 * hit never leaves the chunk stuck reporting 'synthesizing' forever.
 */
async function hit(
  chunk: { status: string },
  chunkId: string,
  providerId: string,
  voiceId: string,
  dbOrTx: Tx | typeof db = db,
) {
  const existing = await findRendition(chunkId, providerId, voiceId, dbOrTx)
  if (!existing) return null
  // A rendition with no storage key means the bytes live in some browser's
  // IndexedDB - and not necessarily the browser that is asking. "A rendition
  // exists" and "this device can play it" stopped being the same statement
  // when that column became nullable.
  //
  // Reporting a hit here is precisely how a second device gets told every
  // chunk is already done, skips the lot, and shows a book it cannot play:
  // the same silent failure as a /tmp rendition on Vercel, where the row
  // outlived the file. The client checks its own store before it ever asks.
  if (existing.storageKey === null) return null
  if (chunk.status !== 'ready') {
    await dbOrTx
      .update(chunks)
      .set({ status: 'ready', errorMessage: null })
      .where(eq(chunks.id, chunkId))
  }
  return {
    renditionId: existing.id,
    durationMs: existing.durationMs,
    sizeBytes: existing.sizeBytes,
    cached: true as const,
  }
}

/**
 * Serves an already-synthesized rendition without constructing a TTS
 * provider, so re-fetching finished audio keeps working for a user with no
 * API key. Returns null when there is nothing cached — the caller then has
 * a genuine "add your key" situation. Ownership is still enforced: a chunk
 * belonging to someone else is a NotFoundError exactly as it is for
 * synthesizeChunk.
 */
export async function cachedRendition(
  userId: string,
  chunkId: string,
  providerId: string,
  voiceId: string,
): Promise<{ renditionId: string; durationMs: number; cached: true } | null> {
  const { chunk } = await ownedChunk(userId, chunkId)
  return hit(chunk, chunkId, providerId, voiceId)
}

export async function synthesizeChunk(
  userId: string,
  chunkId: string,
  voiceId: string,
  deps: SynthesizeDeps,
): Promise<{ renditionId: string; durationMs: number; cached: boolean }> {
  const { chunk, bookId } = await ownedChunk(userId, chunkId)
  const providerId = deps.tts.id

  const cached = await hit(chunk, chunkId, providerId, voiceId)
  if (cached) return cached

  // Normalization is voice-independent, so it runs once and is reused for
  // every later voice.
  let normalized = chunk.normalizedText
  if (!normalized) {
    await db
      .update(chunks)
      .set({ status: 'normalizing' })
      .where(eq(chunks.id, chunkId))
    const result = await deps.normalizer.normalize(chunk.rawText)
    normalized = result.text
    if (result.degraded) {
      // NOT persisted. The text is the raw input handed back after a
      // failure, so writing it would (a) stamp normalizerId with a
      // normalizer that did not produce it, in the exact column that exists
      // to identify degraded rows, and (b) freeze it there forever, because
      // the `if (!normalized)` guard above means a chunk with text is never
      // normalized again. A five-minute outage used to permanently
      // un-normalize every chunk it touched, invisibly. Leaving the column
      // null costs one retry and keeps the record honest.
      getLogger().log({
        level: 'warn',
        event: 'normalize.chunk.degraded',
        chunkId,
        normalizerId: deps.normalizer.id,
      })
      await db.update(chunks).set({ status: 'normalized' }).where(eq(chunks.id, chunkId))
    } else {
      await db
        .update(chunks)
        .set({
          normalizedText: normalized,
          // Stamped in the same write as the text it describes, so the two
          // can never disagree about which normalizer produced this chunk.
          normalizerId: deps.normalizer.id,
          status: 'normalized',
        })
        .where(eq(chunks.id, chunkId))
    }
  }

  await db.update(chunks).set({ status: 'synthesizing' }).where(eq(chunks.id, chunkId))

  // Everything from here through recording the rendition is one failure
  // unit: a crash anywhere in this sequence (provider call, encode, storage
  // write, or the DB insert) must leave the chunk in a retryable 'failed'
  // state with the attempt counted, never stranded mid-flight.
  try {
    const { pcm, sampleRate } = await deps.tts.synthesize(normalized, voiceId)
    const mp3 = encodeMp3(pcm, sampleRate)
    // The ENCODED length, not the PCM length: the encoder adds delay and pads
    // the last frame, so the input duration under-reports the file by ~60ms.
    // The player sums these to place every chunk on one timeline, so that
    // error accumulates into ~27s of drift across a full book. Falls back to
    // the PCM duration if the frames cannot be walked - which is what was
    // stored before, so a fallback is no worse than not measuring at all.
    const encodedMs = mp3DurationMs(mp3) ?? durationMs(pcm.length, sampleRate)
    const key = renditionKey(chunkId, providerId, voiceId)
    await deps.storage.put(key, mp3, 'audio/mpeg')

    let rendition: { id: string; durationMs: number }
    try {
      ;[rendition] = await db
        .insert(audioRenditions)
        .values({
          chunkId,
          providerId,
          voiceId,
          storageKey: key,
          durationMs: encodedMs,
        })
        .returning({ id: audioRenditions.id, durationMs: audioRenditions.durationMs })
    } catch (insertErr) {
      if (isUniqueViolation(insertErr)) {
        // A concurrent call for this exact (chunk, provider, voice) won the
        // race and inserted first. Treat this the same as a cache hit
        // rather than surfacing the raw driver error to the caller.
        const winner = await findRendition(chunkId, providerId, voiceId)
        if (winner) {
          await db
            .update(chunks)
            .set({ status: 'ready', errorMessage: null })
            .where(eq(chunks.id, chunkId))
          await unparkBook(bookId)
          return { renditionId: winner.id, durationMs: winner.durationMs, cached: true }
        }
      }
      throw insertErr
    }

    await db
      .update(chunks)
      .set({ status: 'ready', errorMessage: null })
      .where(eq(chunks.id, chunkId))
    await unparkBook(bookId)

    return { renditionId: rendition.id, durationMs: rendition.durationMs, cached: false }
  } catch (err) {
    if (err instanceof QuotaExhaustedError) {
      // Not a chunk failure: the work is still pending and will resume.
      await db
        .update(chunks)
        .set({ status: 'normalized' })
        .where(eq(chunks.id, chunkId))
      await db
        .update(books)
        .set({ status: 'quota_exhausted', updatedAt: new Date() })
        .where(eq(books.id, bookId))
      throw err
    }
    await db
      .update(chunks)
      .set({
        status: 'failed',
        attempts: sql`${chunks.attempts} + 1`,
        errorMessage: err instanceof Error ? err.message : String(err),
      })
      .where(eq(chunks.id, chunkId))
    throw err
  }
}

export async function bookProgress(
  userId: string,
  bookId: string,
  providerId: string,
  voiceId: string,
): Promise<{ total: number; ready: number; failed: number; status: string }> {
  const [book] = await db
    .select()
    .from(books)
    .where(and(eq(books.id, bookId), eq(books.userId, userId)))
    .limit(1)
  if (!book) throw new NotFoundError('Book not found')

  // chunks.status is a single column shared across every voice, so a
  // 'failed' status left behind by one voice's attempt must not count as
  // failed for a different voice that already has its own rendition. The
  // left join tags each chunk with whether IT has a rendition for the
  // requested (providerId, voiceId); 'failed' only counts chunks with no
  // such rendition, so ready + failed can never exceed total.
  //
  // 'ready' additionally requires a storage key, matching buildTimeline's
  // definition of playable audio (lib/player/timeline.ts): in
  // browser-storage mode the server keeps a rendition row with a null
  // storage key after the bytes were generated, because the bytes never
  // touched the server. A chunk in that state has a rendition row (so it
  // is excluded from 'failed') but is not counted as 'ready' either - it
  // falls into neither bucket, same as a chunk still queued. That is
  // correct: nothing playable exists for it until the browser re-uploads
  // or resynthesizes, and it still can't push ready + failed past total.
  const [row] = await db
    .select({
      total: sql<number>`count(*)::int`,
      ready: sql<number>`count(*) filter (where ${audioRenditions.id} is not null and ${audioRenditions.storageKey} is not null)::int`,
      failed: sql<number>`count(*) filter (where ${chunks.status} = 'failed' and ${audioRenditions.id} is null)::int`,
    })
    .from(chunks)
    .leftJoin(
      audioRenditions,
      and(
        eq(audioRenditions.chunkId, chunks.id),
        eq(audioRenditions.providerId, providerId),
        eq(audioRenditions.voiceId, voiceId),
      ),
    )
    // Apparatus is never synthesized, so counting it here would hold the
    // book permanently short of its own total - "440 of 448" on a book
    // with nothing left to generate.
    .innerJoin(chapters, eq(chunks.chapterId, chapters.id))
    .where(and(eq(chunks.bookId, bookId), eq(chapters.matter, 'body'), eq(chunks.narrated, true)))

  return {
    total: Number(row.total),
    ready: Number(row.ready),
    failed: Number(row.failed),
    status: book.status,
  }
}

export type PrepareResult =
  | { cached: true; renditionId: string; durationMs: number }
  | {
      cached: false
      text: string
      /**
       * How `text` was rewritten from the chunk's raw text, so the browser can
       * carry word timings from the spoken text back onto the text the reader
       * shows. `null` when no exact map exists (text a Gemini pass wrote).
       */
      edits: TextEdit[] | null
    }

/**
 * The first half of synthesizeChunk, for providers that run in the browser.
 * Ownership, the cache short-circuit and normalization all stay on the
 * server — normalization in particular must happen exactly once per chunk
 * and be persisted with the normalizer that produced it, which a browser
 * cannot be trusted to coordinate across 448 chunks.
 */
export async function prepareChunk(
  userId: string,
  chunkId: string,
  providerId: string,
  voiceId: string,
  deps: { normalizer: TextNormalizer },
): Promise<PrepareResult> {
  const { chunk } = await ownedChunk(userId, chunkId)

  const cached = await hit(chunk, chunkId, providerId, voiceId)
  if (cached) {
    getLogger().log({ level: 'debug', event: 'rendition.cache.hit', chunkId })
    return { cached: true, renditionId: cached.renditionId, durationMs: cached.durationMs }
  }

  // Checked AFTER the cache, so replaying a book already generated costs
  // nothing against the month. Only work that has not been done yet is
  // work the cap is about.
  await assertCanNarrate(userId)

  // The normalizer writes English ("eighteen seventy-nine"), so a voice of
  // another language never goes through it. Nothing is written to the chunk's
  // text columns: they are shared by every voice, and an English voice on the
  // same passage must not be handed this one's.
  if (!speaksEnglish(voiceId)) {
    await db.update(chunks).set({ status: 'normalized' }).where(eq(chunks.id, chunkId))
    return { cached: false, ...normalizePausesWithMap(chunk.rawText) }
  }

  let normalized = chunk.normalizedText
  // Text the rules pass wrote is rewritten by the rules as they are now: the
  // pass is free and deterministic, and a fix to a rule (EMA said "ee, em,
  // uh") must reach a passage normalized before it, not only new ones.
  // Audio already made is untouched - the cache hit above returned first.
  const stale = chunk.normalizerId === 'rules' && deps.normalizer.id === 'rules'
  if (!normalized || stale) {
    await db.update(chunks).set({ status: 'normalizing' }).where(eq(chunks.id, chunkId))
    const result = await deps.normalizer.normalize(chunk.rawText)
    normalized = result.text
    if (result.degraded) {
      // See the server path above: a degraded pass is used for THIS run and
      // deliberately not written, so the stamp never lies and the next run
      // tries again.
      getLogger().log({
        level: 'warn',
        event: 'normalize.chunk.degraded',
        chunkId,
        normalizerId: deps.normalizer.id,
      })
      await db.update(chunks).set({ status: 'normalized' }).where(eq(chunks.id, chunkId))
    } else {
      await db
        .update(chunks)
        .set({
          normalizedText: normalized,
          normalizerId: deps.normalizer.id,
          status: 'normalized',
        })
        .where(eq(chunks.id, chunkId))
      getLogger().log({
        level: 'debug',
        event: 'normalize.chunk.normalized',
        chunkId,
        normalizerId: deps.normalizer.id,
        chars: normalized.length,
      })
    }
  }

  // Deliberately NOT stamped 'synthesizing'. On the browser path the server
  // has finished its half here and nothing server-side ever learns that the
  // browser's half failed - a closed tab, a WASM out-of-memory, or a chunk
  // Kokoro cannot phonemize would strand the chunk at 'synthesizing' with
  // attempts still 0, making bookProgress's failed count structurally zero.
  // 'normalized' is the truth: the text is ready and the audio does not
  // exist yet. storeRendition still sets 'ready' on success and 'failed' on
  // its own errors, so no downstream reader needs the transient state.
  return { cached: false, text: normalized, edits: editsFor(chunk.rawText, normalized) }
}

/**
 * The map from `raw` to `text`, or null when there is none to give. The rules
 * pass is deterministic, so rerunning it and comparing proves the map belongs
 * to exactly this text - whether the text was normalized a moment ago or
 * persisted by an earlier run. Anything else (a Gemini rewrite, or rules text
 * from an older rule set that no longer reproduces) has no exact map.
 */
function editsFor(raw: string, text: string): TextEdit[] | null {
  if (text === raw) return []
  try {
    // Guard: normalization failure must not fail audio generation, only skip timings.
    const mapped = normalizeRulesWithMap(raw)
    return mapped.text === text ? mapped.edits : null
  } catch {
    return null
  }
}

/** A chunk of narration longer than this is a client bug, not a long sentence. */
const MAX_RENDITION_MS = 30 * 60 * 1000

/**
 * Emits the funnel's first_passage_generated when this rendition is the only
 * one this reader has ever had.
 *
 * Asked per fresh rendition rather than left to the sink's once-per-user
 * index alone, because a book is hundreds of renditions and each would
 * otherwise be an insert that does nothing. Two renditions racing for first
 * may both emit; the index keeps one. The audio is already stored, so a
 * failure here is swallowed rather than failing the upload.
 */
async function noteFirstPassage(userId: string, bookId: string, renditionId: string): Promise<void> {
  try {
    const [other] = await db
      .select({ id: audioRenditions.id })
      .from(audioRenditions)
      .innerJoin(chunks, eq(chunks.id, audioRenditions.chunkId))
      .innerJoin(books, eq(books.id, chunks.bookId))
      .where(and(eq(books.userId, userId), ne(audioRenditions.id, renditionId)))
      .limit(1)
    if (!other) getLogger().log(funnel('funnel.first_passage_generated', { userId, bookId }))
  } catch {
    // Counting only.
  }
}

/**
 * The second half of synthesizeChunk: the browser has produced MP3 bytes (or,
 * for a device book, just measured how long they play), and from here the
 * handling is identical to the server-side path — same storage key, same
 * unique constraint, same concurrent-insert recovery, same book un-parking.
 *
 * The duration is reported by the client rather than recomputed. Parsing MP3
 * frame headers to recover a number the client already knows would only
 * defend against a user mislabelling the duration of their own audiobook.
 *
 * Where the bytes are allowed to land is governed by the book's home and, for
 * cloud writes, its live reservation - see lib/storage/home.ts and the Part 3
 * design doc's invariants. lockUserStorage (lib/storage/lock.ts) is the
 * first statement of the transaction and is held across the home/device
 * check, the reservation + staged-sum check, the file write and the row
 * upsert: the write happens INSIDE the locked transaction, after every check
 * passes, because storage keys are deterministic and writing before a
 * refused check would silently overwrite an already-stored file. A crash
 * between the write and the commit leaves an unreferenced file for the
 * nightly sweep (Part 4) to remove - never a row pointing at nothing.
 */
export async function storeRendition(
  userId: string,
  chunkId: string,
  providerId: string,
  voiceId: string,
  // Null for a duration-only report: the bytes stay wherever the browser
  // that made them is holding them (a device book, or a cloud book's
  // passage still on its way through the upload queue).
  mp3: Uint8Array | null,
  reportedDurationMs: number,
  opts: {
    deviceId: string | null
    deviceLabel?: string | null
    /**
     * Word times as the browser posted them (unchecked). Only a
     * duration-only report carries them; a byte upload (mp3 !== null) never
     * does and so never touches what the row already holds.
     */
    timings?: unknown
  },
): Promise<{ renditionId: string; durationMs: number; sizeBytes: number | null; cached: boolean }> {
  const { chunk, bookId } = await ownedChunk(userId, chunkId)

  // Validation runs before the cache check and before any write, and is
  // outside the try/catch below that marks a chunk failed — a malformed
  // upload must never mark a previously-fine chunk as failed.
  if (mp3 !== null) assertMp3(mp3)
  if (
    !Number.isFinite(reportedDurationMs) ||
    reportedDurationMs <= 0 ||
    reportedDurationMs > MAX_RENDITION_MS
  ) {
    throw new RenditionValidationError(`Invalid audio duration: ${reportedDurationMs}ms`)
  }

  // Timing must never fail audio: anything that does not fit this chunk's
  // own text and duration is dropped to null with a warning, and the audio
  // upload carries on. Absent counts as null on purpose - a regenerated voice
  // must not keep the previous audio's word times.
  const timings = validTimings(opts.timings, chunk.rawText.length, reportedDurationMs) ? opts.timings : null
  if (opts.timings != null && timings === null) {
    getLogger().log({ level: 'warn', event: 'rendition.timings.rejected', chunkId })
  }
  // A byte upload says nothing about timings, so it leaves the row's alone.
  const writesTimings = mp3 === null

  // getFileStorage() throws when LOCAL_STORAGE_DIR is unset (I3, final
  // review). Called only from inside the mp3 !== null branch below, where
  // the bytes are actually written - never up here, unconditionally, or a
  // dev server with LOCAL_STORAGE_DIR unset could not accept a duration-only
  // report for a device book, which needs no file storage at all.

  type Outcome = {
    renditionId: string
    durationMs: number
    sizeBytes: number | null
    cached: boolean
    fresh: boolean
  }

  let outcome: Outcome
  try {
    outcome = await db.transaction(async (tx): Promise<Outcome> => {
      await lockUserStorage(tx, userId)

      // The monthly narration cap is metered from this ledger, written in
      // the same transaction as the rendition on every way out of it - a
      // duration-only report, a lost race - so the hours and the audio they
      // measure commit or roll back together. See recordNarration for why a
      // repeat replaces rather than adds.
      //
      // Only a duration-only report (mp3 === null) is narration: the
      // browser runner posts one after every fresh synthesis, device book
      // or cloud book. A byte upload is audio MOVING - moveToCloud and the
      // upload queue send bytes for passages made before this ledger
      // existed, and billing those would charge a free user a month of
      // hours for moving a book they narrated long ago.
      const recordHours = async () => {
        if (mp3 !== null) return
        await recordNarration(tx, userId, chunkId, providerId, voiceId, Math.round(reportedDurationMs))
      }

      const [book] = await tx.select().from(books).where(eq(books.id, bookId)).limit(1)
      if (!book) throw new NotFoundError()
      // A book with no audio yet has no reservation and no device to check
      // against - the first run (or setDeviceHome) chooses.
      if (book.audioHome === null) throw new NoHomeError()

      let reservationId: string | null = null
      let key: string | null = null

      if (mp3 === null) {
        if (book.audioHome === 'device') {
          // Never claim with a null id: that would set audioDeviceId to
          // null, which reads identically to "unclaimed" - the book would
          // look claimable forever, by any device, indefinitely. The route
          // already requires x-device-id on this path; this is the second
          // line of defence for any other caller.
          if (book.audioDeviceId === null && opts.deviceId !== null) {
            // Unclaimed (legacy, or a device book with no write yet): the
            // first browser to write a duration-only row claims it. Never
            // treated as "another device".
            await tx
              .update(books)
              .set({
                audioDeviceId: opts.deviceId,
                audioDeviceLabel: opts.deviceLabel ? opts.deviceLabel.slice(0, 80) : null,
              })
              .where(eq(books.id, bookId))
          } else if (book.audioDeviceId !== null && book.audioDeviceId !== opts.deviceId) {
            throw new WrongDeviceError()
          }
        } else {
          // Cloud home: an in-transit row (bytes still queued for upload) is
          // allowed only from the device holding the book's live
          // reservation - otherwise any browser could null a stored
          // passage's key and strand it.
          const [res] = await tx
            .select()
            .from(storageReservations)
            .where(eq(storageReservations.bookId, bookId))
            .limit(1)
          if (!res) throw new NoReservationError()
          if (res.deviceId !== opts.deviceId) throw new WrongDeviceError()
        }
      } else {
        // Uploads are admitted by a reservation regardless of the book's
        // current home - a move-to-cloud reservation lives on a
        // still-device-home book until the flip.
        const [res] = await tx
          .select()
          .from(storageReservations)
          .where(eq(storageReservations.bookId, bookId))
          .limit(1)
        if (!res) throw new NoReservationError()
        if (res.deviceId !== opts.deviceId) throw new WrongDeviceError()

        const [staged] = await tx
          .select({ n: sql<number>`coalesce(sum(${audioRenditions.sizeBytes}), 0)::bigint` })
          .from(audioRenditions)
          .where(
            and(
              eq(audioRenditions.reservationId, res.id),
              sql`not (
                ${audioRenditions.chunkId} = ${chunkId}
                and ${audioRenditions.providerId} = ${providerId}
                and ${audioRenditions.voiceId} = ${voiceId}
              )`,
            ),
          )
        if (Number(staged?.n ?? 0) + mp3.byteLength > res.bytes) throw new ReservationExceededError()

        reservationId = res.id
        key = renditionKey(chunkId, providerId, voiceId)
        // The write, inside the lock, after every check has passed. Resolved
        // here, not above: this is the one branch that actually has bytes to
        // write (I3).
        await getFileStorage().put(key, mp3, 'audio/mpeg')
        await tx
          .update(storageReservations)
          .set({ expiresAt: new Date(Date.now() + RESERVATION_TTL_MS) })
          .where(eq(storageReservations.id, res.id))
      }

      // An upload always writes; a duration-only report may still be a
      // cache hit against an already-stored rendition.
      if (mp3 === null) {
        const cached = await hit(chunk, chunkId, providerId, voiceId, tx)
        if (cached) {
          await recordHours()
          return { ...cached, fresh: false }
        }
      }

      const sizeBytes = mp3?.byteLength ?? null
      // The insert runs inside its own savepoint (tx.transaction on an
      // already-open tx - drizzle-orm/postgres-js implements this as
      // SAVEPOINT/ROLLBACK TO SAVEPOINT, not a second BEGIN) so a unique-
      // violation there rolls back only the insert, not the whole locked
      // transaction. Without it, Postgres marks the entire transaction
      // aborted the moment the INSERT fails, and the "find the winning row"
      // SELECT right below would fail too, with every check already done
      // and the lock already held for nothing.
      let inserted: { id: string; durationMs: number; sizeBytes: number | null } | null = null
      try {
        inserted = await tx.transaction(async (tx2) => {
          const [row] = await tx2
            .insert(audioRenditions)
            .values({
              chunkId,
              providerId,
              voiceId,
              storageKey: key,
              sizeBytes,
              reservationId,
              durationMs: Math.round(reportedDurationMs),
              wordTimings: timings,
            })
            .returning({
              id: audioRenditions.id,
              durationMs: audioRenditions.durationMs,
              sizeBytes: audioRenditions.sizeBytes,
            })
          return row
        })
      } catch (insertErr) {
        if (!isUniqueViolation(insertErr)) throw insertErr
      }

      if (inserted) {
        await tx
          .update(chunks)
          .set({ status: 'ready', errorMessage: null })
          .where(eq(chunks.id, chunkId))
        await recordHours()
        return {
          renditionId: inserted.id,
          durationMs: inserted.durationMs,
          sizeBytes: inserted.sizeBytes,
          cached: false,
          fresh: true,
        }
      }

      {
        // A concurrent call for this exact (chunk, provider, voice) won the
        // race - or, with a null key, this chunk's OWN earlier row, since
        // hit() no longer short-circuits one. Upsert rather than treat it as
        // a plain cache hit: the duration/key just measured is the current
        // truth, and returning the stale row would leave the timeline
        // describing audio that is gone.
        const winner = await findRendition(chunkId, providerId, voiceId, tx)
        if (!winner) throw new Error('Unique violation on audio_renditions but no matching row found')
        const next = Math.round(reportedDurationMs)
        if (
          winner.durationMs !== next ||
          winner.storageKey !== key ||
          winner.sizeBytes !== sizeBytes ||
          winner.reservationId !== reservationId ||
          (writesTimings && JSON.stringify(winner.wordTimings) !== JSON.stringify(timings))
        ) {
          await tx
            .update(audioRenditions)
            .set({
              durationMs: next,
              storageKey: key,
              sizeBytes,
              reservationId,
              ...(writesTimings ? { wordTimings: timings } : {}),
            })
            .where(eq(audioRenditions.id, winner.id))
        }
        await tx
          .update(chunks)
          .set({ status: 'ready', errorMessage: null })
          .where(eq(chunks.id, chunkId))
        await recordHours()
        return { renditionId: winner.id, durationMs: next, sizeBytes, cached: true, fresh: false }
      }
    })
  } catch (err) {
    // A refusal grounded in system state - no home chosen yet, the wrong
    // device, no reservation, or a run that outgrew its estimate - is not a
    // synthesis failure: the chunk's own text and any prior audio are still
    // fine, only this write was refused. Marking it failed would increment
    // the attempt counter for something the chunk did nothing wrong to
    // cause.
    if (
      err instanceof NoHomeError ||
      err instanceof WrongDeviceError ||
      err instanceof NoReservationError ||
      err instanceof ReservationExceededError
    ) {
      throw err
    }
    await db
      .update(chunks)
      .set({
        status: 'failed',
        attempts: sql`${chunks.attempts} + 1`,
        errorMessage: err instanceof Error ? err.message : String(err),
      })
      .where(eq(chunks.id, chunkId))
    throw err
  }

  await unparkBook(bookId)
  if (outcome.fresh) {
    getLogger().log({
      level: 'info',
      event: 'rendition.stored',
      chunkId,
      durationMs: outcome.durationMs,
      bytes: mp3?.byteLength ?? 0,
    })
    await noteFirstPassage(userId, bookId, outcome.renditionId)
  }
  return {
    renditionId: outcome.renditionId,
    durationMs: outcome.durationMs,
    sizeBytes: outcome.sizeBytes,
    cached: outcome.cached,
  }
}
