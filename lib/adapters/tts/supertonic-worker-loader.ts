import { SUPERTONIC_HF_BASE } from './supertonic-voices'

/** The worker script, built by scripts/vendor-supertonic.mjs. */
export const SUPERTONIC_WORKER_URL = '/vendor/supertonic/supertonic-worker.js'

export type SupertonicEngine = {
  speak(text: string, voiceId: string, steps: number, speed: number): Promise<{ audio: Float32Array; sampleRate: number }>
}

type Reply = {
  id?: string
  type: 'loaded' | 'spoken' | 'progress' | 'error'
  fraction?: number
  audio?: Float32Array
  sampleRate?: number
  name?: string
  message?: string
}

export type SupertonicLoader = ((onProgress?: (fraction: number) => void) => Promise<SupertonicEngine>) & { terminate?: () => void }

/**
 * Runs Supertonic in one worker and presents it as a SupertonicEngine. One
 * model serves all ten voices, so unlike Piper nothing is swapped per voice.
 * A worker that errors is discarded so the next call respawns rather than
 * posting into a corpse.
 */
export function createSupertonicWorkerLoader(spawn: () => Worker, modelBase: string = SUPERTONIC_HF_BASE): SupertonicLoader {
  let worker: Worker | null = null
  let loaded = false
  let nextId = 0

  function discard(): void {
    try {
      worker?.terminate()
    } catch {
      // Nothing to do about a worker that will not die.
    }
    worker = null
    loaded = false
  }

  function request<T>(message: object, pick: (reply: Reply) => T, onProgress?: (fraction: number) => void): Promise<T> {
    const w = (worker ??= spawn())
    const id = `req-${(nextId += 1)}`
    return new Promise<T>((resolve, reject) => {
      const done = () => {
        w.removeEventListener('message', onMessage)
        w.removeEventListener('error', onError)
      }
      const onError = (event: ErrorEvent) => {
        done()
        discard()
        reject(new Error(event.message || 'The speech worker stopped unexpectedly'))
      }
      const onMessage = (event: MessageEvent<Reply>) => {
        const reply = event.data
        if (!reply) return
        if (reply.type === 'progress') return void onProgress?.(reply.fraction ?? 0)
        if (reply.id !== id) return
        done()
        if (reply.type === 'error') {
          const err = new Error(reply.message ?? 'Worker error')
          err.name = reply.name ?? 'Error'
          return reject(err)
        }
        try {
          resolve(pick(reply))
        } catch (err) {
          reject(err)
        }
      }
      w.addEventListener('message', onMessage)
      w.addEventListener('error', onError)
      w.postMessage({ id, ...message })
    })
  }

  const loader: SupertonicLoader = async (onProgress) => {
    if (!(worker && loaded)) {
      await request<void>({ type: 'load', payload: { base: modelBase } }, (r) => {
        if (r.type !== 'loaded') throw new Error(`Unexpected reply to load: ${r.type}`)
      }, onProgress).catch((err) => {
        discard()
        throw err
      })
      loaded = true
    }
    return {
      speak: (text, voiceId, steps, speed) =>
        request({ type: 'speak', payload: { text, voiceId, steps, speed } }, (r) => {
          if (r.type !== 'spoken' || !r.audio || !r.sampleRate) throw new Error(`Unexpected reply to speak: ${r.type}`)
          return { audio: r.audio, sampleRate: r.sampleRate }
        }),
    }
  }
  loader.terminate = discard
  return loader
}

export function spawnSupertonicWorker(): Worker {
  return new Worker(SUPERTONIC_WORKER_URL, { type: 'module' })
}
