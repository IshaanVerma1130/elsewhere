import { describe, expect, it } from 'vitest'
import { createPiperWorkerLoader, type WorkerLike } from '../piper-worker-loader'

function fakeWorker() {
  const listeners: Record<string, ((e: unknown) => void)[]> = { message: [], error: [] }
  const posted: { id: string; type: string }[] = []
  const worker: WorkerLike = {
    postMessage(msg) {
      const m = msg as { id: string; type: string }
      posted.push(m)
      // Answers a load at once, as a worker holding the model would.
      if (m.type === 'load') queueMicrotask(() => listeners.message.forEach((fn) => fn({ data: { id: m.id, type: 'loaded' } })))
    },
    addEventListener(type, fn) {
      ;(listeners[type] ??= []).push(fn as (e: unknown) => void)
    },
    removeEventListener(type, fn) {
      const l = listeners[type] ?? []
      const i = l.indexOf(fn as (e: unknown) => void)
      if (i >= 0) l.splice(i, 1)
    },
    terminate() {},
  }
  return { worker, posted }
}

describe('createPiperWorkerLoader', () => {
  it('does not load the same voice into the worker twice', async () => {
    // Regression: the worker is shared by the page, and every Generate
    // builds a new provider that asks the loader for its voice again. Each
    // ask posted another load, and the worker built a second ONNX session
    // over the first without releasing it - a whole model (64-137MB) leaked
    // per chapter generated, which kills a phone's tab after a few.
    const f = fakeWorker()
    const load = createPiperWorkerLoader(() => f.worker)
    await load('en_US-ljspeech-medium')
    await load('en_US-ljspeech-medium')
    expect(f.posted.filter((m) => m.type === 'load')).toHaveLength(1)
  })
})
