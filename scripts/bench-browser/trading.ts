/**
 * Synthesises a list of sentences through the app's own SupertonicTtsProvider
 * and posts each as a WAV to serve.mjs, so a speech-to-text pass can check what
 * was actually said. Reads /bench/<items>.json (rows of {id, raw, norm}; put it
 * in public/bench/): `norm` is what the app's normaliser gives the voice, `raw`
 * the book's text. Clips are named <cond>_<voice>_<id>.wav.
 *
 *     /bench/trading.html?items=trading-items&voices=supertonic-m4,supertonic-f1&conds=norm,raw
 *
 * The model is read from the symlinked /bench/assets rather than Hugging Face:
 * the same files, without the download.
 */
import { SupertonicTtsProvider } from '../../lib/adapters/tts/supertonic'
import { createSupertonicWorkerLoader, spawnSupertonicWorker } from '../../lib/adapters/tts/supertonic-worker-loader'

const params = new URLSearchParams(location.search)
const voices = (params.get('voices') ?? 'supertonic-m4,supertonic-f1').split(',')
const conds = (params.get('conds') ?? 'norm,raw').split(',') as ('norm' | 'raw')[]
let logged = ''
const log = (s: string) => {
  logged += s + '\n'
  document.getElementById('log')!.textContent = logged
  console.log(s)
  // No one is watching the page: the run's progress goes where the clips go.
  void fetch('/__save/trading-log.txt', { method: 'POST', body: logged })
}
window.addEventListener('error', (e) => log(`PAGE ERROR ${e.message}`))
window.addEventListener('unhandledrejection', (e) => log(`REJECTED ${e.reason}`))
log(`start crossOriginIsolated=${crossOriginIsolated} webgpu=${'gpu' in navigator}`)

function wav(pcm: Int16Array, rate: number): Blob {
  const head = new DataView(new ArrayBuffer(44))
  const str = (o: number, s: string) => [...s].forEach((c, i) => head.setUint8(o + i, c.charCodeAt(0)))
  str(0, 'RIFF'); head.setUint32(4, 36 + pcm.length * 2, true); str(8, 'WAVE'); str(12, 'fmt ')
  head.setUint32(16, 16, true); head.setUint16(20, 1, true); head.setUint16(22, 1, true)
  head.setUint32(24, rate, true); head.setUint32(28, rate * 2, true); head.setUint16(32, 2, true); head.setUint16(34, 16, true)
  str(36, 'data'); head.setUint32(40, pcm.length * 2, true)
  // A copy, so the bytes are a plain ArrayBuffer's (a BlobPart).
  return new Blob([head, new Uint8Array(new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength))])
}

const items: { id: number; raw: string; norm: string }[] = await (await fetch(`/bench/${params.get('items') ?? 'trading-items'}.json`)).json()
const provider = new SupertonicTtsProvider({ loader: createSupertonicWorkerLoader(spawnSupertonicWorker, '/bench/assets') })
try {
  await provider.load((f) => log(`model ${(f * 100).toFixed(0)}%`))
  for (const voice of voices) {
    for (const cond of conds) {
      const t0 = performance.now()
      for (const it of items) {
        const { pcm, sampleRate } = await provider.synthesize(it[cond], voice)
        await fetch(`/__save/${cond}_${voice}_${String(it.id).padStart(3, '0')}.wav`, { method: 'POST', body: wav(pcm, sampleRate) })
      }
      log(`${voice} ${cond}: ${items.length} clips in ${((performance.now() - t0) / 1000).toFixed(0)}s`)
    }
  }
  log('DONE')
} catch (e) {
  log(`ERROR ${(e as Error).stack ?? e}`)
}
provider.dispose()
