import 'fake-indexeddb/auto'
import { describe, it, expect, beforeEach } from 'vitest'
import {
  IndexedDbAudioStore,
  IndexedDbBlockedError,
  InMemoryAudioStore,
  openAudioStore,
  openAudioStoreDetailed,
  type BrowserAudioStore,
  type HeldRendition,
  type OutboxEntry,
} from '../browser-store'

const held = (over: Partial<HeldRendition> & { chunkId: string }): HeldRendition => ({
  bookId: 'b1',
  providerId: 'kokoro',
  voiceId: 'af_heart',
  durationMs: 1000,
  bytes: new Blob([new Uint8Array([1, 2, 3])]),
  ...over,
})

let dbCounter = 0

// Both implementations must behave identically. The in-memory one is what
// every other test in this codebase injects, so any divergence would make
// those tests quietly lie about the real thing.
describe.each([
  ['IndexedDbAudioStore', () => IndexedDbAudioStore.open(`test-${(dbCounter += 1)}`)],
  ['InMemoryAudioStore', async () => new InMemoryAudioStore()],
])('%s', (_name, make) => {
  let store: BrowserAudioStore

  beforeEach(async () => {
    store = await make()
  })

  it('round-trips bytes under a compound key', async () => {
    await store.put(held({ chunkId: 'c1' }))
    const got = await store.get('c1', 'kokoro', 'af_heart')
    expect(got).not.toBeNull()
    expect((await got!.arrayBuffer()).byteLength).toBe(3)
  })

  it('keeps voices separate under the same chunk', async () => {
    await store.put(held({ chunkId: 'c1', voiceId: 'af_heart' }))
    await store.put(held({ chunkId: 'c1', voiceId: 'am_adam' }))
    expect(await store.get('c1', 'kokoro', 'af_heart')).not.toBeNull()
    expect(await store.get('c1', 'kokoro', 'am_adam')).not.toBeNull()
    expect(await store.heldChunkIds('b1', 'kokoro', 'af_heart')).toEqual(new Set(['c1']))
  })

  it('returns null for a chunk it does not hold', async () => {
    expect(await store.get('nope', 'kokoro', 'af_heart')).toBeNull()
  })

  it('lists held chunk ids for one book and voice only', async () => {
    await store.put(held({ chunkId: 'c1' }))
    await store.put(held({ chunkId: 'c2' }))
    await store.put(held({ chunkId: 'c3', bookId: 'b2' }))
    await store.put(held({ chunkId: 'c4', voiceId: 'am_adam' }))
    expect(await store.heldChunkIds('b1', 'kokoro', 'af_heart')).toEqual(new Set(['c1', 'c2']))
  })

  it('returns an empty set for a book it holds nothing for', async () => {
    expect(await store.heldChunkIds('unknown', 'kokoro', 'af_heart')).toEqual(new Set())
  })

  it('overwrites rather than duplicating when a chunk is regenerated', async () => {
    await store.put(held({ chunkId: 'c1', durationMs: 1000 }))
    await store.put(
      held({ chunkId: 'c1', durationMs: 2000, bytes: new Blob([new Uint8Array(9)]) }),
    )
    expect(await store.heldChunkIds('b1', 'kokoro', 'af_heart')).toEqual(new Set(['c1']))
    expect((await (await store.get('c1', 'kokoro', 'af_heart'))!.arrayBuffer()).byteLength).toBe(9)
  })

  it('deletes every voice of a book, and leaves other books alone', async () => {
    await store.put(held({ chunkId: 'c1' }))
    await store.put(held({ chunkId: 'c1', voiceId: 'am_adam' }))
    await store.put(held({ chunkId: 'c9', bookId: 'b2' }))
    await store.deleteBook('b1')
    expect(await store.get('c1', 'kokoro', 'af_heart')).toBeNull()
    expect(await store.get('c1', 'kokoro', 'am_adam')).toBeNull()
    expect(await store.get('c9', 'kokoro', 'af_heart')).not.toBeNull()
  })

  // The studio's callout promises that switching voices keeps what the
  // others made, so clearing one voice must not reach past it - not to a
  // second voice of the same book, and not to the same voice of another.
  it('deletes one voice of one book, and leaves every other voice and book alone', async () => {
    await store.put(held({ chunkId: 'c1' }))
    await store.put(held({ chunkId: 'c2' }))
    await store.put(held({ chunkId: 'c1', voiceId: 'am_adam' }))
    await store.put(held({ chunkId: 'c9', bookId: 'b2' }))
    await store.deleteVoice('b1', 'kokoro', 'af_heart')
    expect(await store.heldChunkIds('b1', 'kokoro', 'af_heart')).toEqual(new Set())
    expect(await store.heldChunkIds('b1', 'kokoro', 'am_adam')).toEqual(new Set(['c1']))
    expect(await store.heldChunkIds('b2', 'kokoro', 'af_heart')).toEqual(new Set(['c9']))
  })

  it('deleting a book it does not hold is not an error', async () => {
    await expect(store.deleteBook('never-existed')).resolves.toBeUndefined()
  })

  it('lists the books it holds anything for', async () => {
    await store.put(held({ chunkId: 'c1' }))
    await store.put(held({ chunkId: 'c1', voiceId: 'am_adam' }))
    await store.put(held({ chunkId: 'c9', bookId: 'b2' }))
    // Deduplicated: two voices of one book are still one book.
    expect(await store.heldBookIds()).toEqual(new Set(['b1', 'b2']))
  })

  it('preserves the exact bytes, not just their length', async () => {
    const bytes = new Uint8Array([0xff, 0xfb, 0x90, 0x00, 0x7f])
    await store.put(held({ chunkId: 'c1', bytes: new Blob([bytes]) }))
    const got = await store.get('c1', 'kokoro', 'af_heart')
    expect(Array.from(new Uint8Array(await got!.arrayBuffer()))).toEqual(Array.from(bytes))
  })

  const outboxEntry = (over: Partial<OutboxEntry> & { chunkId: string }): OutboxEntry => ({
    providerId: 'kokoro',
    voiceId: 'af_heart',
    bookId: 'b1',
    sizeBytes: 100,
    durationMs: 1000,
    queuedAt: 1,
    ...over,
  })

  it('lists queued entries oldest first, optionally filtered to one book', async () => {
    await store.enqueue(outboxEntry({ chunkId: 'c1', queuedAt: 2 }))
    await store.enqueue(outboxEntry({ chunkId: 'c2', queuedAt: 1 }))
    await store.enqueue(outboxEntry({ chunkId: 'c3', bookId: 'b2', queuedAt: 3 }))
    expect((await store.outbox('b1')).map((e) => e.chunkId)).toEqual(['c2', 'c1'])
    expect((await store.outbox()).map((e) => e.chunkId)).toEqual(['c2', 'c1', 'c3'])
  })

  it('removes exactly the dequeued entry, leaving the rest of the outbox alone', async () => {
    await store.enqueue(outboxEntry({ chunkId: 'c1' }))
    await store.enqueue(outboxEntry({ chunkId: 'c1', voiceId: 'am_adam' }))
    await store.dequeue('c1', 'kokoro', 'af_heart')
    expect((await store.outbox('b1')).map((e) => `${e.chunkId}:${e.voiceId}`)).toEqual(['c1:am_adam'])
  })

  it('deleting a book clears its outbox entries too', async () => {
    await store.enqueue(outboxEntry({ chunkId: 'c1' }))
    await store.enqueue(outboxEntry({ chunkId: 'c9', bookId: 'b2' }))
    await store.deleteBook('b1')
    expect(await store.outbox('b1')).toEqual([])
    expect(await store.outbox('b2')).toEqual([outboxEntry({ chunkId: 'c9', bookId: 'b2' })])
  })

  it('reports held renditions for a book as sizes and durations, not raw bytes', async () => {
    await store.put(held({ chunkId: 'c1', durationMs: 1500 }))
    const rows = await store.heldRenditions('b1')
    expect(rows).toEqual([
      { chunkId: 'c1', providerId: 'kokoro', voiceId: 'af_heart', sizeBytes: 3, durationMs: 1500 },
    ])
  })
})

describe('device id', () => {
  // Clearing the site's data must take the device id with the audio: that is
  // how the app tells "this browser was cleared" from "still holds it".
  it('keeps one device id per database, and a fresh database gets a new one', async () => {
    const a = await IndexedDbAudioStore.open('t-device-1')
    expect(await a.deviceId()).toBe(await a.deviceId())
    const b = await IndexedDbAudioStore.open('t-device-2')
    expect(await b.deviceId()).not.toBe(await a.deviceId())
  })

  // Task 10 calls deviceId() independently from the upload-queue host, the
  // runner, and the home-route caller, all around app start. Two concurrent
  // first calls on a fresh database must not each mint their own UUID - if
  // they did, one caller would hold a different id than the book gets
  // claimed with, and the server would answer 409 'wrong-device' in a
  // single browser.
  it('gives concurrent first calls on a fresh database the same device id', async () => {
    const store = await IndexedDbAudioStore.open(`t-device-concurrent-${(dbCounter += 1)}`)
    const [first, second] = await Promise.all([store.deviceId(), store.deviceId()])
    expect(first).toBe(second)
  })
})

describe('v1 to v2 upgrade', () => {
  // Readers' audio lives only in IndexedDB - it cannot be re-downloaded from
  // the server. A v1 database opened after this change must keep every
  // rendition it already held, not just gain the new outbox/meta stores.
  it('keeps existing v1 renditions intact after upgrading to v2', async () => {
    const name = `t-upgrade-${(dbCounter += 1)}`

    // Build a v1 database directly, bypassing IndexedDbAudioStore entirely,
    // so this test does not depend on the current (v2) open() implementation.
    await new Promise<void>((resolve, reject) => {
      const open = indexedDB.open(name, 1)
      open.onupgradeneeded = () => {
        const store = open.result.createObjectStore('renditions', {
          keyPath: ['chunkId', 'providerId', 'voiceId'],
        })
        store.createIndex('byBookVoice', ['bookId', 'providerId', 'voiceId'], { unique: false })
        store.createIndex('byBook', 'bookId', { unique: false })
      }
      open.onsuccess = () => {
        const db = open.result
        const tx = db.transaction('renditions', 'readwrite')
        tx.objectStore('renditions').put(held({ chunkId: 'c1' }))
        tx.oncomplete = () => {
          db.close()
          resolve()
        }
        tx.onerror = () => reject(tx.error)
      }
      open.onerror = () => reject(open.error)
    })

    const store = await IndexedDbAudioStore.open(name)
    const got = await store.get('c1', 'kokoro', 'af_heart')
    expect(got).not.toBeNull()
    expect((await got!.arrayBuffer()).byteLength).toBe(3)
  })
})

describe('openAudioStore', () => {
  it('resolves to null when IndexedDB is unavailable', async () => {
    // Private windows and blocked site data both present this way. Returning
    // null rather than throwing is what lets the caller surface it ONCE,
    // before a run starts, instead of discovering it 448 times over four
    // hours.
    const original = globalThis.indexedDB
    try {
      // @ts-expect-error deliberately removing the global for this test
      delete globalThis.indexedDB
      expect(await openAudioStore('unavailable')).toBeNull()
    } finally {
      globalThis.indexedDB = original
    }
  })

  it('resolves to a working store when IndexedDB is present', async () => {
    const store = await openAudioStore(`open-${(dbCounter += 1)}`)
    expect(store).not.toBeNull()
    await store!.put(held({ chunkId: 'c1' }))
    expect(await store!.get('c1', 'kokoro', 'af_heart')).not.toBeNull()
  })
})

describe('openAudioStoreDetailed', () => {
  // P5-1/P5-8 (Part 5 controller ruling): `openAudioStore` folds every open
  // failure into a plain `null` - fine for every caller except the one that
  // decides what the reader is told (useAudioStore.ts), which must not show
  // the PRIVATE-WINDOW copy ("try a normal window...") for a reader who
  // simply has a second tab of this app open on an older version, where
  // that copy is false and closing the other tab is the actual fix.
  //
  // A real v1 connection is left OPEN (never closed) while a v2 open is
  // requested against the same name - the one situation IndexedDB itself
  // fires `onblocked` for, so this proves the real event reaches
  // `openAudioStoreDetailed` as `blocked: true`, not a mock standing in for
  // it. Verified this test fails (blocked: false) when `onblocked` no
  // longer rejects with `IndexedDbBlockedError` in browser-store.ts.
  it('reports blocked, not merely unavailable, when another tab holds an older version open', async () => {
    const name = `blocked-${(dbCounter += 1)}`
    const v1 = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open(name, 1)
      open.onupgradeneeded = () => {
        open.result.createObjectStore('renditions', { keyPath: ['chunkId', 'providerId', 'voiceId'] })
      }
      open.onsuccess = () => resolve(open.result)
      open.onerror = () => reject(open.error)
    })

    try {
      const result = await openAudioStoreDetailed(name)
      expect(result.store).toBeNull()
      expect(result.blocked).toBe(true)
    } finally {
      v1.close()
    }
  })

  it('exposes the blocking condition as IndexedDbBlockedError from IndexedDbAudioStore.open itself', async () => {
    const name = `blocked-open-${(dbCounter += 1)}`
    const v1 = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open(name, 1)
      open.onupgradeneeded = () => {
        open.result.createObjectStore('renditions', { keyPath: ['chunkId', 'providerId', 'voiceId'] })
      }
      open.onsuccess = () => resolve(open.result)
      open.onerror = () => reject(open.error)
    })

    try {
      await expect(IndexedDbAudioStore.open(name)).rejects.toBeInstanceOf(IndexedDbBlockedError)
    } finally {
      v1.close()
    }
  })
})
