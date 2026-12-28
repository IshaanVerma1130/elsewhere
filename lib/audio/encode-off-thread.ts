import { encodeMp3 } from './mp3'

/**
 * Encodes a passage to MP3 on a worker, so the page does not stall for it.
 *
 * lamejs costs about 90ms of solid CPU per 10s of audio, and a passage is
 * often 30s or more: done on the main thread it was a quarter-second hitch
 * in the reader's scrolling every time a passage finished generating, on
 * top of whatever the model was doing to the machine.
 *
 * One worker for the page's lifetime, created on first use. Where there is
 * no Worker (tests, an old browser) or the worker cannot start or fails,
 * it encodes here instead: slower to the eye, never a lost passage.
 */
type Pending = { resolve: (mp3: Uint8Array) => void; reject: (err: Error) => void }

let worker: Worker | null = null
let broken = false
let nextId = 0
const pending = new Map<number, Pending>()

function start(): Worker | null {
  if (worker || broken) return worker
  if (typeof Worker === 'undefined') return null
  try {
    worker = new Worker(new URL('./mp3.worker.ts', import.meta.url), { type: 'module' })
  } catch {
    broken = true
    return null
  }
  worker.onmessage = (event: MessageEvent<{ id: number; mp3?: Uint8Array; error?: string }>) => {
    const { id, mp3, error } = event.data
    const p = pending.get(id)
    if (!p) return
    pending.delete(id)
    if (mp3) p.resolve(mp3)
    else p.reject(new Error(error ?? 'mp3 worker failed'))
  }
  // A worker that dies takes its queue with it; those passages are failed
  // to the caller below, and every later one encodes on this thread.
  worker.onerror = () => {
    broken = true
    worker?.terminate()
    worker = null
    for (const p of pending.values()) p.reject(new Error('mp3 worker crashed'))
    pending.clear()
  }
  return worker
}

export async function encodeMp3OffThread(pcm: Int16Array, sampleRate: number): Promise<Uint8Array> {
  const w = start()
  if (!w) return encodeMp3(pcm, sampleRate)
  const id = nextId++
  try {
    return await new Promise<Uint8Array>((resolve, reject) => {
      pending.set(id, { resolve, reject })
      // Copied, not transferred: the caller still reads pcm.length after.
      w.postMessage({ id, pcm, sampleRate })
    })
  } catch {
    return encodeMp3(pcm, sampleRate)
  }
}
