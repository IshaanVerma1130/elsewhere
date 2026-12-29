import { describe, it, expect, vi } from 'vitest'
import {
  createWorkerLoader,
  type WorkerLike,
} from '../kokoro-worker-loader'
import type { KokoroBackend } from '../kokoro-backend'

const BACKEND: KokoroBackend = { device: 'wasm', dtype: 'q4' }

/**
 * A stand-in for a real Worker. Records what was posted and lets a test
 * drive replies, so the message protocol is testable without spawning a
 * thread or downloading a 305MB model.
 */
function fakeWorker() {
  // Keyed by event type: a worker's `error` listeners must not be invoked
  // with message payloads, and the loader now attaches both.
  const listeners: Record<string, ((e: unknown) => void)[]> = { message: [], error: [] }
  const posted: { msg: Record<string, unknown>; transfer?: Transferable[] }[] = []
  let terminated = false

  const worker: WorkerLike = {
    postMessage(msg, transfer) {
      posted.push({ msg: msg as Record<string, unknown>, transfer })
    },
    addEventListener(type, fn) {
      ;(listeners[type] ??= []).push(fn as (e: unknown) => void)
    },
    removeEventListener(type, fn) {
      const bucket = listeners[type] ?? []
      const i = bucket.indexOf(fn as (e: unknown) => void)
      if (i >= 0) bucket.splice(i, 1)
    },
    terminate() {
      terminated = true
    },
  }

  return {
    worker,
    posted,
    get terminated() {
      return terminated
    },
    get listenerCount() {
      return Object.values(listeners).reduce((n, bucket) => n + bucket.length, 0)
    },
    reply(data: Record<string, unknown>) {
      for (const fn of [...listeners.message]) fn({ data })
    },
    /** What the browser fires when something escapes the worker's own catch. */
    fail(message: string) {
      for (const fn of [...listeners.error]) fn({ message })
    },
    lastId(): string {
      return String(posted[posted.length - 1].msg.id)
    },
  }
}

describe('worker-backed Kokoro loader', () => {
  it('posts a load message carrying the selected backend', async () => {
    const f = fakeWorker()
    const loader = createWorkerLoader(() => f.worker)
    const pending = loader(BACKEND)
    expect(f.posted[0].msg.type).toBe('load')
    expect(f.posted[0].msg.payload).toMatchObject({ device: 'wasm', dtype: 'q4' })
    f.reply({ id: f.lastId(), type: 'loaded' })
    await pending
  })

  it('resolves to something that can generate once the worker reports loaded', async () => {
    const f = fakeWorker()
    const pending = createWorkerLoader(() => f.worker)(BACKEND)
    f.reply({ id: f.lastId(), type: 'loaded' })
    const model = await pending
    expect(typeof model.generate).toBe('function')
  })

  it('forwards download progress to the callback', async () => {
    const f = fakeWorker()
    const seen: number[] = []
    const pending = createWorkerLoader(() => f.worker)(BACKEND, (x) => seen.push(x))
    f.reply({ type: 'progress', fraction: 0.25 })
    f.reply({ type: 'progress', fraction: 0.5 })
    f.reply({ id: f.lastId(), type: 'loaded' })
    await pending
    expect(seen).toEqual([0.25, 0.5])
  })

  it('round-trips a generate call and returns the audio', async () => {
    const f = fakeWorker()
    const pending = createWorkerLoader(() => f.worker)(BACKEND)
    f.reply({ id: f.lastId(), type: 'loaded' })
    const model = await pending

    const call = model.generate('hello there', { voice: 'af_heart' })
    const sent = f.posted[f.posted.length - 1].msg
    expect(sent.type).toBe('generate')
    expect(sent.payload).toMatchObject({ text: 'hello there', voice: 'af_heart' })

    f.reply({
      id: sent.id,
      type: 'generated',
      audio: new Float32Array([0.1, -0.2]),
      samplingRate: 24000,
      durations: new Float32Array([1.5, 2.5, 3.5]),
      phonemes: 'h',
    })
    const audio = await call
    expect(Array.from(audio.audio)).toEqual([
      expect.closeTo(0.1, 5),
      expect.closeTo(-0.2, 5),
    ])
    expect(audio.sampling_rate).toBe(24000)
    // The timestamped model's durations and phonemes must survive the hop,
    // or read-along has nothing to build word times from.
    expect(Array.from(audio.durations ?? [])).toEqual([1.5, 2.5, 3.5])
    expect(audio.phonemes).toBe('h')
  })

  it('rejects when the worker reports an error, preserving its message', async () => {
    const f = fakeWorker()
    const pending = createWorkerLoader(() => f.worker)(BACKEND)
    f.reply({ id: f.lastId(), type: 'loaded' })
    const model = await pending

    const call = model.generate('boom', { voice: 'af_heart' })
    const sent = f.posted[f.posted.length - 1].msg
    f.reply({ id: sent.id, type: 'error', name: 'RuntimeError', message: 'inference failed' })
    await expect(call).rejects.toThrow('inference failed')
  })

  it('matches replies to their own request, so concurrent calls do not cross', async () => {
    // Two generate calls in flight must not resolve with each other's audio.
    const f = fakeWorker()
    const pending = createWorkerLoader(() => f.worker)(BACKEND)
    f.reply({ id: f.lastId(), type: 'loaded' })
    const model = await pending

    const first = model.generate('one', { voice: 'v' })
    const firstId = f.lastId()
    const second = model.generate('two', { voice: 'v' })
    const secondId = f.lastId()
    expect(firstId).not.toBe(secondId)

    // Reply out of order on purpose.
    f.reply({ id: secondId, type: 'generated', audio: new Float32Array([0.5]), samplingRate: 24000 })
    f.reply({ id: firstId, type: 'generated', audio: new Float32Array([0.25]), samplingRate: 24000 })

    expect(Array.from((await second).audio)[0]).toBeCloseTo(0.5, 5)
    expect(Array.from((await first).audio)[0]).toBeCloseTo(0.25, 5)
  })

  it('does not leak a listener per generate call', async () => {
    // 448 chunks times several segments each: a listener left behind on every
    // call is a slow memory leak across a full book.
    const f = fakeWorker()
    const pending = createWorkerLoader(() => f.worker)(BACKEND)
    f.reply({ id: f.lastId(), type: 'loaded' })
    const model = await pending
    const before = f.listenerCount

    for (let i = 0; i < 6; i += 1) {
      const call = model.generate(`chunk ${i}`, { voice: 'v' })
      f.reply({
        id: f.lastId(),
        type: 'generated',
        audio: new Float32Array([0]),
        samplingRate: 24000,
      })
      await call
    }
    expect(f.listenerCount).toBe(before)
  })

  it('spawns the worker once and reuses it across loads', async () => {
    // A worker per Generate click would strand the 305MB model each time,
    // which is the same resource exhaustion this whole change exists to avoid.
    const spawn = vi.fn(() => fakeWorker().worker)
    const loader = createWorkerLoader(spawn)
    void loader(BACKEND)
    void loader(BACKEND)
    expect(spawn).toHaveBeenCalledTimes(1)
  })

  it('forwards a worker log message to the client logger', async () => {
    const logged: unknown[] = []
    const f = fakeWorker()
    const loader = createWorkerLoader(() => f.worker, (e) => logged.push(e))
    const pending = loader(BACKEND)
    f.reply({ type: 'log', event: { level: 'info', event: 'tts.worker.ready' } })
    f.reply({ id: f.lastId(), type: 'loaded' })
    await pending
    expect(logged).toContainEqual(
      expect.objectContaining({ event: 'tts.worker.ready', origin: 'worker' }),
    )
  })

  it('does not mistake a log message for a request reply', async () => {
    // A log carries no id, so it could never actually resolve or reject an
    // in-flight request: `reply.id !== id` is always true for an id-less
    // message (undefined never equals a real 'req-N'), so it would already
    // be refused by the id check further down even without the dedicated
    // `type === 'log'` branch above it. That branch instead guards a
    // different, less dramatic invariant — without it, a log message would
    // fall through to the id check, fail it, and be silently DROPPED rather
    // than routed to onLog. This test pins that the in-flight request is
    // left untouched by a log message, whichever branch does the guarding.
    const f = fakeWorker()
    const pending = createWorkerLoader(() => f.worker, () => {})(BACKEND)
    f.reply({ type: 'log', event: { level: 'error', event: 'tts.worker.failed' } })
    let settled = false
    void pending.then(() => { settled = true }, () => { settled = true })
    await Promise.resolve()
    expect(settled).toBe(false)
    f.reply({ id: f.lastId(), type: 'loaded' })
    await pending
  })
})

describe('a worker that dies instead of replying', () => {
  // The panel used to sit on "Preparing the voice model..." forever: the only
  // listener was for `message`, a dead worker sends none, and `running` is
  // cleared in a `finally` downstream of that never-settling await.
  it('rejects the in-flight load instead of hanging forever', async () => {
    const f = fakeWorker()
    const pending = createWorkerLoader(() => f.worker)(BACKEND)
    f.fail('Failed to fetch dynamically imported module: /vendor/kokoro/kokoro.web.js')
    await expect(pending).rejects.toThrow(/dynamically imported module/)
  })

  it('rejects an in-flight generate too, not just the load', async () => {
    const f = fakeWorker()
    const pending = createWorkerLoader(() => f.worker)(BACKEND)
    f.reply({ id: f.lastId(), type: 'loaded' })
    const model = await pending
    const call = model.generate('hello', { voice: 'v' })
    f.fail('worker died')
    await expect(call).rejects.toThrow('worker died')
  })

  it('still rejects when the browser gives no message', async () => {
    const f = fakeWorker()
    const pending = createWorkerLoader(() => f.worker)(BACKEND)
    f.fail(undefined as unknown as string)
    await expect(pending).rejects.toThrow(/stopped unexpectedly/)
  })

  it('respawns on the next attempt rather than posting into the corpse', async () => {
    // Caching a dead worker just moves the hang one step later: every
    // subsequent request would post into it and wait for a reply that can
    // never come.
    const workers = [fakeWorker(), fakeWorker()]
    let spawned = 0
    const loader = createWorkerLoader(() => workers[spawned++].worker)

    const first = loader(BACKEND)
    workers[0].fail('boom')
    await expect(first).rejects.toThrow('boom')

    const second = loader(BACKEND)
    expect(spawned).toBe(2)
    workers[1].reply({ id: workers[1].lastId(), type: 'loaded' })
    await expect(second).resolves.toBeDefined()
  })

  it('leaves no listener behind when it rejects', async () => {
    const f = fakeWorker()
    const pending = createWorkerLoader(() => f.worker)(BACKEND)
    f.fail('boom')
    await expect(pending).rejects.toThrow()
    expect(f.listenerCount).toBe(0)
  })

  it('removes the error listener on the ordinary success path too', async () => {
    // ~1,716 generate calls a book: one listener left behind per call is a
    // real leak, and the error listener is a second chance to make that
    // mistake.
    const f = fakeWorker()
    const pending = createWorkerLoader(() => f.worker)(BACKEND)
    f.reply({ id: f.lastId(), type: 'loaded' })
    const model = await pending
    const before = f.listenerCount
    for (let i = 0; i < 6; i += 1) {
      const call = model.generate(`c${i}`, { voice: 'v' })
      f.reply({ id: f.lastId(), type: 'generated', audio: new Float32Array([0]), samplingRate: 24000 })
      await call
    }
    expect(f.listenerCount).toBe(before)
  })
})

describe('a worker the loader gives up on', () => {
  it('is terminated, not merely forgotten', async () => {
    // discardWorker() dropped the reference and left the thread running.
    // A Worker is not garbage: nothing collects it while it is alive, and
    // this one holds the 326MB model plus the ONNX arenas it has grown. So
    // every error stranded a whole model, and the next attempt spawned
    // another one beside it.
    const first = fakeWorker()
    const second = fakeWorker()
    const spawned = [first, second]
    let n = 0
    const load = createWorkerLoader(() => spawned[n++].worker, () => {})

    const failed = load(BACKEND)
    first.fail('the speech worker stopped unexpectedly')
    await expect(failed).rejects.toThrow(/stopped unexpectedly/i)

    expect(first.terminated, 'the discarded worker is still running').toBe(true)

    // ...and the loader still works, on a new thread, with the old one gone.
    const next = load(BACKEND)
    second.reply({ id: second.lastId(), type: 'loaded' })
    await next
    expect(n).toBe(2)
    expect(second.terminated).toBe(false)
  })

  it('terminates the worker when loader.terminate() is called', async () => {
    const f = fakeWorker()
    const load = createWorkerLoader(() => f.worker, () => {})
    const pending = load(BACKEND)
    f.reply({ id: f.lastId(), type: 'loaded' })
    await pending
    expect(f.terminated).toBe(false)
    load.terminate?.()
    expect(f.terminated).toBe(true)
  })
  it('waits out the inference in flight before ending the worker on Stop', async () => {
    // Regression: Stop terminated the worker mid-inference on the graphics
    // card, the tab died with it, and the next page called the stopped run
    // an out-of-memory crash. Recycling, which ends it between generations,
    // never did this.
    const f = fakeWorker()
    const load = createWorkerLoader(() => f.worker, () => {})
    const pending = load(BACKEND)
    f.reply({ id: f.lastId(), type: 'loaded' })
    const model = await pending
    const generating = model.generate('Hello.', { voice: 'af_heart' })
    load.terminate?.()
    expect(f.terminated, 'ended with an inference still running').toBe(false)
    f.reply({ id: f.lastId(), type: 'generated', audio: new Float32Array(1), samplingRate: 24000 })
    await generating
    expect(f.terminated).toBe(true)
  })
})
