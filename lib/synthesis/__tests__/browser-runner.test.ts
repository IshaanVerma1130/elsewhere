import { describe, it, expect, vi } from 'vitest'
import { synthesizeBookInBrowser } from '../browser-runner'
import type { RunnerEvent } from '../runner'
import type { TtsProvider } from '@/lib/adapters/tts/types'
import { InMemoryAudioStore } from '@/lib/audio/browser-store'
import * as queueSignal from '@/lib/audio/queue-signal'
import { normalizeRulesWithMap } from '@/lib/adapters/normalizer/mapped-text'

// I2(b): the runner nudges the queue through queueSignal (resume,
// runEnded), never uploadQueue() directly - queueSignal is what crosses
// tabs. Mocked module-wide so every existing test - none of which cares
// about the queue - takes a no-op vi.fn() unchanged; the one test below
// that DOES care asserts against the spy directly. Run-active itself is
// NOT part of this mock: it is a real heartbeat written to the (real,
// in-memory) store, asserted against the store itself below.
vi.mock('@/lib/audio/queue-signal', () => ({ resume: vi.fn(), runEnded: vi.fn(), wake: vi.fn() }))

function provider(overrides: Partial<TtsProvider> = {}): TtsProvider {
  return {
    id: 'kokoro',
    runsIn: 'browser',
    canPersist: true,
    limits: { maxChars: 4500, rpm: null },
    voices: async () => [],
    synthesize: async () => ({ pcm: new Int16Array(2400), sampleRate: 24000 }),
    ...overrides,
  }
}

const prepared = (text = 'Hello there.') => ({
  ok: true,
  status: 200,
  json: async () => ({ cached: false, text }),
})
const cachedHit = { ok: true, status: 200, json: async () => ({ cached: true }) }
const stored = { ok: true, status: 200, json: async () => ({ cached: false }) }
const failed = (status = 500, error = 'boom') => ({
  ok: false,
  status,
  json: async () => ({ error }),
})
// R6: every run with a local sink now opens with `POST .../home`. 204 means
// this device is (or becomes) the book's device home - the every-test-but-
// one case below, since only one test cares about a different answer.
const homeOk = { ok: true, status: 204 }

function fetchScript(...responses: unknown[]) {
  const impl = vi.fn()
  for (const r of responses) impl.mockResolvedValueOnce(r)
  impl.mockResolvedValue(stored)
  return impl as unknown as typeof fetch
}

const events = () => {
  const seen: RunnerEvent[] = []
  return { seen, onEvent: (e: RunnerEvent) => seen.push(e) }
}

// M3, final review: `local` is no longer optional (every deployment keeps
// browser-storage audio now, device or cloud - R5), so every call below
// supplies one, and every call makes the R6 home check its first fetch.
const local = (store: InMemoryAudioStore, onStored?: (id: string) => void) => ({
  store, bookId: 'b1', onStored,
})

describe('synthesizeBookInBrowser', () => {
  it('prepares, synthesizes and uploads each chunk in order', async () => {
    const fetchImpl = fetchScript(homeOk, prepared(), stored, prepared(), stored)
    const { seen, onEvent } = events()
    await synthesizeBookInBrowser({
      chunkIds: ['a', 'b'], voiceId: 'af_heart', provider: provider(), onEvent, fetchImpl,
      local: local(new InMemoryAudioStore()),
    })
    const urls = (fetchImpl as ReturnType<typeof vi.fn>).mock.calls.map((c) => String(c[0]))
    expect(urls[0]).toContain('/home')
    expect(urls[1]).toBe('/api/chunks/a/prepare')
    expect(urls[2]).toContain('/api/chunks/a/rendition')
    expect(urls[3]).toBe('/api/chunks/b/prepare')
    expect(seen.at(-1)).toEqual({ type: 'done' })
  })

  it('skips synthesis entirely for an already-cached chunk', async () => {
    const synthesize = vi.fn(async () => ({ pcm: new Int16Array(10), sampleRate: 24000 }))
    const fetchImpl = fetchScript(homeOk, cachedHit)
    const { seen, onEvent } = events()
    await synthesizeBookInBrowser({
      chunkIds: ['a'], voiceId: 'af_heart', provider: provider({ synthesize }), onEvent, fetchImpl,
      local: local(new InMemoryAudioStore()),
    })
    expect(synthesize).not.toHaveBeenCalled()
    expect((fetchImpl as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(2)
    expect(seen).toContainEqual({ type: 'progress', done: 1, total: 1, made: 0 })
  })

  it('passes the abort signal through the home check, prepare and upload fetches', async () => {
    // Deliberately isolated from the cancelled-mid-flight scenario below: that
    // test's mock aborts and throws before its own assertion runs, so once the
    // catch block sees signal.aborted it reports 'aborted' and returns without
    // ever looking at *why* the promise rejected. A signal-less fetch call
    // would still make that test pass. This test only ever sees a normal
    // resolved response, so nothing masks the assertion.
    const controller = new AbortController()
    const fetchImpl = fetchScript(homeOk, prepared(), stored)
    const { onEvent } = events()
    await synthesizeBookInBrowser({
      chunkIds: ['a'], voiceId: 'af_heart', provider: provider(), onEvent,
      signal: controller.signal, fetchImpl, local: local(new InMemoryAudioStore()),
    })
    const calls = (fetchImpl as ReturnType<typeof vi.fn>).mock.calls
    expect((calls[0][1] as RequestInit).signal).toBe(controller.signal)
    expect((calls[1][1] as RequestInit).signal).toBe(controller.signal)
    expect((calls[2][1] as RequestInit).signal).toBe(controller.signal)
  })

  it('reports a failed chunk and continues with the rest', async () => {
    const fetchImpl = fetchScript(homeOk, failed(500, 'prepare exploded'), prepared(), stored)
    const { seen, onEvent } = events()
    await synthesizeBookInBrowser({
      chunkIds: ['a', 'b'], voiceId: 'af_heart', provider: provider(), onEvent, fetchImpl,
      local: local(new InMemoryAudioStore()),
    })
    expect(seen).toContainEqual({ type: 'error', message: 'prepare exploded' })
    expect(seen.at(-1)).toEqual({ type: 'done' })
  })

  it('surfaces a synthesis failure as an error event rather than throwing', async () => {
    const fetchImpl = fetchScript(homeOk, prepared())
    const { seen, onEvent } = events()
    await synthesizeBookInBrowser({
      chunkIds: ['a'],
      voiceId: 'af_heart',
      provider: provider({
        synthesize: async () => {
          throw new Error('onnx exploded')
        },
      }),
      onEvent,
      fetchImpl,
      local: local(new InMemoryAudioStore()),
    })
    expect(seen.some((e) => e.type === 'error' && /onnx exploded/.test(e.message))).toBe(true)
  })

  it('stops after five consecutive failures', async () => {
    const fetchImpl = fetchScript(homeOk, ...Array.from({ length: 10 }, () => failed()))
    const { seen, onEvent } = events()
    await synthesizeBookInBrowser({
      chunkIds: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'],
      voiceId: 'af_heart', provider: provider(), onEvent, fetchImpl,
      local: local(new InMemoryAudioStore()),
    })
    // 1 home check + 5 failed prepares.
    expect((fetchImpl as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(6)
    expect(seen.at(-1)).toEqual({ type: 'stalled', failures: 5 })
  })

  it('resets the failure counter after a success', async () => {
    const fetchImpl = fetchScript(
      homeOk,
      failed(), failed(), failed(), failed(),
      prepared(), stored,
      failed(), failed(), failed(), failed(),
    )
    const { seen, onEvent } = events()
    await synthesizeBookInBrowser({
      chunkIds: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'],
      voiceId: 'af_heart', provider: provider(), onEvent, fetchImpl,
      local: local(new InMemoryAudioStore()),
    })
    expect(seen.at(-1)).toEqual({ type: 'done' })
  })

  it('stops immediately on a 429', async () => {
    const fetchImpl = fetchScript(homeOk, failed(429, 'quota'))
    const { seen, onEvent } = events()
    await synthesizeBookInBrowser({
      chunkIds: ['a', 'b', 'c'], voiceId: 'af_heart', provider: provider(), onEvent, fetchImpl,
      local: local(new InMemoryAudioStore()),
    })
    expect((fetchImpl as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(2)
    expect(seen.at(-1)).toEqual({ type: 'quota' })
  })

  it('stops without waiting for a synthesize that never returns', async () => {
    // Not a hypothetical: Kokoro's WebGPU path acquires a working adapter in
    // Safari 26, loads the model, and then never resolves generate(). The
    // runner used to park inside that await forever, so it never reached the
    // between-chunk abort check and Stop did nothing at all. Stopping must
    // not depend on the provider being well-behaved.
    const controller = new AbortController()
    const synthesize = vi.fn(() => new Promise<never>(() => {}))
    const fetchImpl = fetchScript(homeOk, prepared(), stored)
    const { seen, onEvent } = events()

    const run = synthesizeBookInBrowser({
      chunkIds: ['a'],
      voiceId: 'af_heart',
      provider: provider({ synthesize: synthesize as unknown as TtsProvider['synthesize'] }),
      onEvent,
      signal: controller.signal,
      fetchImpl,
      local: local(new InMemoryAudioStore()),
    })

    await vi.waitFor(() => expect(synthesize).toHaveBeenCalled())
    controller.abort()
    await run

    expect(seen).toContainEqual({ type: 'aborted' })
    expect(seen).not.toContainEqual(expect.objectContaining({ type: 'error' }))
  })

  it('emits aborted and dispatches nothing for an already-aborted signal', async () => {
    const controller = new AbortController()
    controller.abort()
    const fetchImpl = fetchScript()
    const { seen, onEvent } = events()
    await synthesizeBookInBrowser({
      chunkIds: ['a'], voiceId: 'af_heart', provider: provider(), onEvent,
      signal: controller.signal, fetchImpl, local: local(new InMemoryAudioStore()),
    })
    // The very first check, before even the R6 home call.
    expect((fetchImpl as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(0)
    expect(seen).toEqual([{ type: 'aborted' }])
  })

  it('passes the signal to fetch and reports no spurious error when cancelled', async () => {
    const controller = new AbortController()
    const impl = vi.fn(async (_url: unknown, init?: RequestInit) => {
      controller.abort()
      const err = new Error('The operation was aborted.')
      err.name = 'AbortError'
      expect(init?.signal).toBe(controller.signal)
      throw err
    })
    const { seen, onEvent } = events()
    await synthesizeBookInBrowser({
      chunkIds: ['a', 'b'], voiceId: 'af_heart', provider: provider(), onEvent,
      signal: controller.signal, fetchImpl: impl as unknown as typeof fetch,
      local: local(new InMemoryAudioStore()),
    })
    expect(seen).toEqual([{ type: 'aborted' }])
  })

  it('handles an empty book', async () => {
    // The R6 home check still runs for an empty book - it establishes the
    // book's home regardless of whether there is anything left to narrate.
    const fetchImpl = fetchScript(homeOk)
    const { seen, onEvent } = events()
    await synthesizeBookInBrowser({
      chunkIds: [], voiceId: 'af_heart', provider: provider(), onEvent, fetchImpl,
      local: local(new InMemoryAudioStore()),
    })
    expect((fetchImpl as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(1)
    expect(seen).toEqual([{ type: 'done' }])
  })
})

describe('synthesizeBookInBrowser with a local store', () => {
  const heldRendition = (chunkId: string) => ({
    chunkId, bookId: 'b1', providerId: 'kokoro', voiceId: 'af_heart',
    durationMs: 1000, bytes: new Blob([new Uint8Array(3)]),
  })

  it('skips chunks it already holds without calling prepare', async () => {
    const store = new InMemoryAudioStore()
    await store.put(heldRendition('a'))
    const fetchImpl = fetchScript(homeOk, prepared(), stored)
    const { seen, onEvent } = events()

    await synthesizeBookInBrowser({
      chunkIds: ['a', 'b'], voiceId: 'af_heart', provider: provider(),
      onEvent, fetchImpl, local: local(store),
    })

    const urls = (fetchImpl as ReturnType<typeof vi.fn>).mock.calls.map((c) => String(c[0]))
    expect(urls.filter((u) => u.includes('/prepare'))).toEqual(['/api/chunks/b/prepare'])
    // The skipped chunk still counts toward progress, or the bar stalls at
    // 0 while the run is in fact nearly finished.
    expect(seen.filter((e) => e.type === 'progress')).toHaveLength(2)
    expect(seen.at(-1)).toEqual({ type: 'done' })
  })

  it('reads the held set once, not once per chunk', async () => {
    // 448 index reads per run, to answer a question whose answer only
    // changes because of writes this same loop makes.
    const store = new InMemoryAudioStore()
    const spy = vi.spyOn(store, 'heldChunkIds')
    await synthesizeBookInBrowser({
      chunkIds: ['a', 'b', 'c'], voiceId: 'af_heart', provider: provider(),
      onEvent: () => {}, fetchImpl: fetchScript(homeOk), local: local(store),
    })
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('posts the duration as JSON and uploads no bytes', async () => {
    const store = new InMemoryAudioStore()
    const fetchImpl = fetchScript(homeOk, prepared(), stored)
    await synthesizeBookInBrowser({
      chunkIds: ['a'], voiceId: 'af_heart', provider: provider(),
      onEvent: () => {}, fetchImpl, local: local(store),
    })
    // calls[0] is the R6 home check; the duration-only upload is calls[2].
    const [url, init] = (fetchImpl as ReturnType<typeof vi.fn>).mock.calls[2]
    // H, residual review: this assertion was lost when M3 deleted the old
    // direct-mp3-upload test that used to be the only one checking it - the
    // JSON path still sends ?voice= on the URL (only `duration=` moved into
    // the body), and nothing else in this file pins that.
    expect(new URL(String(url), 'http://localhost').searchParams.get('voice')).toBe('af_heart')
    expect(String(url)).not.toContain('duration=')
    expect((init as RequestInit).headers).toMatchObject({
      'Content-Type': 'application/json',
      'x-device-id': await store.deviceId(),
    })
    const body = JSON.parse(String((init as RequestInit).body)) as { durationMs: number }
    expect(body.durationMs).toBeGreaterThan(0)
  })

  // Read-along: the provider times words in the NORMALIZED text ("Doctor",
  // "5 thousand dollars"), but the reader highlights the RAW text ("Dr.",
  // "$5K"). The stored triples must be raw-chunk offsets, shifted by the MP3
  // decode delay, with the words that share one raw span ("5", "thousand",
  // "dollars." all come from "$5K") collapsed into a single entry - otherwise
  // the highlight lands on the wrong characters or flickers inside "$5K".
  it('posts word timings mapped to the raw text, delayed by the decode delay', async () => {
    const raw = 'Dr. Smith paid $5K.'
    const { text, edits } = normalizeRulesWithMap(raw)
    const words = [...text.matchAll(/\S+/g)].map((m, i) => ({
      start: m.index!, end: m.index! + m[0].length, startMs: 100 * i, endMs: 100 * i + 80,
    }))
    const synthesize = vi.fn(async () => ({ pcm: new Int16Array(24000), sampleRate: 24000, timings: words }))
    const withEdits = { ok: true, status: 200, json: async () => ({ cached: false, text, edits }) }
    const noMap = { ok: true, status: 200, json: async () => ({ cached: false, text, edits: null }) }
    const fetchImpl = fetchScript(homeOk, withEdits, stored, noMap, stored)
    await synthesizeBookInBrowser({
      chunkIds: ['a', 'b'], voiceId: 'af_heart', provider: provider({ synthesize }),
      onEvent: () => {}, fetchImpl, local: local(new InMemoryAudioStore()),
    })
    const calls = (fetchImpl as ReturnType<typeof vi.fn>).mock.calls
    const body = (i: number) => JSON.parse(String((calls[i][1] as RequestInit).body)) as { timings: unknown }
    // 46 = round(1105 samples / 24 kHz). The last three words all come from "$5K".
    expect(body(2).timings).toEqual([[0, 3, 46], [4, 9, 146], [10, 14, 246], [15, 19, 346]])
    // Text some other normalizer wrote has no exact map: no timings, not wrong ones.
    expect(body(4).timings).toBeNull()
  })

  it('stores the bytes it just synthesized', async () => {
    const store = new InMemoryAudioStore()
    await synthesizeBookInBrowser({
      chunkIds: ['a'], voiceId: 'af_heart', provider: provider(),
      onEvent: () => {}, fetchImpl: fetchScript(homeOk, prepared(), stored), local: local(store),
    })
    const blob = await store.get('a', 'kokoro', 'af_heart')
    expect(blob).not.toBeNull()
    expect(blob!.size).toBeGreaterThan(0)
  })

  it('reports to the server BEFORE storing locally', async () => {
    // The other order is silently unrecoverable: bytes with no server row are
    // skipped by the next run's local check, so the server never learns and
    // that slot stays an ungenerated gap forever. Report-first fails the
    // other way - a row with no bytes, which the next run regenerates and
    // upserts.
    const order: string[] = []
    const store = new InMemoryAudioStore()
    vi.spyOn(store, 'put').mockImplementation(async () => {
      order.push('store')
    })
    const inner = fetchScript(homeOk, prepared(), stored)
    const fetchImpl = vi.fn(async (u: RequestInfo | URL, i?: RequestInit) => {
      if (String(u).includes('/rendition')) order.push('report')
      return (inner as unknown as (a: unknown, b: unknown) => Promise<unknown>)(u, i)
    }) as unknown as typeof fetch

    await synthesizeBookInBrowser({
      chunkIds: ['a'], voiceId: 'af_heart', provider: provider(),
      onEvent: () => {}, fetchImpl, local: local(store),
    })
    expect(order).toEqual(['report', 'store'])
  })

  it('does not store when the server rejected the report', async () => {
    // Upholds the invariant: held locally implies a row exists on the server.
    const store = new InMemoryAudioStore()
    const put = vi.spyOn(store, 'put')
    await synthesizeBookInBrowser({
      chunkIds: ['a'], voiceId: 'af_heart', provider: provider(),
      onEvent: () => {}, fetchImpl: fetchScript(homeOk, prepared(), failed(500, 'nope')),
      local: local(store),
    })
    expect(put).not.toHaveBeenCalled()
  })

  it('parks the run when the device is out of space', async () => {
    const store = new InMemoryAudioStore()
    vi.spyOn(store, 'put').mockRejectedValue(new DOMException('quota', 'QuotaExceededError'))
    const { seen, onEvent } = events()
    await synthesizeBookInBrowser({
      chunkIds: ['a', 'b', 'c'], voiceId: 'af_heart', provider: provider(),
      onEvent, fetchImpl: fetchScript(homeOk), local: local(store),
    })
    // Parks rather than failing twice more on a condition that cannot clear
    // on its own - and says WHICH thing ran out. A full disk and an
    // exhausted API quota need opposite advice, and telling a reader with no
    // space left to come back tomorrow sends them somewhere that cannot
    // help.
    expect(seen.at(-1)).toEqual({ type: 'quota', reason: 'storage' })
    expect(seen.filter((e) => e.type === 'error')).toHaveLength(0)
  })

  it('notifies onStored so a cached blob URL can be invalidated', async () => {
    const onStored = vi.fn()
    await synthesizeBookInBrowser({
      chunkIds: ['a'], voiceId: 'af_heart', provider: provider(), onEvent: () => {},
      fetchImpl: fetchScript(homeOk, prepared(), stored),
      local: local(new InMemoryAudioStore(), onStored),
    })
    expect(onStored).toHaveBeenCalledWith('a')
  })

  it('keys the store by the provider the run actually used', async () => {
    // Must match what the book page queries with, or the overlay matches
    // nothing and every held chunk renders as an ungenerated gap.
    const store = new InMemoryAudioStore()
    await synthesizeBookInBrowser({
      chunkIds: ['a'], voiceId: 'af_heart', provider: provider({ id: 'mock' }),
      onEvent: () => {}, fetchImpl: fetchScript(homeOk, prepared(), stored), local: local(store),
    })
    expect(await store.heldChunkIds('b1', 'mock', 'af_heart')).toEqual(new Set(['a']))
  })

  it('stops before any synthesis on a 409 wrong-device from the home check', async () => {
    // R6: the home call happens before ANYTHING else in the run - before
    // the held set is even read. A device that has just been told this book
    // belongs to someone else must not spend four hours of GPU time and
    // then discover that at the first upload.
    const store = new InMemoryAudioStore()
    const synthesize = vi.fn(async () => ({ pcm: new Int16Array(10), sampleRate: 24000 }))
    const fetchImpl = fetchScript({ ok: false, status: 409, json: async () => ({ error: 'wrong-device' }) })
    const { seen, onEvent } = events()

    await synthesizeBookInBrowser({
      chunkIds: ['a'], voiceId: 'af_heart', provider: provider({ synthesize }),
      onEvent, fetchImpl, local: local(store),
    })

    expect(synthesize).not.toHaveBeenCalled()
    expect(seen).toEqual([{ type: 'blocked', reason: 'wrong-device' }])
    // Only the home check itself - no prepare, no upload.
    expect((fetchImpl as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(1)
    // A, residual review: a run that never reached cloud mode has no
    // reservation of its own to have finished with - signalling runEnded
    // anyway is what let a blocked run on one device settle ANOTHER
    // device's live reservation. Verified this assertion fails (runEnded
    // WAS called) when the `if (ranInCloudMode)` guard around it is
    // removed.
    expect(queueSignal.runEnded).not.toHaveBeenCalled()
  })

  // P5-1 (Part 5 controller ruling): the home check's 409 'moving' (this
  // device's own live move-to-cloud reservation - see home.ts's
  // MovingError) must block a run the same way 'wrong-device' does, before
  // any synthesis is paid for. Verified this test fails (synthesize is
  // called) when the 'moving' branch is removed from ensureHome.
  it('blocks with moving when this device holds its own live move-to-cloud reservation', async () => {
    const store = new InMemoryAudioStore()
    const synthesize = vi.fn(async () => ({ pcm: new Int16Array(10), sampleRate: 24000 }))
    const fetchImpl = fetchScript({ ok: false, status: 409, json: async () => ({ error: 'moving' }) })
    const { seen, onEvent } = events()

    await synthesizeBookInBrowser({
      chunkIds: ['a'], voiceId: 'af_heart', provider: provider({ synthesize }),
      onEvent, fetchImpl, local: local(store),
    })

    expect(synthesize).not.toHaveBeenCalled()
    expect(seen).toEqual([{ type: 'blocked', reason: 'moving' }])
    expect((fetchImpl as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(1)
  })

  it('skips passages the server already holds without a prepare call each (slow start on a finished cloud book)', async () => {
    // Widening the range on a nearly-done cloud book sat on "working out how
    // long" for minutes: uploaded audio is not kept on the device, so `held`
    // was empty and every finished passage cost a sequential /prepare round
    // trip before the first new one. The renditions list answers it at once.
    const store = new InMemoryAudioStore()
    const deviceId = await store.deviceId()
    const notDevice = { ok: false, status: 409, json: async () => ({ error: 'not-device' }) }
    const reserved = {
      ok: true, status: 200,
      json: async () => ({ books: [{ id: 'b1', reservation: { kind: 'generate-to-cloud', bytes: 1000, deviceId } }] }),
    }
    const renditions = {
      ok: true, status: 200,
      json: async () => ({
        renditions: [
          { chunkId: 'a', providerId: 'kokoro', voiceId: 'af_heart', storageKey: 'k/a' },
          { chunkId: 'b', providerId: 'kokoro', voiceId: 'af_heart', storageKey: 'k/b' },
        ],
      }),
    }
    const fetchImpl = fetchScript(notDevice, reserved, renditions, prepared(), stored)
    await synthesizeBookInBrowser({
      chunkIds: ['a', 'b', 'c'], voiceId: 'af_heart', provider: provider(),
      onEvent: () => {}, fetchImpl, local: { ...local(store), userId: 'u1' },
    })
    const prepares = (fetchImpl as ReturnType<typeof vi.fn>).mock.calls
      .map((c) => String(c[0])).filter((u) => u.endsWith('/prepare'))
    expect(prepares).toEqual(['/api/chunks/c/prepare'])
  })

  it('enqueues the upload and resumes the queue when the book is cloud-home', async () => {
    // Step 8's third branch: on a cloud book (home 409 'not-device', and
    // this device already holds the live reservation R6 requires - matched
    // by deviceId, fix round 1), a synthesized passage goes into the
    // outbox instead of being uploaded directly, and the queue is nudged
    // via `queueSignal.resume` (not merely `wake`, and not `uploadQueue()`
    // directly - I2b) so a book a prior 409 'no-reservation' had parked
    // (R8) does not silently swallow it.
    const store = new InMemoryAudioStore()
    const deviceId = await store.deviceId()
    const notDevice = { ok: false, status: 409, json: async () => ({ error: 'not-device' }) }
    const reserved = {
      ok: true,
      status: 200,
      json: async () => ({ books: [{ id: 'b1', reservation: { kind: 'generate-to-cloud', bytes: 1000, deviceId } }] }),
    }

    const fetchImpl = fetchScript(notDevice, reserved, prepared(), stored)
    await synthesizeBookInBrowser({
      chunkIds: ['a'], voiceId: 'af_heart', provider: provider(),
      onEvent: () => {}, fetchImpl, local: { ...local(store), userId: 'u1' },
    })

    // R12d, fix round 1: the entry a cloud-home run enqueues carries WHICH
    // account ran it, so a second account signed into the same browser can
    // never pick this passage up as its own (upload-queue.ts's per-user
    // filter). Verified this assertion fails (userId: undefined) when the
    // `userId: local.userId` line is dropped from the putAndEnqueue call.
    expect(await store.outbox('b1')).toEqual([
      expect.objectContaining({
        chunkId: 'a', bookId: 'b1', providerId: 'kokoro', voiceId: 'af_heart', userId: 'u1',
      }),
    ])
    expect(queueSignal.resume).toHaveBeenCalledWith('b1')
    // I2a: run-active is a heartbeat on the STORE, not a call through the
    // queue - present while the run holds it, cleared once it ends.
    expect(await store.runActiveSince('b1')).toBeNull()
    expect(queueSignal.runEnded).toHaveBeenCalledWith('b1')
  })

  it('blocks with reservation-elsewhere when the live reservation belongs to a different device', async () => {
    // R6 fix round 1: a reservation existing is not enough - it has to be
    // THIS device's, or a device with none of its own could ride another
    // device's in-progress reservation into cloud mode and only discover
    // the mismatch on its first upload, after paying for synthesis.
    // G (residual review): distinct from 'wrong-device' (the book's DEVICE
    // HOME is another browser) - this book is cloud-home, and it is the
    // live RESERVATION that belongs elsewhere, which the panel offers no
    // "generate here" button for.
    const store = new InMemoryAudioStore()
    const synthesize = vi.fn(async () => ({ pcm: new Int16Array(10), sampleRate: 24000 }))
    const notDevice = { ok: false, status: 409, json: async () => ({ error: 'not-device' }) }
    const reservedElsewhere = {
      ok: true,
      status: 200,
      json: async () => ({
        books: [{ id: 'b1', reservation: { kind: 'generate-to-cloud', bytes: 1000, deviceId: 'some-other-device' } }],
      }),
    }
    const { seen, onEvent } = events()

    await synthesizeBookInBrowser({
      chunkIds: ['a'], voiceId: 'af_heart', provider: provider({ synthesize }),
      onEvent, fetchImpl: fetchScript(notDevice, reservedElsewhere), local: local(store),
    })

    expect(synthesize).not.toHaveBeenCalled()
    expect(seen).toEqual([{ type: 'blocked', reason: 'reservation-elsewhere' }])
  })
})
