import 'fake-indexeddb/auto'
import { describe, it, expect, vi } from 'vitest'
import { IndexedDbAudioStore } from '../browser-store'
import { UploadQueue, type SettleOutcome, type TransferEvent } from '../upload-queue'

async function seed(store: IndexedDbAudioStore, n: number) {
  for (let i = 0; i < n; i++) {
    const r = {
      chunkId: `c${i}`,
      bookId: 'b',
      providerId: 'kokoro',
      voiceId: 'af_heart',
      durationMs: 1000,
      bytes: new Blob([new Uint8Array(100)], { type: 'audio/mpeg' }),
    }
    await store.put(r)
    await store.enqueue({
      chunkId: r.chunkId, bookId: 'b', providerId: 'kokoro', voiceId: 'af_heart',
      sizeBytes: 100, durationMs: 1000, queuedAt: i,
    })
  }
}

describe('UploadQueue', () => {
  // Generation finished on the laptop, then the network dropped halfway
  // through the upload. Nothing may be lost, nothing sent twice needlessly,
  // and the passages that were confirmed must not be sent again.
  it('resumes after an interruption and sends only what was not confirmed', async () => {
    const store = await IndexedDbAudioStore.open('t-queue-1')
    await seed(store, 4)
    const sent: string[] = []
    let failFrom = 2
    const send = async (entry: { chunkId: string }) => {
      if (sent.length >= failFrom) return { ok: false as const, status: 0 } // connection lost
      sent.push(entry.chunkId)
      return { ok: true as const, sizeBytes: 100 }
    }
    const settled: string[] = []
    const q = new UploadQueue({
      store,
      send: send as never,
      deviceId: 'laptop',
      report: () => {},
      settle: async (b) => {
        settled.push(b)
        return { outcome: 'settled' }
      },
      sleep: async () => {},
      maxAttempts: 1,
    })
    await q.drain()
    expect(sent).toEqual(['c0', 'c1'])
    expect((await store.outbox('b')).map((e) => e.chunkId)).toEqual(['c2', 'c3'])
    expect(settled).toEqual([])

    failFrom = Infinity // the connection is back
    await q.drain()
    expect(sent).toEqual(['c0', 'c1', 'c2', 'c3'])
    expect(await store.outbox('b')).toEqual([])
    expect(settled).toEqual(['b'])
  })

  // R8's safety property: a 409 'no-reservation' from settle must never
  // report the book as settled (the signal a future consumer - Part 4's
  // local-delete - would use to decide it's safe to erase this browser's
  // only copy of audio that was never actually confirmed anywhere else),
  // must not loop within a drain, and must PARK the book: no further
  // settle attempts and no further uploads for it until something
  // explicitly resumes it (fix round 1 - a plain 'error' retries on the
  // next wake; 'no-reservation' would fail identically forever, so parking
  // it is what actually stops the retries the first version of this test
  // only asserted "did not loop within this drain" for).
  it('parks a book on a 409 no-reservation: no settled event, no loop, no upload until resumed', async () => {
    const store = await IndexedDbAudioStore.open('t-queue-2')
    await seed(store, 2) // both c0 and c1 land in the outbox

    let settleCalls = 0
    const sent: string[] = []
    const events: TransferEvent[] = []
    const q = new UploadQueue({
      store,
      // Every send succeeds, so both entries clear the outbox in this same
      // pass and the queue moves on to settle 'b' - the branch under test.
      send: async (entry: { chunkId: string }) => {
        sent.push(entry.chunkId)
        return { ok: true, sizeBytes: 100 }
      },
      deviceId: 'laptop',
      report: (e) => events.push(e),
      settle: async (): Promise<SettleOutcome> => {
        settleCalls += 1
        return { outcome: 'no-reservation' }
      },
      sleep: async () => {},
    })

    await q.drain()

    expect(settleCalls).toBe(1) // did not loop within this drain
    expect(sent).toEqual(['c0', 'c1'])
    expect(await store.outbox('b')).toEqual([])
    expect(await store.get('c0', 'kokoro', 'af_heart')).not.toBeNull()
    expect(await store.get('c1', 'kokoro', 'af_heart')).not.toBeNull()
    // The real guard: a mutation that treats 'no-reservation' like
    // 'settled' (a plausible copy-paste of the outcome check - settleOne
    // never deletes anything itself, that arrives in Part 4) would be
    // invisible to the assertions above, since nothing here calls report()
    // to check against otherwise.
    expect(events.filter((e) => e.type === 'settled')).toEqual([])

    // A new passage lands for the same book while it is still parked - it
    // must not be uploaded, and settle must not be re-attempted, until
    // something explicitly resumes the book.
    await store.put({
      chunkId: 'c2', bookId: 'b', providerId: 'kokoro', voiceId: 'af_heart',
      durationMs: 1000, bytes: new Blob([new Uint8Array(100)], { type: 'audio/mpeg' }),
    })
    await store.enqueue({
      chunkId: 'c2', bookId: 'b', providerId: 'kokoro', voiceId: 'af_heart',
      sizeBytes: 100, durationMs: 1000, queuedAt: 99,
    })

    await q.drain()
    expect(settleCalls).toBe(1) // still parked: no second settle attempt
    expect(sent).toEqual(['c0', 'c1']) // c2 was not sent either
    expect((await store.outbox('b')).map((e) => e.chunkId)).toEqual(['c2'])

    // Resuming - what the runner calls whenever it adds a passage it
    // believes the reservation is good for again - un-parks it. `resume`
    // wakes the queue the same fire-and-forget way `wake()` always has
    // (production callers never await it either), so the assertion below
    // polls rather than racing a second explicit `drain()` against the one
    // `resume` already started - calling `drain()` directly here, the way
    // the rest of this file does, would run two overlapping passes at once
    // and send c2 twice.
    q.resume('b')
    await vi.waitFor(() => expect(settleCalls).toBe(2))
    expect(sent).toEqual(['c0', 'c1', 'c2'])
  })

  // I1 (final review): the old drain() only ever attempted to settle books
  // it saw an outbox ENTRY for in the SAME pass. A book whose last upload
  // cleared the outbox in an earlier pass - or a run that ends after this
  // queue's host has already drained, or after a reload - had nothing left
  // in the outbox for any future pass to notice, so it was never settled at
  // all. runEnded() (what queueSignal forwards a run's `finally` into) is
  // now what makes such a book a settle candidate again.
  //
  // Verified this test fails (settled stays []) when drain()'s settle loop
  // is reverted to iterate only `entries.map(e => e.bookId)`.
  it('settles a book whose upload finished in an earlier pass, once its run ends', async () => {
    const store = await IndexedDbAudioStore.open('t-queue-3')
    // No outbox entry for 'b' at all - the upload already landed and the
    // outbox already cleared, before this queue instance existed.
    const settled: string[] = []
    const q = new UploadQueue({
      store,
      send: async () => ({ ok: true as const, sizeBytes: 100 }),
      deviceId: 'laptop',
      report: () => {},
      settle: async (b) => {
        settled.push(b)
        return { outcome: 'settled' }
      },
      sleep: async () => {},
    })

    q.runEnded('b')
    await vi.waitFor(() => expect(settled).toEqual(['b']))
  })

  // I6 (final review): a permanent 4xx (here, 400 - a malformed upload
  // nothing will fix by retrying) must not stall every other upload behind
  // it. After three attempts it parks only THAT entry; a different book's
  // passage queued right after it still uploads and settles in the same
  // pass, and a second drain does not retry the parked entry again.
  //
  // Verified this test fails (book 'good' never settles, attemptsFor['c0']
  // grows without bound) when the permanent-failure check in sendOne is
  // removed and every non-2xx result falls through to the retry/backoff
  // path instead.
  it('parks a permanently-failing entry after 3 attempts without stalling another book', async () => {
    const store = await IndexedDbAudioStore.open('t-queue-4')
    const bytes = () => new Blob([new Uint8Array(100)], { type: 'audio/mpeg' })
    await store.put({ chunkId: 'c0', bookId: 'bad', providerId: 'kokoro', voiceId: 'af_heart', durationMs: 1000, bytes: bytes() })
    await store.enqueue({ chunkId: 'c0', bookId: 'bad', providerId: 'kokoro', voiceId: 'af_heart', sizeBytes: 100, durationMs: 1000, queuedAt: 0 })
    await store.put({ chunkId: 'c1', bookId: 'good', providerId: 'kokoro', voiceId: 'af_heart', durationMs: 1000, bytes: bytes() })
    await store.enqueue({ chunkId: 'c1', bookId: 'good', providerId: 'kokoro', voiceId: 'af_heart', sizeBytes: 100, durationMs: 1000, queuedAt: 1 })

    const attemptsFor: Record<string, number> = {}
    const events: TransferEvent[] = []
    const send = async (entry: { chunkId: string; bookId: string }) => {
      if (entry.bookId === 'bad') {
        attemptsFor[entry.chunkId] = (attemptsFor[entry.chunkId] ?? 0) + 1
        return { ok: false as const, status: 400, error: 'invalid' }
      }
      return { ok: true as const, sizeBytes: 100 }
    }
    const q = new UploadQueue({
      store,
      send: send as never,
      deviceId: 'laptop',
      report: (e) => events.push(e),
      settle: async () => ({ outcome: 'settled' }) as const,
      sleep: async () => {},
    })

    await q.drain()

    expect(attemptsFor['c0']).toBe(3)
    // Kept, not deleted: nothing about a permanent per-entry failure is
    // destructive to what this browser holds.
    expect((await store.outbox('bad')).map((e) => e.chunkId)).toEqual(['c0'])
    // The other book, queued right behind it, was not stalled.
    expect(await store.outbox('good')).toEqual([])
    expect(events.filter((e) => e.type === 'settled').map((e) => e.bookId)).toEqual(['good'])

    // A second pass must not retry the stuck entry again.
    await q.drain()
    expect(attemptsFor['c0']).toBe(3)
  })

  // R12d: two Google accounts signed into one browser, one after another,
  // share ONE outbox - IndexedDB is partitioned by origin, not by session.
  // A queue built for 'u1' must never send, settle for, or dequeue a
  // passage that belongs to a DIFFERENT account's book, even though both
  // sit in the same physical outbox store.
  //
  // Verified this test fails (both books sent and settled) when the
  // userId filter at the top of drain() is removed.
  it("never sends, settles, or dequeues another user's outbox entry", async () => {
    const store = await IndexedDbAudioStore.open('t-queue-5')
    const bytes = () => new Blob([new Uint8Array(100)], { type: 'audio/mpeg' })
    await store.put({ chunkId: 'c0', bookId: 'mine', providerId: 'kokoro', voiceId: 'af_heart', durationMs: 1000, bytes: bytes() })
    await store.enqueue({
      chunkId: 'c0', bookId: 'mine', providerId: 'kokoro', voiceId: 'af_heart',
      sizeBytes: 100, durationMs: 1000, queuedAt: 0, userId: 'u1',
    })
    await store.put({ chunkId: 'c1', bookId: 'theirs', providerId: 'kokoro', voiceId: 'af_heart', durationMs: 1000, bytes: bytes() })
    await store.enqueue({
      chunkId: 'c1', bookId: 'theirs', providerId: 'kokoro', voiceId: 'af_heart',
      sizeBytes: 100, durationMs: 1000, queuedAt: 1, userId: 'u2',
    })

    const sent: string[] = []
    const settledBooks: string[] = []
    const q = new UploadQueue({
      store,
      send: async (entry: { chunkId: string }) => {
        sent.push(entry.chunkId)
        return { ok: true as const, sizeBytes: 100 }
      },
      deviceId: 'laptop',
      userId: 'u1',
      report: () => {},
      settle: async (b) => {
        settledBooks.push(b)
        return { outcome: 'settled' } as const
      },
      sleep: async () => {},
    })

    await q.drain()

    expect(sent).toEqual(['c0']) // only this session's own passage was sent
    expect(settledBooks).toEqual(['mine']) // and only its book was settled
    expect(await store.outbox('mine')).toEqual([]) // sent, then dequeued
    // The other account's entry is untouched - not sent, not dequeued.
    expect((await store.outbox('theirs')).map((e) => e.chunkId)).toEqual(['c1'])
  })
})
