import type { PiperEngine, Spoken } from './piper-engine'
import { PIPER_HF_BASE, piperVoicePath } from './piper-voices'

/** The worker script, built by scripts/vendor-piper.mjs. */
export const PIPER_WORKER_URL = '/vendor/piper/piper-worker.js'

/** The slice of Worker the loader uses, so a test can drive the protocol with a plain object. */
export type WorkerLike = {
  postMessage(message: unknown, transfer?: Transferable[]): void
  addEventListener(type: 'message' | 'error', listener: (event: never) => void): void
  removeEventListener(type: 'message' | 'error', listener: (event: never) => void): void
  terminate(): void
}

type Reply = {
  id?: string
  type: 'loaded' | 'spoken' | 'progress' | 'error'
  fraction?: number
  spoken?: Spoken
  name?: string
  message?: string
}

export type PiperLoader = ((voiceId: string, onProgress?: (fraction: number) => void) => Promise<PiperEngine>) & {
  terminate?: () => void
}

/**
 * Runs one Piper voice in a worker and presents it as a PiperEngine.
 *
 * One worker for the page, holding one voice: asking for a different voice
 * ends the worker and starts another, because a worker keeps the first model
 * it loaded. A worker that errors is discarded so the next call respawns
 * rather than posting into a corpse. (Kokoro's loader has the same shape and
 * more machinery - log forwarding, WebGPU recycling - that Piper does not
 * need yet: the WASM heap does not grow per input shape.)
 */
export function createPiperWorkerLoader(
  spawn: () => WorkerLike,
  /** Where the voices are fetched from: stock models, patched for durations in the worker. */
  modelBase: string = PIPER_HF_BASE,
): PiperLoader {
  let worker: WorkerLike | null = null
  let heldVoice: string | null = null
  // The voice the current worker has finished loading. Asked for again (a
  // new provider per Generate), the worker already has it: posting another
  // load built a second ONNX session over the first and leaked a model.
  let loadedVoice: string | null = null
  let nextId = 0

  function discard(): void {
    try {
      worker?.terminate()
    } catch {
      // Nothing to do about a worker that will not die.
    }
    worker = null
    heldVoice = null
    loadedVoice = null
  }

  function request<T>(
    message: { type: 'load' | 'speak'; payload: unknown },
    onReply: (reply: Reply) => T,
    onProgress?: (fraction: number) => void,
  ): Promise<T> {
    if (!worker) worker = spawn()
    const w = worker
    const id = `req-${(nextId += 1)}`
    return new Promise<T>((resolve, reject) => {
      const done = () => {
        w.removeEventListener('message', listener as (e: never) => void)
        w.removeEventListener('error', onError as (e: never) => void)
      }
      const onError = (event: { message?: string }) => {
        done()
        discard()
        reject(new Error(event?.message ?? 'The speech worker stopped unexpectedly'))
      }
      const listener = (event: { data: Reply }) => {
        const reply = event.data
        if (!reply) return
        if (reply.type === 'progress') {
          onProgress?.(reply.fraction ?? 0)
          return
        }
        if (reply.id !== id) return
        done()
        if (reply.type === 'error') {
          const err = new Error(reply.message ?? 'Worker error')
          err.name = reply.name ?? 'Error'
          reject(err)
          return
        }
        try {
          resolve(onReply(reply))
        } catch (err) {
          reject(err)
        }
      }
      w.addEventListener('message', listener as (e: never) => void)
      w.addEventListener('error', onError as (e: never) => void)
      w.postMessage({ id, ...message })
    })
  }

  const loader: PiperLoader = async (voiceId, onProgress) => {
    if (worker && heldVoice !== voiceId) discard()
    heldVoice = voiceId
    if (!(worker && loadedVoice === voiceId)) {
      const base = `${modelBase}/${piperVoicePath(voiceId)}`
      await request<void>(
        { type: 'load', payload: { modelUrl: `${base}.onnx`, configUrl: `${base}.onnx.json` } },
        (reply) => {
          if (reply.type !== 'loaded') throw new Error(`Unexpected reply to load: ${reply.type}`)
        },
        onProgress,
      ).catch((err) => {
        discard()
        throw err
      })
      loadedVoice = voiceId
    }
    return {
      speak: (text) =>
        request<Spoken>({ type: 'speak', payload: { text } }, (reply) => {
          if (reply.type !== 'spoken' || !reply.spoken) throw new Error(`Unexpected reply to speak: ${reply.type}`)
          return reply.spoken
        }),
    }
  }
  loader.terminate = discard
  return loader
}

/** Spawns the real module worker. Separate so tests never touch the DOM API. */
export function spawnPiperWorker(): WorkerLike {
  return new Worker(PIPER_WORKER_URL, { type: 'module' }) as unknown as WorkerLike
}
