import type { BrowserAudioStore, OutboxEntry } from './browser-store'
import type { SendResult } from './transport'

export type TransferEvent = {
  /**
   * M9 (Part 4 final review): 'arrived' is moveToDevice's own completion
   * event - a DOWNLOAD landing on this device - kept distinct from
   * 'settled' (an UPLOAD's reservation clearing) so that nothing which
   * deletes local copies on 'settled' (UploadQueueHost.clearLocalCopiesIfIdle)
   * can ever fire for a book that was just downloaded.
   */
  type: 'start' | 'progress' | 'done' | 'blocked' | 'offline' | 'settled' | 'arrived'
  bookId: string
  chunkId?: string
  loaded?: number
  total?: number
  error?: string
  /**
   * Fix round 1, issue 4 (Task 16B review): set to 'queue' only by
   * `UploadQueueHost`'s own `report` wrapper - never by this module, and
   * never by `lib/audio/moves.ts`'s direct `apply()` calls, which already
   * know their own direction and need no tag. `transferStore.apply()`
   * reads it to tell an upload-queue event (always about an UP transfer)
   * apart from a move's own event, so a straggler queue event can never
   * resurrect a cancelled transfer or clobber a fresh download.
   */
  origin?: 'queue'
}

/** What `POST …/reservation/settle` answered with 409 'incomplete' - see R8. */
export type MissingRendition = { chunkId: string; providerId: string; voiceId: string }

/**
 * The four outcomes settle can leave a book in (R8, controller ruling -
 * this OVERRIDES the brief's three-state `'settled' | 'incomplete' |
 * 'error'` return type). The brief's type could not tell 'no-reservation'
 * apart from a generic 'error', and dropped the `missing` list a 409
 * 'incomplete' carries - both are load-bearing: 'no-reservation' must never
 * be retried in a tight loop the way 'error' is allowed to be, and
 * re-enqueuing after 'incomplete' needs to know WHICH passages to send
 * again.
 */
export type SettleOutcome =
  | { outcome: 'settled' }
  | { outcome: 'incomplete'; missing: MissingRendition[] }
  | { outcome: 'no-reservation' }
  /**
   * The book itself is gone (404) - E, residual review. Distinct from
   * 'error': a deleted book will 404 identically forever, so - like
   * 'no-reservation' - it must stop being retried rather than spin on
   * every future wake().
   */
  | { outcome: 'not-found' }
  | { outcome: 'error' }

export type QueueDeps = {
  store: BrowserAudioStore
  send: (
    entry: OutboxEntry,
    bytes: Blob,
    deviceId: string,
    durationMs: number,
    onProgress: (loaded: number) => void,
    signal: AbortSignal,
  ) => Promise<SendResult>
  settle: (bookId: string) => Promise<SettleOutcome>
  deviceId: string
  /**
   * R12d: whose outbox entries this queue instance is allowed to send,
   * settle for, or dequeue - the signed-in user the host was mounted for.
   * See the filter at the top of drain(). Optional (rather than required)
   * so every existing test that has no reason to care about the two-account
   * case - every one before this ruling - keeps working unmodified: with no
   * userId supplied here, only entries that ALSO carry no userId match,
   * which every entry those tests seed already does.
   */
  userId?: string
  report: (e: TransferEvent) => void
  sleep?: (ms: number) => Promise<void>
  maxAttempts?: number
}

/** A 409 with one of these codes stops every upload and every settle for the whole BOOK - see M9. */
const BLOCKING = new Set(['no-reservation', 'reservation-exceeded', 'no-home', 'wrong-device'])

/**
 * A run's heartbeat (I2a) younger than this counts as "still going". Longer
 * than any real gap between two passages of a healthy run (Kokoro's slowest
 * segment is nowhere near two minutes), short enough that a genuinely dead
 * tab's book is settleable well within the same sitting.
 */
export const RUN_HEARTBEAT_STALE_MS = 120_000

/** 4xx statuses that are not permanent failures: worth retrying with backoff rather than parking. */
const RETRYABLE_4XX = new Set([408, 409, 429])

/** entry -> the compound key it is stored, and tracked as stuck, under. */
function entryKey(entry: Pick<OutboxEntry, 'chunkId' | 'providerId' | 'voiceId'>): string {
  return `${entry.chunkId}␟${entry.providerId}␟${entry.voiceId}`
}

/**
 * Sends passages waiting in this browser's outbox to the server.
 *
 * The rule it keeps: a passage leaves the outbox only when the server has
 * confirmed the same number of bytes. Until then it stays, and the next pass
 * - on app start, on reconnect, on a new passage - sends it again. Sending
 * twice is harmless: the server replaces rather than duplicates.
 */
export class UploadQueue {
  private running = false
  private again = false
  private abort = new AbortController()
  /**
   * Books a 409 'no-reservation' settle has parked (R8, fix round 1), or a
   * BOOK-level blocking failure has stopped (M9: 'reservation-exceeded',
   * 'wrong-device', 'no-home' too) - stop settling AND stop uploading for
   * this book until something outside this drain says otherwise. Unlike a
   * transient failure, which is simply retried on the next wake, these
   * would be retried and refused identically on every wake forever, so
   * parking is what actually stops the retries. Cleared by `resume(bookId)`
   * (called by the runner and Part 4's move flow whenever they add a
   * passage for this book, since that only happens once they believe the
   * problem is fixed).
   */
  private parked = new Set<string>()
  /**
   * Books worth attempting to settle on the NEXT drain pass (I1, final
   * review). The old loop only ever considered books that had outbox
   * entries in the SAME pass (`entries.map(e => e.bookId)`) - a book whose
   * last upload cleared the outbox in an EARLIER pass, or before this queue
   * existed at all (a reload right after the last upload, or a run that
   * ended after the queue had already drained), was never revisited. Added
   * to on `resume()` and `runEnded()`; seeded at host start from the
   * server's own view of this device's reservations (`seedToSettle`).
   * Removed once settle returns a definitive answer ('settled' or
   * 'no-reservation' - both stop being "worth attempting"); left in place
   * for 'incomplete' and 'error', which are retried.
   */
  private toSettle = new Set<string>()
  /**
   * Entries a permanent 4xx has failed three times (I6, final review) - kept
   * in the outbox (nothing here is destructive), but skipped by every later
   * pass so one bad passage cannot stall every other upload behind it.
   * In-memory only: a reload gives a stuck entry a clean slate, which is
   * fine, since the failure that parked it was permanent, not transient -
   * if it is still wrong, three more attempts park it again just as fast.
   */
  private stuck = new Set<string>()
  /** Resolved when the current drain - every `again` pass of it - has finished. See `idle()`. */
  private idleWaiters: (() => void)[] = []
  private readonly sleep: (ms: number) => Promise<void>

  constructor(private readonly deps: QueueDeps) {
    this.sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)))
  }

  /**
   * Un-parks a book and marks it worth settling, then wakes the queue.
   * Called whenever a new passage is enqueued for a book that might be
   * parked (the runner's cloud-enqueue branch, and Part 4's move-to-cloud) -
   * enqueuing only happens because the caller believes this device is
   * entitled to upload again, which is exactly the belief parking was
   * doubting.
   */
  resume(bookId: string): void {
    this.parked.delete(bookId)
    this.toSettle.add(bookId)
    this.wake()
  }

  /**
   * A run for this book just ended (queueSignal.runEnded, I2b) - worth
   * trying to settle now rather than waiting for the next unrelated wake.
   * Run-active itself is tracked as a heartbeat in the store, not here (see
   * `isRunActive` below) - this only ever adds a book to the settle
   * candidate list.
   */
  runEnded(bookId: string): void {
    this.toSettle.add(bookId)
    this.wake()
  }

  /**
   * Seeds the settle candidate list at host start (I1) from books this
   * device holds a live reservation for, per the server's own `GET
   * /api/storage` - the case a heartbeat or an in-memory flag cannot cover
   * on its own, because nothing in THIS browser session ever saw the run
   * that produced the passage end.
   */
  seedToSettle(bookIds: Iterable<string>): void {
    for (const id of bookIds) this.toSettle.add(id)
  }

  /**
   * Resolves once no drain is running - at once if none is. Sign-out waits
   * on this so the settle a just-stopped run triggers (runEnded) reaches
   * the server while the session still exists: posted after it, the
   * settle answers 401 and the book's reservation stays live, refusing
   * every other device's reservation for that book until this one signs
   * back in or the reservation expires.
   */
  idle(): Promise<void> {
    if (!this.running) return Promise.resolve()
    return new Promise((resolve) => this.idleWaiters.push(resolve))
  }

  wake(): void {
    if (this.running) {
      this.again = true
      return
    }
    void this.drain()
  }

  stop(): void {
    this.abort.abort()
    // The timer callback already checks abort.signal.aborted before
    // waking, so this is hygiene, not correctness - but a stopped queue
    // (this tab lost the Web Lock) should not keep timers alive for a
    // wake() it will never act on.
    for (const timer of this.staleWakeTimers.values()) clearTimeout(timer)
    this.staleWakeTimers.clear()
  }

  /** @internal tests only - production callers use wake()/resume()/runEnded(). */
  async drain(): Promise<void> {
    this.running = true
    try {
      do {
        this.again = false
        // R12d: filtered BEFORE anything below ever sees an entry, so a
        // book belonging to another account that happens to share this
        // browser's outbox is never sent, settled for, or dequeued by this
        // session - not merely skipped for one pass. A missing userId
        // (pre-existing entries, written before this field existed) is
        // treated as this session's own, same as the field's own doc
        // comment on OutboxEntry says.
        const entries = (await this.deps.store.outbox()).filter(
          (e) => e.userId === undefined || e.userId === this.deps.userId,
        )
        const blocked = new Set<string>()
        for (const entry of entries) {
          if (this.abort.signal.aborted) return
          if (blocked.has(entry.bookId) || this.parked.has(entry.bookId)) continue
          if (this.stuck.has(entryKey(entry))) continue
          const result = await this.sendOne(entry)
          if (result === 'offline' || result === 'aborted') return
          if (result === 'blocked') blocked.add(entry.bookId)
        }
        // I1: every candidate worth settling, not only books this pass
        // happened to see an entry for.
        const candidates = new Set([...entries.map((e) => e.bookId), ...this.toSettle])
        for (const bookId of candidates) {
          if (this.abort.signal.aborted) return
          if (blocked.has(bookId) || this.parked.has(bookId)) continue
          if (await this.isRunActive(bookId)) continue
          if ((await this.deps.store.outbox(bookId)).length > 0) continue
          const outcome = await this.settleOne(bookId)
          if (outcome === 'settled' || outcome === 'no-reservation' || outcome === 'not-found') {
            this.toSettle.delete(bookId)
          }
        }
      } while (this.again)
    } finally {
      this.running = false
      for (const resolve of this.idleWaiters.splice(0)) resolve()
    }
  }

  /**
   * Pending "the heartbeat will be stale by then" timers (F, residual
   * review), one per book, so a settle skipped only because a run LOOKS
   * still active is not skipped forever. Cleared as each timer fires;
   * de-duplicated so overlapping drain passes for the same book cannot
   * pile up several.
   */
  private staleWakeTimers = new Map<string, ReturnType<typeof setTimeout>>()

  /**
   * Whether a run is still adding passages for this book - checked against
   * the heartbeat in the store (I2a), not an in-memory flag: the run that
   * produced a passage can be in a DIFFERENT tab than this queue (whichever
   * tab holds the Web Lock, which can change), and a queue recreated when
   * that happens must still see an in-progress run. A heartbeat younger
   * than RUN_HEARTBEAT_STALE_MS counts as active; anything older (including
   * none at all) does not, and settling proceeds.
   *
   * A book skipped here for looking active has nothing else guaranteeing
   * it is ever looked at again: if the tab that wrote the heartbeat
   * crashed right after, no further wake() (online, visibility, another
   * book's enqueue) may happen for hours. So this also schedules exactly
   * one wake() for just after the heartbeat WOULD go stale (F) - a
   * genuinely still-running tab keeps refreshing the heartbeat well before
   * then, and that wake() finds the book active again and reschedules.
   */
  private async isRunActive(bookId: string): Promise<boolean> {
    const since = await this.deps.store.runActiveSince(bookId)
    if (since === null) return false
    const remaining = RUN_HEARTBEAT_STALE_MS - (Date.now() - since)
    if (remaining <= 0) return false
    if (!this.staleWakeTimers.has(bookId)) {
      const timer = setTimeout(() => {
        this.staleWakeTimers.delete(bookId)
        if (!this.abort.signal.aborted) this.wake()
      }, remaining + 1000)
      this.staleWakeTimers.set(bookId, timer)
    }
    return true
  }

  /**
   * Applies R8's settle outcomes. Every branch that is not 'settled' or a
   * genuine re-enqueue is a deliberate no-op on local data: 'no-reservation'
   * and 'error' both leave local copies untouched and do not set `again`,
   * so neither loops inside this drain. 'error' waits for the next external
   * wake() (online, visibility, a new enqueue) and is retried there exactly
   * as before; 'no-reservation' additionally parks the book (see the
   * `parked` field) so that next wake does NOT retry it - the failure is
   * not the kind a fresh wake can fix. Returns the outcome so the caller can
   * decide whether this book is still worth keeping in `toSettle`.
   */
  private async settleOne(bookId: string): Promise<SettleOutcome['outcome']> {
    const result = await this.deps.settle(bookId)
    if (result.outcome === 'settled') {
      this.deps.report({ type: 'settled', bookId })
      return result.outcome
    }
    if (result.outcome === 'incomplete') {
      const held = await this.deps.store.heldRenditions(bookId)
      const toRequeue = result.missing.filter((m) =>
        held.some((h) => h.chunkId === m.chunkId && h.providerId === m.providerId && h.voiceId === m.voiceId),
      )
      if (toRequeue.length === 0) {
        // None of what the server is missing is still on this browser -
        // re-enqueuing would loop forever sending nothing. Surface it
        // instead of spinning.
        this.deps.report({ type: 'blocked', bookId, error: 'incomplete' })
        return result.outcome
      }
      for (const m of toRequeue) {
        const h = held.find(
          (x) => x.chunkId === m.chunkId && x.providerId === m.providerId && x.voiceId === m.voiceId,
        )!
        await this.deps.store.enqueue({
          ...m,
          bookId,
          userId: this.deps.userId,
          sizeBytes: h.sizeBytes,
          durationMs: h.durationMs,
          queuedAt: Date.now(),
        })
      }
      this.again = true
      return result.outcome
    }
    if (result.outcome === 'no-reservation') {
      this.parked.add(bookId)
      return result.outcome
    }
    if (result.outcome === 'not-found') {
      // Nothing to park: a deleted book has no reservation to ever become
      // available again, and its own outbox entries (if any survive)
      // already 404 and dequeue themselves individually in sendOne. Just
      // stop asking about it - the caller removes it from `toSettle`.
      return result.outcome
    }
    // 'error': nothing destructive, nothing re-enqueued, nothing looped
    // WITHIN this drain - but, unlike 'no-reservation', not parked either,
    // so the next external wake() tries it again.
    return result.outcome
  }

  private async sendOne(entry: OutboxEntry): Promise<'sent' | 'blocked' | 'offline' | 'aborted' | 'gone' | 'stuck'> {
    const { store, send, deviceId, report } = this.deps
    if (this.abort.signal.aborted) return 'aborted'
    const blob = await store.get(entry.chunkId, entry.providerId, entry.voiceId)
    if (!blob) {
      // The browser dropped the bytes before they left. The passage shows as
      // not generated and the next run makes it again.
      await store.dequeue(entry.chunkId, entry.providerId, entry.voiceId)
      return 'gone'
    }
    report({ type: 'start', bookId: entry.bookId, chunkId: entry.chunkId, total: blob.size })
    const attempts = this.deps.maxAttempts ?? Infinity
    // I6: three attempts is the ceiling for a PERMANENT failure before it
    // parks the entry rather than the whole book; a caller-supplied
    // maxAttempts (tests) can still be lower.
    const permanentCeiling = Math.min(attempts, 3)
    for (let attempt = 0, wait = 1000; attempt < attempts; attempt++, wait = Math.min(wait * 2, 60_000)) {
      if (this.abort.signal.aborted) return 'aborted'
      const result = await send(
        entry,
        blob,
        deviceId,
        entry.durationMs,
        (loaded) => report({ type: 'progress', bookId: entry.bookId, chunkId: entry.chunkId, loaded, total: blob.size }),
        this.abort.signal,
      )
      if (result.ok && result.sizeBytes === blob.size) {
        await store.dequeue(entry.chunkId, entry.providerId, entry.voiceId)
        report({ type: 'done', bookId: entry.bookId, chunkId: entry.chunkId, total: blob.size })
        return 'sent'
      }
      if (!result.ok && result.status === 404) {
        await store.dequeue(entry.chunkId, entry.providerId, entry.voiceId)
        return 'gone'
      }
      if (!result.ok && result.status === 409 && result.error && BLOCKING.has(result.error)) {
        // M9, final review: parked, not just skipped for the rest of THIS
        // pass - the old code only added the book to a per-drain `blocked`
        // set, so the very next wake() (online, visibility, a new enqueue
        // elsewhere) retried the same doomed upload immediately. None of
        // these four reasons is the kind a fresh wake can fix on its own,
        // the same reasoning 'no-reservation' from settle already gets.
        this.parked.add(entry.bookId)
        report({ type: 'blocked', bookId: entry.bookId, error: result.error })
        return 'blocked'
      }
      if (
        !result.ok &&
        result.status >= 400 &&
        result.status < 500 &&
        !RETRYABLE_4XX.has(result.status) &&
        attempt + 1 >= permanentCeiling
      ) {
        // A permanent client error (400/401/403/413/422…) that has now
        // failed three times running: this ENTRY is wrong in a way retrying
        // cannot fix, but nothing says the rest of the outbox is - park only
        // this entry, so the next passage (this book's or another's) is not
        // stuck behind it forever.
        this.stuck.add(entryKey(entry))
        report({ type: 'blocked', bookId: entry.bookId, chunkId: entry.chunkId, error: String(result.status) })
        return 'stuck'
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        report({ type: 'offline', bookId: entry.bookId })
        return 'offline'
      }
      await this.sleep(wait)
    }
    report({ type: 'offline', bookId: entry.bookId })
    return 'offline'
  }
}
