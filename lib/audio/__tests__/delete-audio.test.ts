import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { IndexedDbAudioStore } from '../browser-store'
import { UploadQueue } from '../upload-queue'
import { deleteAudio } from '../delete-audio'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('deleteAudio', () => {
  // The regression a delete risks: a cloud book's passages still waiting in
  // this browser's outbox. Left there, the upload queue sends them again
  // under the next reservation, and audio the reader deleted comes back.
  it("leaves nothing of a deleted book's queued uploads for the queue to send", async () => {
    vi.stubGlobal('BroadcastChannel', undefined)
    const store = await IndexedDbAudioStore.open('t-delete-audio')
    for (const chunkId of ['c0', 'c1']) {
      const rendition = {
        chunkId,
        bookId: 'b',
        providerId: 'kokoro',
        voiceId: 'af_heart',
        durationMs: 1000,
        bytes: new Blob([new Uint8Array(100)], { type: 'audio/mpeg' }),
      }
      await store.putAndEnqueue(rendition, { ...rendition, sizeBytes: 100, queuedAt: 0 })
    }
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', fetchMock)

    const outcome = await deleteAudio({ bookId: 'b', home: 'cloud', scope: { kind: 'all' }, store })
    expect(outcome).toEqual({ ok: true })
    expect(String(fetchMock.mock.calls[0][0])).toBe('/api/books/b/audio')

    const send = vi.fn(async () => ({ ok: true as const, sizeBytes: 100 }))
    const queue = new UploadQueue({
      store,
      send: send as never,
      deviceId: (await store.deviceId()),
      report: () => {},
      settle: async () => ({ outcome: 'no-reservation' }),
      sleep: async () => {},
      maxAttempts: 1,
    })
    await queue.drain()
    expect(send).not.toHaveBeenCalled()
    expect(await store.outbox('b')).toEqual([])
  })
})
