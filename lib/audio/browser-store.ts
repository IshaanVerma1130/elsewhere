/**
 * Generated audio held in the listener's own browser.
 *
 * On a browser-storage deployment this is where an audiobook actually lives:
 * the server keeps text, durations and positions - kilobytes per book - and
 * never sees a byte of audio. That removes ~300MB of hosting per book, and it
 * is also the reason a second device shows the book as ungenerated, because
 * from its point of view it is.
 *
 * Keys are compound rather than the server's renditionKey(). That function
 * lives in lib/pipeline/synthesize.ts, which imports `db`, so reusing it here
 * would drag postgres into the browser bundle. IndexedDB takes compound keys
 * natively, so the slug-and-hash form buys nothing on this side.
 */

import type { WordTiming } from '@/lib/read-along/word-timing'

export type HeldRendition = {
  chunkId: string
  bookId: string
  providerId: string
  voiceId: string
  durationMs: number
  /**
   * Word times for the read-along, or null/absent when there are none. An
   * optional field on an unindexed record, so no IndexedDB version bump.
   */
  timings?: WordTiming[] | null
  bytes: Blob
}

/** A passage waiting to reach the server - the browser's upload queue. */
export type OutboxEntry = {
  chunkId: string
  providerId: string
  voiceId: string
  bookId: string
  sizeBytes: number
  queuedAt: number
  /**
   * Carried on the entry itself (M7, final review) so the queue can send a
   * passage without re-reading every held rendition of the book first: the
   * old sendOne called heldRenditions(bookId) - a full scan of the book's
   * bytes - once per entry it sent, turning one drain into O(entries × held)
   * work for a number the enqueuer already has in hand.
   */
  durationMs: number
  /**
   * Which account queued this passage (Part 4 R12d). Two Google accounts in
   * one browser share ONE outbox - IndexedDB is partitioned by origin, not
   * by who is signed in - so without this, signing out of one account and
   * into another could have the upload queue send (or dequeue) a passage
   * that belongs to the FIRST account's book under the SECOND account's
   * session. Optional so pre-existing entries (written before this field
   * existed) still decode; the queue treats a missing userId as "this
   * session's", which is the same shared-browser risk this field closes
   * for every entry written from here on.
   */
  userId?: string
}

export interface BrowserAudioStore {
  put(rendition: HeldRendition): Promise<void>
  get(chunkId: string, providerId: string, voiceId: string): Promise<Blob | null>
  heldChunkIds(bookId: string, providerId: string, voiceId: string): Promise<Set<string>>
  heldBookIds(): Promise<Set<string>>
  deleteBook(bookId: string): Promise<void>
  /** One voice of one book - its held passages and any of them still queued to upload. */
  deleteVoice(bookId: string, providerId: string, voiceId: string): Promise<void>
  usage(): Promise<{ usedBytes: number; quotaBytes: number } | null>
  enqueue(entry: OutboxEntry): Promise<void>
  /**
   * put() and enqueue() in ONE transaction (M5, final review). A cloud
   * book's passage must never be visible in `renditions` without ALSO being
   * in the outbox: the two writes used to be separate transactions, and a
   * tab killed between them left bytes on disk the upload queue would never
   * find - held locally forever, uploaded never.
   */
  putAndEnqueue(rendition: HeldRendition, entry: OutboxEntry): Promise<void>
  outbox(bookId?: string): Promise<OutboxEntry[]>
  dequeue(chunkId: string, providerId: string, voiceId: string): Promise<void>
  heldRenditions(
    bookId: string,
  ): Promise<{ chunkId: string; providerId: string; voiceId: string; sizeBytes: number; durationMs: number }[]>
  /** A stable per-browser id, generated once and kept alongside the audio it names. */
  deviceId(): Promise<string>
  /**
   * I2(a), final review: a run in progress, as a HEARTBEAT in the meta
   * store - not an in-memory flag on the upload queue, which can live in a
   * different tab than the run (whichever tab holds the Web Lock) and gets
   * recreated whenever that changes. Written at run start and refreshed
   * after every passage.
   */
  markRunActive(bookId: string): Promise<void>
  /** Removed in the run's `finally`, on every ending it reaches. */
  clearRunActive(bookId: string): Promise<void>
  /** The heartbeat's timestamp, or null if there is none (never started, or already cleared). */
  runActiveSince(bookId: string): Promise<number | null>
  /**
   * Part 4 I1: a moveToDevice download in progress for this book, the same
   * heartbeat shape as markRunActive/runActiveSince above - set once at the
   * start of moveToDevice and cleared in its `finally`. Two things read it:
   * presence() (I1) reports `{ kind: 'moving' }` instead of 'stale-here'
   * while it is fresh, so nothing offers to free this browser's copy of a
   * cloud book mid-download; the runner (browser-runner.ts) refuses to
   * start a generation run for the same book while it is fresh, so a run
   * cannot write new passages out from under a download that is verifying
   * exactly what this device holds right now.
   */
  markMoving(bookId: string): Promise<void>
  /** Removed in moveToDevice's `finally`, on every ending it reaches. */
  clearMoving(bookId: string): Promise<void>
  /** The marker's timestamp, or null if there is none (never started, or already cleared). */
  movingSince(bookId: string): Promise<number | null>
}

// Not the brand, and never to be renamed with it (see lib/brand.ts): a new
// name opens a new, empty database, and every reader's audio is gone.
const DB_NAME = 'audiobook-audio'
const STORE = 'renditions'
const OUTBOX = 'outbox'
const META = 'meta'
const VERSION = 2

/** Promisify one IDBRequest. Every method below is built from this. */
function req<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

/**
 * Bytes are stored as a Blob, not a Uint8Array: browsers keep Blobs
 * out-of-line and createObjectURL consumes one without copying, which is what
 * keeps a ~300MB working set off the JS heap.
 */
export class IndexedDbAudioStore implements BrowserAudioStore {
  private constructor(private readonly db: IDBDatabase) {}

  static open(name: string = DB_NAME): Promise<IndexedDbAudioStore> {
    return new Promise((resolve, reject) => {
      const open = indexedDB.open(name, VERSION)
      open.onupgradeneeded = (event) => {
        const db = open.result
        // Stores are created conditionally on the version this database is
        // upgrading FROM, never unconditionally: readers' audio lives only
        // here, and re-running the v1 branch on an existing database would
        // throw ("object store already exists") the instant this ships, or
        // - worse, if that were 'put' instead of 'create' - erase it.
        if (event.oldVersion < 1) {
          const store = db.createObjectStore(STORE, {
            keyPath: ['chunkId', 'providerId', 'voiceId'],
          })
          // One index read answers "what does this device already hold for
          // this book and voice" - the question the run loop asks once per
          // run.
          store.createIndex('byBookVoice', ['bookId', 'providerId', 'voiceId'], { unique: false })
          // And one on the book alone, so deleting a book clears every voice
          // of it rather than only the one currently selected.
          store.createIndex('byBook', 'bookId', { unique: false })
        }
        if (event.oldVersion < 2) {
          // Passages waiting to reach the server. Keys only; the bytes stay
          // in `renditions`, so a passage is never stored twice on this
          // device.
          const outbox = db.createObjectStore(OUTBOX, {
            keyPath: ['chunkId', 'providerId', 'voiceId'],
          })
          outbox.createIndex('byBook', 'bookId', { unique: false })
          db.createObjectStore(META)
        }
      }
      open.onsuccess = () => {
        const db = open.result
        // M6, final review: a version bump (a future deploy) elsewhere fires
        // 'versionchange' on every OTHER open connection first, and that
        // connection's onupgradeneeded never runs until every such
        // connection closes. Without this, a tab left open across a deploy
        // holds the database open forever, silently blocking its own next
        // reload (and any other tab's) from ever upgrading.
        db.onversionchange = () => db.close()
        resolve(new IndexedDbAudioStore(db))
      }
      open.onblocked = () => {
        // Another tab is holding an older version open across THIS upgrade.
        // Left alone, `open` simply never fires onsuccess and the caller
        // hangs with no story to tell the reader - this turns that into an
        // error with something a page can show. A distinct class (P5-8, Part
        // 5 controller ruling), not a plain Error: openAudioStore below used
        // to swallow this the same as every other open failure, so a reader
        // with a second tab open saw the PRIVATE-WINDOW copy ("try a normal
        // window, or allow this site to store data") for a problem that
        // copy does not describe and that closing the other tab actually
        // fixes.
        reject(new IndexedDbBlockedError())
      }
      open.onerror = () => reject(open.error)
    })
  }

  private tx(mode: IDBTransactionMode): IDBObjectStore {
    return this.db.transaction(STORE, mode).objectStore(STORE)
  }

  async put(rendition: HeldRendition): Promise<void> {
    // `put`, not `add`: regenerating a chunk replaces it rather than colliding
    // with the key it already occupies.
    await req(this.tx('readwrite').put(rendition))
  }

  async putAndEnqueue(rendition: HeldRendition, entry: OutboxEntry): Promise<void> {
    // ONE transaction over both stores (M5): either both writes land or
    // neither does, so a cloud book's bytes can never sit in `renditions`
    // without also being in the outbox the upload queue reads from.
    const tx = this.db.transaction([STORE, OUTBOX], 'readwrite')
    tx.objectStore(STORE).put(rendition)
    tx.objectStore(OUTBOX).put(entry)
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
      // B, residual review: a transaction can abort without firing
      // 'error' on it (a QuotaExceededError thrown synchronously from
      // put() is the case that matters here - out of disk while writing a
      // cloud book's passage). Without this the promise never settles at
      // all, and the runner's await hangs forever instead of reaching its
      // QuotaExceededError -> 'quota' handling.
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'))
    })
  }

  async get(chunkId: string, providerId: string, voiceId: string): Promise<Blob | null> {
    const row = (await req(this.tx('readonly').get([chunkId, providerId, voiceId]))) as
      | HeldRendition
      | undefined
    return row?.bytes ?? null
  }

  async heldChunkIds(
    bookId: string,
    providerId: string,
    voiceId: string,
  ): Promise<Set<string>> {
    // getAllKeys, not getAll: the caller wants to know WHICH chunks are held,
    // and pulling every Blob to answer that would read the whole book off
    // disk once per run.
    const keys = await req(
      this.tx('readonly')
        .index('byBookVoice')
        .getAllKeys(IDBKeyRange.only([bookId, providerId, voiceId])),
    )
    return new Set(keys.map((key) => (key as IDBValidKey[])[0] as string))
  }

  async heldBookIds(): Promise<Set<string>> {
    // A key cursor over the index, not getAllKeys(): getAllKeys on an INDEX
    // returns primary keys - here the [chunkId, providerId, voiceId] triple -
    // so it cannot answer which books exist. The cursor's own `key` is the
    // index key, which is the bookId, and 'nextunique' visits each distinct
    // one once. It also never reads a value, so this does not pull a single
    // Blob off disk.
    const index = this.tx('readonly').index('byBook')
    return new Promise((resolve, reject) => {
      const out = new Set<string>()
      const cursorRequest = index.openKeyCursor(null, 'nextunique')
      cursorRequest.onsuccess = () => {
        const cursor = cursorRequest.result
        if (!cursor) {
          resolve(out)
          return
        }
        out.add(cursor.key as string)
        cursor.continue()
      }
      cursorRequest.onerror = () => reject(cursorRequest.error)
    })
  }

  async deleteBook(bookId: string): Promise<void> {
    await this.deleteByIndex('byBook', IDBKeyRange.only(bookId))
    // A deleted book must not leave orphaned entries pointing at bytes that
    // no longer exist - the upload loop would otherwise try to read them.
    await this.deleteOutboxForBook(bookId)
  }

  async deleteVoice(bookId: string, providerId: string, voiceId: string): Promise<void> {
    // The index the run loop already reads its held set from, so this
    // removes exactly the chunks the studio counted for the reader.
    await this.deleteByIndex('byBookVoice', IDBKeyRange.only([bookId, providerId, voiceId]))
    // And its queued uploads, as deleteBook does for the whole book: an
    // entry whose bytes are gone is dropped by the queue anyway, but one it
    // has already read is still on its way to the server.
    await this.deleteOutboxForBook(bookId, (key) => key[1] === providerId && key[2] === voiceId)
  }

  /**
   * One transaction for the whole sweep: if any delete fails the
   * transaction aborts and none of them land, rather than leaving a book
   * with an arbitrary half of its audio.
   */
  private async deleteByIndex(index: 'byBook' | 'byBookVoice', range: IDBKeyRange): Promise<void> {
    const store = this.tx('readwrite')
    const keys = await req(store.index(index).getAllKeys(range))
    for (const key of keys) await req(store.delete(key as IDBValidKey))
  }

  /** Same cursor-then-delete pattern as deleteByIndex, on the outbox store. */
  private async deleteOutboxForBook(bookId: string, match: (key: IDBValidKey[]) => boolean = () => true): Promise<void> {
    const store = this.db.transaction(OUTBOX, 'readwrite').objectStore(OUTBOX)
    const keys = await req(store.index('byBook').getAllKeys(IDBKeyRange.only(bookId)))
    for (const key of keys) if (match(key as IDBValidKey[])) await req(store.delete(key as IDBValidKey))
  }

  async usage(): Promise<{ usedBytes: number; quotaBytes: number } | null> {
    if (typeof navigator === 'undefined' || !navigator.storage?.estimate) return null
    try {
      const { usage, quota } = await navigator.storage.estimate()
      if (usage === undefined || quota === undefined) return null
      return { usedBytes: usage, quotaBytes: quota }
    } catch {
      return null
    }
  }

  async enqueue(entry: OutboxEntry): Promise<void> {
    await req(this.db.transaction(OUTBOX, 'readwrite').objectStore(OUTBOX).put(entry))
  }

  async outbox(bookId?: string): Promise<OutboxEntry[]> {
    const store = this.db.transaction(OUTBOX, 'readonly').objectStore(OUTBOX)
    const rows = (await req(bookId ? store.index('byBook').getAll(bookId) : store.getAll())) as OutboxEntry[]
    return rows.sort((a, b) => a.queuedAt - b.queuedAt)
  }

  async dequeue(chunkId: string, providerId: string, voiceId: string): Promise<void> {
    await req(this.db.transaction(OUTBOX, 'readwrite').objectStore(OUTBOX).delete([chunkId, providerId, voiceId]))
  }

  async heldRenditions(bookId: string) {
    const rows = (await req(this.tx('readonly').index('byBook').getAll(bookId))) as HeldRendition[]
    return rows.map((r) => ({
      chunkId: r.chunkId,
      providerId: r.providerId,
      voiceId: r.voiceId,
      sizeBytes: r.bytes.size,
      durationMs: r.durationMs,
    }))
  }

  async deviceId(): Promise<string> {
    // The get and the conditional put must share ONE readwrite transaction.
    // Task 10 calls deviceId() independently from the upload-queue host, the
    // runner, and the home-route caller, all around app start - with two
    // transactions, two concurrent first calls can each read "no id yet" and
    // each mint their own UUID, and the store keeps whichever put landed
    // last. Every other caller then holds a different id than the one the
    // book gets claimed with, and the server answers 409 'wrong-device' in a
    // single browser. IndexedDB serialises overlapping readwrite
    // transactions on the same store, so doing both steps in one transaction
    // makes the second caller observe the first caller's write instead of
    // racing it.
    return new Promise((resolve, reject) => {
      const store = this.db.transaction(META, 'readwrite').objectStore(META)
      const getReq = store.get('deviceId')
      getReq.onsuccess = () => {
        const existing = getReq.result as string | undefined
        if (existing) {
          resolve(existing)
          return
        }
        const id = crypto.randomUUID()
        const putReq = store.put(id, 'deviceId')
        putReq.onsuccess = () => resolve(id)
        putReq.onerror = () => reject(putReq.error)
      }
      getReq.onerror = () => reject(getReq.error)
    })
  }

  /** The meta key a run's heartbeat is kept under (I2a). */
  private static runKey(bookId: string): string {
    return `runActive:${bookId}`
  }

  async markRunActive(bookId: string): Promise<void> {
    await req(
      this.db.transaction(META, 'readwrite').objectStore(META).put(Date.now(), IndexedDbAudioStore.runKey(bookId)),
    )
  }

  async clearRunActive(bookId: string): Promise<void> {
    await req(
      this.db.transaction(META, 'readwrite').objectStore(META).delete(IndexedDbAudioStore.runKey(bookId)),
    )
  }

  async runActiveSince(bookId: string): Promise<number | null> {
    const value = await req(
      this.db.transaction(META, 'readonly').objectStore(META).get(IndexedDbAudioStore.runKey(bookId)),
    )
    return typeof value === 'number' ? value : null
  }

  /** The meta key a moveToDevice download's marker is kept under (I1). */
  private static movingKey(bookId: string): string {
    return `moving:${bookId}`
  }

  async markMoving(bookId: string): Promise<void> {
    await req(
      this.db.transaction(META, 'readwrite').objectStore(META).put(Date.now(), IndexedDbAudioStore.movingKey(bookId)),
    )
  }

  async clearMoving(bookId: string): Promise<void> {
    await req(
      this.db.transaction(META, 'readwrite').objectStore(META).delete(IndexedDbAudioStore.movingKey(bookId)),
    )
  }

  async movingSince(bookId: string): Promise<number | null> {
    const value = await req(
      this.db.transaction(META, 'readonly').objectStore(META).get(IndexedDbAudioStore.movingKey(bookId)),
    )
    return typeof value === 'number' ? value : null
  }
}

/**
 * The same contract backed by a Map, for tests and for any caller that wants
 * a store without a browser. Kept beside the real one deliberately: the two
 * are exercised by the same test suite, so a divergence fails immediately
 * rather than making every test that injects the fake quietly untrue.
 */
export class InMemoryAudioStore implements BrowserAudioStore {
  // A separator that cannot occur in a UUID or a voice id, so distinct
  // triples can never collide on one key.
  private readonly rows = new Map<string, HeldRendition>()
  private readonly outboxRows = new Map<string, OutboxEntry>()
  private readonly runActive = new Map<string, number>()
  private readonly moving = new Map<string, number>()
  private id: string | undefined

  private static key(chunkId: string, providerId: string, voiceId: string): string {
    return [chunkId, providerId, voiceId].join('␟')
  }

  async put(rendition: HeldRendition): Promise<void> {
    this.rows.set(
      InMemoryAudioStore.key(rendition.chunkId, rendition.providerId, rendition.voiceId),
      rendition,
    )
  }

  async putAndEnqueue(rendition: HeldRendition, entry: OutboxEntry): Promise<void> {
    // Both maps, synchronously, within this one async function - nothing
    // else runs on this thread between the two sets, so this is already
    // atomic the way the real IndexedDB transaction is (M5).
    await this.put(rendition)
    await this.enqueue(entry)
  }

  async get(chunkId: string, providerId: string, voiceId: string): Promise<Blob | null> {
    return this.rows.get(InMemoryAudioStore.key(chunkId, providerId, voiceId))?.bytes ?? null
  }

  async heldChunkIds(
    bookId: string,
    providerId: string,
    voiceId: string,
  ): Promise<Set<string>> {
    const out = new Set<string>()
    for (const row of this.rows.values()) {
      if (row.bookId === bookId && row.providerId === providerId && row.voiceId === voiceId) {
        out.add(row.chunkId)
      }
    }
    return out
  }

  async heldBookIds(): Promise<Set<string>> {
    return new Set([...this.rows.values()].map((r) => r.bookId))
  }

  async deleteBook(bookId: string): Promise<void> {
    for (const [key, row] of this.rows) {
      if (row.bookId === bookId) this.rows.delete(key)
    }
    for (const [key, entry] of this.outboxRows) {
      if (entry.bookId === bookId) this.outboxRows.delete(key)
    }
  }

  async deleteVoice(bookId: string, providerId: string, voiceId: string): Promise<void> {
    for (const [key, row] of this.rows) {
      if (row.bookId === bookId && row.providerId === providerId && row.voiceId === voiceId) {
        this.rows.delete(key)
      }
    }
    for (const [key, entry] of this.outboxRows) {
      if (entry.bookId === bookId && entry.providerId === providerId && entry.voiceId === voiceId) {
        this.outboxRows.delete(key)
      }
    }
  }

  async usage(): Promise<{ usedBytes: number; quotaBytes: number } | null> {
    return null
  }

  async enqueue(entry: OutboxEntry): Promise<void> {
    this.outboxRows.set(InMemoryAudioStore.key(entry.chunkId, entry.providerId, entry.voiceId), entry)
  }

  async outbox(bookId?: string): Promise<OutboxEntry[]> {
    const rows = [...this.outboxRows.values()].filter((e) => !bookId || e.bookId === bookId)
    return rows.sort((a, b) => a.queuedAt - b.queuedAt)
  }

  async dequeue(chunkId: string, providerId: string, voiceId: string): Promise<void> {
    this.outboxRows.delete(InMemoryAudioStore.key(chunkId, providerId, voiceId))
  }

  async heldRenditions(bookId: string) {
    return [...this.rows.values()]
      .filter((r) => r.bookId === bookId)
      .map((r) => ({
        chunkId: r.chunkId,
        providerId: r.providerId,
        voiceId: r.voiceId,
        sizeBytes: r.bytes.size,
        durationMs: r.durationMs,
      }))
  }

  async deviceId(): Promise<string> {
    if (!this.id) this.id = crypto.randomUUID()
    return this.id
  }

  async markRunActive(bookId: string): Promise<void> {
    this.runActive.set(bookId, Date.now())
  }

  async clearRunActive(bookId: string): Promise<void> {
    this.runActive.delete(bookId)
  }

  async runActiveSince(bookId: string): Promise<number | null> {
    return this.runActive.get(bookId) ?? null
  }

  async markMoving(bookId: string): Promise<void> {
    this.moving.set(bookId, Date.now())
  }

  async clearMoving(bookId: string): Promise<void> {
    this.moving.delete(bookId)
  }

  async movingSince(bookId: string): Promise<number | null> {
    return this.moving.get(bookId) ?? null
  }
}

/**
 * P5-8 (Part 5 controller ruling): thrown by `IndexedDbAudioStore.open`
 * specifically for `onblocked` - another tab is holding an older version of
 * this database open across a version bump. Its own class so a caller that
 * cares WHY the store would not open (useAudioStore.ts) can tell this apart
 * from every other reason (private window, blocked site data, a genuine
 * IndexedDB failure) that `openAudioStore` below still folds into a plain
 * `null`.
 */
export class IndexedDbBlockedError extends Error {
  constructor() {
    super('Close other tabs of this app to finish updating.')
    this.name = 'IndexedDbBlockedError'
  }
}

/**
 * P5-8: `openAudioStore`'s own logic, but keeping WHY a failed open failed -
 * `blocked` true only for `IndexedDbBlockedError` (another tab holding an
 * older version open). The one caller that has to tell that apart from
 * every other reason (useAudioStore.ts, which is what decides what the
 * reader is told) uses this; every other caller keeps using
 * `openAudioStore` below, unchanged, since none of them show that reason to
 * anyone.
 */
export async function openAudioStoreDetailed(
  name: string = DB_NAME,
): Promise<{ store: BrowserAudioStore | null; blocked: boolean }> {
  if (typeof indexedDB === 'undefined') return { store: null, blocked: false }
  try {
    return { store: await IndexedDbAudioStore.open(name), blocked: false }
  } catch (err) {
    return { store: null, blocked: err instanceof IndexedDbBlockedError }
  }
}

/**
 * Resolves to null instead of throwing when IndexedDB is unavailable.
 *
 * Private windows and blocked site data both present this way. Null lets the
 * caller say so ONCE, before a run starts, rather than discovering it 448
 * times across four hours - which is the difference between a clear message
 * and a book-shaped hole.
 */
export async function openAudioStore(name: string = DB_NAME): Promise<BrowserAudioStore | null> {
  return (await openAudioStoreDetailed(name)).store
}
