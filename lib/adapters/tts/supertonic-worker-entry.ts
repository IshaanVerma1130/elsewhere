/// <reference lib="webworker" />
// Supertonic 3 inference on the GPU, off the main thread. Built into
// public/vendor/supertonic/supertonic-worker.js by scripts/vendor-supertonic.mjs;
// not imported by app code.
//
// ONNX Runtime comes from the copy vendor-kokoro.mjs already puts in
// public/vendor/kokoro/ (its bundle carries the WebGPU provider and its .wasm
// sits beside it), loaded by URL so this file stays small and there is one
// copy of the runtime for every engine.
import { cachedModelBytes } from './piper-model-cache'
import { preprocessText, textToIds } from './supertonic-text'
import { SUPERTONIC_CACHE } from './supertonic-model-cache'
import { SUPERTONIC_MODEL_FILES, supertonicStyleName } from './supertonic-voices'

type Tensor = { data: ArrayLike<number> & { length: number } }
type Session = { run(feeds: Record<string, unknown>): Promise<Record<string, Tensor>> }
type Ort = {
  env: { wasm: { wasmPaths: string } }
  Tensor: new (type: 'int64' | 'float32', data: BigInt64Array | Float32Array, dims: number[]) => unknown
  InferenceSession: { create(bytes: Uint8Array, options: { executionProviders: string[] }): Promise<Session> }
}
type Config = { ae: { sample_rate: number; base_chunk_size: number }; ttl: { chunk_compress_factor: number; latent_dim: number } }
type Style = { ttl: unknown; dp: unknown }

type Req =
  | { id: string; type: 'load'; payload: { base: string } }
  | { id: string; type: 'speak'; payload: { text: string; voiceId: string; steps: number; speed: number } }

let ort: Ort
let base = ''
let sessions: { dp: Session; te: Session; ve: Session; vo: Session } | null = null
let config: Config
let indexer: number[]
const styles = new Map<string, Style>()

async function cachedJson<T>(cache: Cache, url: string): Promise<T> {
  const bytes = await cachedModelBytes(cache, url, fetch, () => {})
  return JSON.parse(new TextDecoder().decode(bytes)) as T
}

async function load(root: string): Promise<void> {
  const ortUrl = new URL('../kokoro/ort.bundle.min.mjs', import.meta.url).href
  ort = (await import(/* webpackIgnore: true */ ortUrl)) as Ort
  ort.env.wasm.wasmPaths = new URL('../kokoro/', import.meta.url).href
  base = root
  const cache = await caches.open(SUPERTONIC_CACHE)
  // One bar over the four files, weighted by size.
  const totalMb = SUPERTONIC_MODEL_FILES.reduce((s, f) => s + f.mb, 0)
  let doneMb = 0
  const created: Session[] = []
  for (const file of SUPERTONIC_MODEL_FILES) {
    const bytes = await cachedModelBytes(cache, `${root}/${file.path}`, fetch, (fraction) =>
      self.postMessage({ type: 'progress', fraction: (doneMb + fraction * file.mb) / totalMb }),
    )
    doneMb += file.mb
    // WebGPU only: with no GPU this throws and the panel says so, rather than
    // quietly running 6x slower on the processor under a GPU mark.
    created.push(await ort.InferenceSession.create(bytes, { executionProviders: ['webgpu'] }))
  }
  sessions = { dp: created[0], te: created[1], ve: created[2], vo: created[3] }
  config = await cachedJson<Config>(cache, `${root}/onnx/tts.json`)
  indexer = await cachedJson<number[]>(cache, `${root}/onnx/unicode_indexer.json`)
}

async function style(voiceId: string): Promise<Style> {
  let s = styles.get(voiceId)
  if (!s) {
    const cache = await caches.open(SUPERTONIC_CACHE)
    const json = await cachedJson<{ style_ttl: { data: unknown[]; dims: number[] }; style_dp: { data: unknown[]; dims: number[] } }>(
      cache,
      `${base}/voice_styles/${supertonicStyleName(voiceId)}.json`,
    )
    const tensor = (x: { data: unknown[]; dims: number[] }) => new ort.Tensor('float32', Float32Array.from(x.data.flat(Infinity) as number[]), x.dims)
    s = { ttl: tensor(json.style_ttl), dp: tensor(json.style_dp) }
    styles.set(voiceId, s)
  }
  return s
}

const f32 = (data: Float32Array, dims: number[]) => new ort.Tensor('float32', data, dims)

function normal(): number {
  const u1 = Math.max(1e-10, Math.random())
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * Math.random())
}

async function speak(text: string, voiceId: string, steps: number, speed: number): Promise<{ audio: Float32Array; sampleRate: number }> {
  if (!sessions) throw new Error('speak before load')
  const { dp, te, ve, vo } = sessions
  const st = await style(voiceId)
  const sampleRate = config.ae.sample_rate
  const chunk = config.ae.base_chunk_size * config.ttl.chunk_compress_factor
  const latentDim = config.ttl.latent_dim * config.ttl.chunk_compress_factor

  const ids = textToIds(preprocessText(text), indexer)
  const L = ids.length
  const idsT = new ort.Tensor('int64', ids, [1, L])
  const maskT = f32(new Float32Array(L).fill(1), [1, 1, L])
  const seconds = (await dp.run({ text_ids: idsT, style_dp: st.dp, text_mask: maskT })).duration.data[0] / speed
  const emb = (await te.run({ text_ids: idsT, style_ttl: st.ttl, text_mask: maskT })).text_emb

  const latentLen = Math.floor((Math.floor(seconds * sampleRate) + chunk - 1) / chunk)
  let latent: ArrayLike<number> = Float32Array.from({ length: latentDim * latentLen }, normal)
  const latentMask = f32(new Float32Array(latentLen).fill(1), [1, 1, latentLen])
  const total = f32(new Float32Array([steps]), [1])
  for (let step = 0; step < steps; step++) {
    const out = await ve.run({
      noisy_latent: f32(latent as Float32Array, [1, latentDim, latentLen]),
      text_emb: emb,
      style_ttl: st.ttl,
      text_mask: maskT,
      latent_mask: latentMask,
      total_step: total,
      current_step: f32(new Float32Array([step]), [1]),
    })
    latent = out.denoised_latent.data
  }
  const wav = (await vo.run({ latent: f32(latent as Float32Array, [1, latentDim, latentLen]) })).wav_tts.data
  // The vocoder pads to a whole latent chunk; keep what the sentence took.
  return { audio: Float32Array.from(wav as Float32Array).subarray(0, Math.floor(seconds * sampleRate)), sampleRate }
}

self.onmessage = async (event: MessageEvent<Req>) => {
  const msg = event.data
  try {
    if (msg.type === 'load') {
      await load(msg.payload.base)
      self.postMessage({ id: msg.id, type: 'loaded' })
      return
    }
    const { audio, sampleRate } = await speak(msg.payload.text, msg.payload.voiceId, msg.payload.steps, msg.payload.speed)
    // Transferred, not copied.
    const copy = audio.slice()
    self.postMessage({ id: msg.id, type: 'spoken', audio: copy, sampleRate }, [copy.buffer])
  } catch (err) {
    const e = err as Error
    self.postMessage({ id: (msg as { id?: string }).id, type: 'error', name: e?.name ?? 'Error', message: e?.message ?? String(err) })
  }
}
