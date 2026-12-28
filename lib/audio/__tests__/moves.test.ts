import 'fake-indexeddb/auto'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { moveToDevice, moveToCloud, cancelMoveToCloud } from '../moves'
import { useTransferStore } from '@/stores/transferStore'
import { IndexedDbAudioStore } from '../browser-store'

describe('moveToCloud', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  // I3: a passage the server already knows about but this browser does not
  // hold cannot be reserved for - the byte estimate a reservation is sized
  // from comes from exactly what this device is about to enqueue, so
  // reserving anyway would claim quota for bytes that never arrive. Checked
  // before the reservation call is ever made. Verified this test fails
  // (the reservation endpoint is hit, throwing "unexpected fetch" inside
  // moveToCloud) when the I3 precheck is removed from moveToCloud.
  it('refuses to reserve when the server has a passage this browser does not hold', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/renditions')) {
        return new Response(
          JSON.stringify({
            home: 'device',
            deviceId: 'laptop',
            reservation: null,
            renditions: [
              { id: 'r1', chunkId: 'c1', providerId: 'kokoro', voiceId: 'af_heart', storageKey: null, sizeBytes: null, durationMs: 1000 },
            ],
          }),
          { status: 200 },
        )
      }
      throw new Error(`unexpected fetch: ${url}`)
    })
    vi.stubGlobal('fetch', fetchMock)

    const outcome = await moveToCloud('book-i3', 'user-1')

    expect(outcome).toEqual({ ok: false, reason: 'incomplete-here', missing: 1 })
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes('/reservation'))).toBe(false)
  })
})

describe('moveToDevice', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  // P5-3 (Part 5 controller ruling): a keyless row - generated on some
  // OTHER device and never uploaded, so the server has no file for it - is
  // silently skipped by the `remote` filter that only downloads rows WITH a
  // storage key. Left unchecked, the move would finish and flip the book to
  // this device missing exactly that passage, with nothing telling the
  // reader so. Refused up front instead, before a single byte downloads.
  //
  // Verified this test fails (a fetch to /api/audio/... happens, and the
  // outcome is `ok: true`) when the P5-3 precheck is removed from
  // moveToDevice.
  it('refuses to download when the server lists a keyless passage this browser does not hold', async () => {
    const calls: string[] = []
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      calls.push(url)
      if (url.endsWith('/renditions')) {
        return new Response(
          JSON.stringify({
            home: 'cloud',
            deviceId: null,
            reservation: null,
            renditions: [
              {
                id: 'r1', chunkId: 'c1', providerId: 'kokoro', voiceId: 'af_heart',
                storageKey: 'renditions/book/c1.mp3', sizeBytes: 100, durationMs: 1000,
              },
              // Never uploaded - generated in a different browser than this
              // one, and this browser holds nothing for it either.
              {
                id: 'r2', chunkId: 'c2', providerId: 'kokoro', voiceId: 'af_heart',
                storageKey: null, sizeBytes: null, durationMs: 1000,
              },
            ],
          }),
          { status: 200 },
        )
      }
      throw new Error(`unexpected fetch: ${url}`)
    })
    vi.stubGlobal('fetch', fetchMock)

    const outcome = await moveToDevice('book-p5-3', () => {})

    expect(outcome).toEqual({ ok: false, reason: 'incomplete-here', missing: 1 })
    expect(calls.some((u) => u.startsWith('/api/audio/'))).toBe(false)
    expect(calls.some((u) => u.endsWith('/home'))).toBe(false)
  })

  // R12e: a downloaded passage whose size does not match the server's
  // record must never reach the point of flipping the book's home - the
  // book has to stay a cloud book (still playable everywhere) rather than
  // being told it is now a device book holding a truncated recording.
  // Retried once first (R12e), and the retry comes back short here too, so
  // the move must fail without ever calling POST …/home.
  //
  // Verified this test fails (POST …/home is called) when the size check
  // after the retry download is removed from moveToDevice.
  it('never POSTs the home change when a downloaded blob still mismatches after one retry', async () => {
    const renditions = {
      renditions: [
        {
          id: 'r1', chunkId: 'c1', providerId: 'kokoro', voiceId: 'af_heart',
          storageKey: 'renditions/book/c1.mp3', sizeBytes: 100, durationMs: 1000,
        },
      ],
    }
    const calls: string[] = []
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      calls.push(url)
      if (url.startsWith('/api/audio/')) {
        // Every download attempt comes back short - 50 of the 100 bytes the
        // server says this passage is.
        return new Response(new Uint8Array(50), { status: 200 })
      }
      if (url.endsWith('/renditions')) {
        return new Response(JSON.stringify(renditions), { status: 200 })
      }
      if (url.endsWith('/home')) {
        return new Response(null, { status: 204 })
      }
      throw new Error(`unexpected fetch: ${url}`)
    })
    vi.stubGlobal('fetch', fetchMock)

    const outcome = await moveToDevice('book-r12e', () => {})

    expect(outcome).toEqual({
      ok: false,
      reason: 'failed',
      message: 'A passage arrived incomplete. Your book is still in the cloud; try again.',
    })
    // Two download attempts - the try and the one retry - and no home flip.
    expect(calls.filter((u) => u.startsWith('/api/audio/'))).toHaveLength(2)
    expect(calls.some((u) => u.endsWith('/home'))).toBe(false)
  })

  // M8 regression: a download fetch that REJECTS (a network drop, the most
  // common real failure) used to escape moveToDevice as a throw after
  // begin() had already set the transfer to 'running', so the Studio's
  // transfer panel read "moving" forever. It must end 'blocked', never
  // reach the home POST, and come back as an ordinary failed outcome.
  //
  // Verified this test fails (the call rejects with the network error) when
  // moveToDevice's catch around the post-begin() body is removed.
  it('ends a move blocked, not running, when a download fetch rejects mid-move', async () => {
    const calls: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      calls.push(url)
      if (url.startsWith('/api/audio/')) throw new TypeError('Failed to fetch')
      if (url.endsWith('/renditions')) {
        return new Response(JSON.stringify({
          home: 'cloud',
          deviceId: null,
          reservation: null,
          renditions: [
            {
              id: 'r1', chunkId: 'c1', providerId: 'kokoro', voiceId: 'af_heart',
              storageKey: 'renditions/book/c1.mp3', sizeBytes: 100, durationMs: 1000,
            },
          ],
        }), { status: 200 })
      }
      throw new Error(`unexpected fetch: ${url}`)
    }))

    const outcome = await moveToDevice('book-m8', () => {})

    expect(outcome).toMatchObject({ ok: false, reason: 'failed' })
    expect(useTransferStore.getState().byBook['book-m8']?.status).toBe('blocked')
    expect(calls.some((u) => u.endsWith('/home'))).toBe(false)
  })
})

describe('cancelMoveToCloud', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  // Fix round 2 (controller ruling): the transfer panel shows an 'up'
  // transfer for a plain Generate-to-cloud run too (transferStore.ts's own
  // doc comment - the queue's first 'start' event creates the entry, there
  // is no begin() call for it the way moveToCloud has one). That run's
  // outbox entries are the ONLY copy of passages not yet on the server -
  // the book is already cloud-home - so Cancel must act ONLY on a real
  // move-to-cloud reservation: no DELETE, nothing dequeued, for anything
  // else. Verified this test fails (a DELETE fires and the entry is gone)
  // when the `reservation.kind !== 'move-to-cloud'` guard is removed.
  it('does nothing to a generate-to-cloud reservation: no DELETE, nothing dequeued', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/renditions')) {
        return new Response(
          JSON.stringify({
            home: 'cloud',
            deviceId: null,
            reservation: { kind: 'generate-to-cloud', deviceId: 'device-x' },
            renditions: [],
          }),
          { status: 200 },
        )
      }
      throw new Error(`unexpected fetch: ${url}`)
    })
    vi.stubGlobal('fetch', fetchMock)

    const store = await IndexedDbAudioStore.open()
    await store.enqueue({
      chunkId: 'c1',
      providerId: 'kokoro',
      voiceId: 'af_heart',
      bookId: 'book-cancel-r2',
      sizeBytes: 100,
      queuedAt: Date.now(),
      durationMs: 1000,
      userId: 'user-1',
    })

    const outcome = await cancelMoveToCloud('book-cancel-r2', 'user-1')

    expect(outcome).toEqual({ ok: false, reason: 'busy', message: "There's no move to cancel." })
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes('/reservation'))).toBe(false)
    expect(await store.outbox('book-cancel-r2')).toHaveLength(1)
  })
})
