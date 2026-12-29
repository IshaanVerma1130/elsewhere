// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import * as runController from '../run-controller'
import type { RunnerEvent } from '../runner'
import type { BrowserAudioStore } from '@/lib/audio/browser-store'
import { useRunStore } from '@/stores/runStore'
import { interruptedRun } from '../interrupted-run'

// A model download that only ends when the run is stopped, so the run ends
// before any passage - the case that releases its reservation.
vi.mock('@/lib/adapters/tts/kokoro', () => ({
  KokoroTtsProvider: vi.fn().mockImplementation(() => ({
    backend: { device: 'wasm', dtype: 'q4' },
    load: (_onProgress: unknown, signal: AbortSignal) =>
      new Promise((_, reject) =>
        signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))),
      ),
  })),
}))

// A Supertonic run that finishes by itself: the model loads at once and the
// book is made without a pause.
const disposeSupertonic = vi.fn()
vi.mock('@/lib/adapters/tts/supertonic', () => ({
  SupertonicTtsProvider: vi.fn().mockImplementation(() => ({ load: async () => ({}), dispose: disposeSupertonic })),
}))
const synthesize = vi.hoisted(() => vi.fn(async (_opts: { onEvent: (event: RunnerEvent) => void }) => {}))
vi.mock('@/lib/synthesis/browser-runner', () => ({ synthesizeBookInBrowser: synthesize }))

afterEach(() => {
  vi.unstubAllGlobals()
  runController.resetForTests()
})

const request = (bookId: string, over: Partial<runController.RunRequest> = {}): runController.RunRequest => ({
  bookId,
  title: bookId.toUpperCase(),
  chunkIds: ['a'],
  voiceId: 'af_heart',
  total: 1,
  floor: { base: 0, outside: 0 },
  local: { store: { deviceId: async () => 'dev-1' } as BrowserAudioStore, userId: 'u1', onStored: () => {} },
  reservedHere: false,
  ...over,
})

describe('the run controller', () => {
  it('resolves stopAndWait only once the unused reservation has been released', async () => {
    // Sign-out waits on stopAndWait and then lets the session go. Resolving
    // when the run settled but before its reservation DELETE landed left a
    // live reservation behind, locking every other device out of the book.
    let answerDelete!: () => void
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init?: RequestInit) =>
          new Promise((resolve) => {
            if (init?.method === 'DELETE') answerDelete = () => resolve({ ok: true, status: 204 })
          }),
      ),
    )
    const released = vi.fn()
    runController.subscribe('b1', (notice) => notice.type === 'reservation-released' && released())
    runController.start(request('b1', { reservedHere: true }))
    await vi.waitFor(() => expect(useRunStore.getState().modelProgress).toBe(0))

    let done = false
    const waiting = runController.stopAndWait().then(() => (done = true))
    await vi.waitFor(() => expect(answerDelete).toBeTypeOf('function'))
    await new Promise((r) => setTimeout(r, 10))
    expect(done).toBe(false)

    answerDelete()
    await waiting
    expect(released).toHaveBeenCalledOnce()
  })

  it('generates one book at a time, refusing another book while one is going', async () => {
    // Two runs would share one GPU, one wake lock and one dock. A book
    // page opened while another book generates must not start a second.
    const calls: { url: string; method?: string }[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url, method: init?.method })
        return { ok: true, status: 204 }
      }),
    )
    const first = runController.start(request('b1'))
    expect(first.blocked).toBeNull()

    const second = runController.start(request('b2', { reservedHere: true }))
    expect(second).toEqual({ blocked: 'busy', activeBookId: 'b1', title: 'B1' })
    expect(useRunStore.getState()).toMatchObject({ bookId: 'b1', phase: 'preparing' })
    // The space reserved for the refused run is let go, not left to lock
    // that book out of every other device.
    await vi.waitFor(() =>
      expect(calls).toContainEqual({ url: '/api/books/b2/reservation', method: 'DELETE' }),
    )

    // The same book again starts nothing: it hands back the live run.
    const again = runController.start(request('b1'))
    expect(again.blocked).toBeNull()
    expect(again.blocked === null && first.blocked === null && again.ended === first.ended).toBe(true)
  })

  it('forgets a stopped run at once, so a tab lost while stopping is not called a crash', async () => {
    // Regression: the marker went only in the run's finally. Stop tears the
    // speech worker down, the tab died during it, the finally never ran,
    // and the next page told the reader their device had run out of memory.
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 204 })))
    const kept = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => kept.get(k) ?? null,
      setItem: (k: string, v: string) => void kept.set(k, v),
      removeItem: (k: string) => void kept.delete(k),
    })
    runController.start(request('b1'))
    await vi.waitFor(() => expect(useRunStore.getState().modelProgress).toBe(0))
    expect(interruptedRun('b1')).not.toBeNull()

    runController.stop()
    // Synchronously: nothing after Stop is guaranteed to run.
    expect(interruptedRun('b1')).toBeNull()
  })

  it('asks before the tab closes only while a run is going', async () => {
    // Closing the tab is the one way a run ends without Stop. A tab with
    // nothing generating must close without a question.
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 204 })))
    const closing = () => {
      const event = new Event('beforeunload', { cancelable: true })
      window.dispatchEvent(event)
      return event.defaultPrevented
    }
    expect(closing()).toBe(false)

    runController.start(request('b1'))
    expect(closing()).toBe(true)

    // Stopped once the model is loading, where this fake listens for it.
    await vi.waitFor(() => expect(useRunStore.getState().modelProgress).toBe(0))
    await runController.stopAndWait()
    expect(closing()).toBe(false)
  })

  it('counts what a continued run makes, even before it reaches what already exists', async () => {
    // Regression: Continue starts at the reader's chapter, so a run's first
    // passages are new ones while what exists lies further on. The count
    // was max(existing, passages walked), which sat frozen at "existing"
    // until the walk passed it - the percentage did not move for minutes.
    synthesize.mockImplementationOnce(async ({ onEvent }) => {
      onEvent({ type: 'progress', done: 1, total: 2, made: 1 })
      onEvent({ type: 'progress', done: 2, total: 2, made: 2 })
    })
    const seen: number[] = []
    const off = useRunStore.subscribe((s) => seen.push(s.ready))
    const run = runController.start(
      request('b1', { voiceId: 'supertonic-m1', chunkIds: ['n1', 'n2'], total: 4, floor: { base: 2, outside: 0 } }),
    )
    if (run.blocked === null) await run.ended
    off()
    expect(seen).toContain(3)
    expect(seen).toContain(4)
  })

  // Stop ended the worker, a run that finished did not, so the GPU memory ONNX
  // Runtime had grown stayed held until the tab closed (Kokoro's did: about 1.2 GB
  // after a finished run). Every ending must release it.
  it('ends a Supertonic voice’s worker when the run finishes, not only when it is stopped', async () => {
    disposeSupertonic.mockClear()
    runController.start(request('b2', { voiceId: 'supertonic-m1' }))
    await vi.waitFor(() => expect(disposeSupertonic).toHaveBeenCalledTimes(1))
  })
})
