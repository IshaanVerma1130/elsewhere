/// <reference lib="webworker" />
import { encodeMp3 } from './mp3'

/**
 * MP3 encoding, off the page's thread. See lib/audio/encode-off-thread.ts.
 * The bytes go back transferred, not copied.
 */
self.onmessage = (event: MessageEvent<{ id: number; pcm: Int16Array; sampleRate: number }>) => {
  const { id, pcm, sampleRate } = event.data
  try {
    const mp3 = encodeMp3(pcm, sampleRate)
    ;(self as unknown as DedicatedWorkerGlobalScope).postMessage({ id, mp3 }, [mp3.buffer])
  } catch (err) {
    ;(self as unknown as DedicatedWorkerGlobalScope).postMessage({
      id,
      error: err instanceof Error ? err.message : String(err),
    })
  }
}
