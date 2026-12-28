/// <reference lib="webworker" />
// Piper inference, off the main thread. Built into public/vendor/piper/
// piper-worker.js by scripts/vendor-piper.mjs; not imported by app code.
//
// A worker for the same reason Kokoro has one: inference on the main thread
// freezes the page between segments. It holds ONE voice; a different voice
// is a different worker (the loader ends this one).
// Aliased to 'onnxruntime-web/wasm' by vendor-piper.mjs: the processor-only
// build, without the WebGPU and WebGL code. Imported by its main name here
// because only that one has types.
import * as ort from 'onnxruntime-web'
import { phonemize } from 'phonemizer'
import ESpeakNg from 'espeak-ng'
import { createEspeakNg, type EspeakNgFactory } from './espeak-ng'
import { createPiperEngine, type PiperConfig, type PiperEngine } from './piper-engine'
import type { Espeak } from './piper-phonemize'
import { cachedModelBytes, PIPER_CACHE } from './piper-model-cache'
import { exposePiperDurations } from './piper-onnx-patch'

type Req =
  | { id: string; type: 'load'; payload: { modelUrl: string; configUrl: string } }
  | { id: string; type: 'speak'; payload: { text: string } }

let engine: PiperEngine | null = null

// `phonemizer` is 1.3 MB and speaks English only; every other language needs
// the 18 MB eSpeak NG build, so that is fetched (and compiled, once) only
// when a voice in another language is the one loaded.
let espeakWasm: Promise<WebAssembly.Module> | null = null
const compiledEspeak = () =>
  (espeakWasm ??= fetch(new URL('espeak-ng.wasm', import.meta.url), { mode: 'cors' })
    .then((res) => {
      if (!res.ok) throw new Error(`Could not load the speech data (${res.status})`)
      return res.arrayBuffer()
    })
    .then((bytes) => WebAssembly.compile(bytes))
    .catch((err) => {
      espeakWasm = null
      throw err
    }))
const espeakNg = createEspeakNg(ESpeakNg as unknown as EspeakNgFactory, compiledEspeak)
// English stays on `phonemizer`: a book already narrated in an English voice
// must go on sounding as it did.
const espeak: Espeak = (text, language) => (language.startsWith('en') ? phonemize(text, language) : espeakNg(text, language))

self.onmessage = async (event: MessageEvent<Req>) => {
  const msg = event.data
  try {
    if (msg.type === 'load') {
      // Kokoro's vendor step copies the same ONNX Runtime build's .wasm; one
      // copy serves both. Threads are left to ONNX Runtime's own default,
      // half the cores up to 4, so the page keeps cores to draw with.
      ort.env.wasm.wasmPaths = new URL('../kokoro/', import.meta.url).href
      const config = (await (await fetch(msg.payload.configUrl, { mode: 'cors' })).json()) as PiperConfig
      // Cached whole or not at all (cachedModelBytes), so a Stop mid-download
      // never leaves half a voice behind for the next run to choke on.
      const cache = await caches.open(PIPER_CACHE)
      const raw = await cachedModelBytes(cache, msg.payload.modelUrl, fetch, (fraction) =>
        self.postMessage({ type: 'progress', fraction }),
      )
      const { model, durations } = exposePiperDurations(raw)
      const session = await ort.InferenceSession.create(model, { executionProviders: ['wasm'] })
      engine = createPiperEngine({ ort, session, config, espeak, durations })
      self.postMessage({ id: msg.id, type: 'loaded' })
      return
    }
    if (msg.type === 'speak') {
      if (!engine) throw new Error('speak before load')
      const spoken = await engine.speak(msg.payload.text)
      // Transferred, not copied: a sentence is ~1MB of float samples.
      self.postMessage({ id: msg.id, type: 'spoken', spoken }, [spoken.audio.buffer])
      return
    }
  } catch (err) {
    const e = err as Error
    self.postMessage({ id: (msg as { id?: string }).id, type: 'error', name: e?.name ?? 'Error', message: e?.message ?? String(err) })
  }
}
