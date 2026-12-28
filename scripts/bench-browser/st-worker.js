// Supertonic 3 inference in a worker, on onnxruntime-web: 'wasm' (CPU) or
// 'webgpu'. A port of Supertone's nodejs/helper.js (MIT) with flat typed
// arrays in place of nested JS arrays, so the JS around the model is not what
// gets timed. Batch size 1. One load per worker; terminate it to free the GPU.
import * as ort from '/vendor/kokoro/ort.bundle.min.mjs'

ort.env.wasm.wasmPaths = '/vendor/kokoro/'

const LANGS = new Set(['en', 'ko', 'ja', 'ar', 'bg', 'cs', 'da', 'de', 'el', 'es', 'et', 'fi', 'fr', 'hi', 'hr', 'hu', 'id', 'it', 'lt', 'lv', 'nl', 'pl', 'pt', 'ro', 'ru', 'sk', 'sl', 'sv', 'tr', 'uk', 'vi', 'na'])
let S = null

function preprocess(text, lang) {
  text = text.normalize('NFKD')
  text = text.replace(/[\u{1F600}-\u{1FAFF}\u{2600}-\u{27BF}\u{1F1E6}-\u{1F1FF}]+/gu, '')
  const rep = { '–': '-', '‑': '-', '—': '-', _: ' ', '“': '"', '”': '"', '‘': "'", '’': "'", '´': "'", '`': "'", '[': ' ', ']': ' ', '|': ' ', '/': ' ', '#': ' ', '→': ' ', '←': ' ' }
  for (const [k, v] of Object.entries(rep)) text = text.replaceAll(k, v)
  text = text.replace(/[♥☆♡©\\]/g, '')
  for (const [k, v] of Object.entries({ '@': ' at ', 'e.g.,': 'for example, ', 'i.e.,': 'that is, ' })) text = text.replaceAll(k, v)
  text = text.replace(/ ,/g, ',').replace(/ \./g, '.').replace(/ !/g, '!').replace(/ \?/g, '?').replace(/ ;/g, ';').replace(/ :/g, ':').replace(/ '/g, "'")
  while (text.includes('""')) text = text.replace('""', '"')
  while (text.includes("''")) text = text.replace("''", "'")
  text = text.replace(/\s+/g, ' ').trim()
  if (!/[.!?;:,'")\]}…。」』】〉》›»]$/.test(text)) text += '.'
  if (!LANGS.has(lang)) throw new Error(`Invalid language: ${lang}`)
  return `<${lang}>${text}</${lang}>`
}

function chunkText(text, maxLen) {
  const chunks = []
  for (let p of text.trim().split(/\n\s*\n+/).filter((x) => x.trim())) {
    p = p.trim()
    const sentences = p.split(/(?<!Mr\.|Mrs\.|Ms\.|Dr\.|Prof\.|Sr\.|Jr\.|Ph\.D\.|etc\.|e\.g\.|i\.e\.|vs\.|Inc\.|Ltd\.|Co\.|Corp\.|St\.|Ave\.|Blvd\.)(?<!\b[A-Z]\.)(?<=[.!?])\s+/)
    let cur = ''
    for (const s of sentences) {
      if (cur.length + s.length + 1 <= maxLen) cur += (cur ? ' ' : '') + s
      else {
        if (cur) chunks.push(cur.trim())
        cur = s
      }
    }
    if (cur) chunks.push(cur.trim())
  }
  return chunks
}

const f32 = (data, dims) => new ort.Tensor('float32', data, dims)

async function load({ ep, base }) {
  const t0 = performance.now()
  const opts = { executionProviders: [ep] }
  const get = async (p) => (await fetch(`${base}/${p}`)).arrayBuffer()
  const names = ['duration_predictor', 'text_encoder', 'vector_estimator', 'vocoder']
  const [dp, te, ve, vo] = await Promise.all(names.map(async (n) => ort.InferenceSession.create(new Uint8Array(await get(`onnx/${n}.onnx`)), opts)))
  const cfg = await (await fetch(`${base}/onnx/tts.json`)).json()
  const indexer = await (await fetch(`${base}/onnx/unicode_indexer.json`)).json()
  const style = await (await fetch(`${base}/voice_styles/M1.json`)).json()
  S = {
    dp, te, ve, vo, cfg, indexer,
    sampleRate: cfg.ae.sample_rate,
    chunkSize: cfg.ae.base_chunk_size * cfg.ttl.chunk_compress_factor,
    latentDim: cfg.ttl.latent_dim * cfg.ttl.chunk_compress_factor,
    ttl: f32(Float32Array.from(style.style_ttl.data.flat(Infinity)), style.style_ttl.dims),
    sdp: f32(Float32Array.from(style.style_dp.data.flat(Infinity)), style.style_dp.dims),
  }
  return performance.now() - t0
}

function normal() {
  const u1 = Math.max(1e-10, Math.random())
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * Math.random())
}

async function inferChunk(text, lang, steps, speed) {
  const processed = preprocess(text, lang)
  const L = processed.length
  const ids = new BigInt64Array(L)
  for (let i = 0; i < L; i++) ids[i] = BigInt(S.indexer[processed.charCodeAt(i)])
  const idsT = new ort.Tensor('int64', ids, [1, L])
  const maskT = f32(new Float32Array(L).fill(1), [1, 1, L])

  const dur = (await S.dp.run({ text_ids: idsT, style_dp: S.sdp, text_mask: maskT })).duration.data[0] / speed
  const emb = (await S.te.run({ text_ids: idsT, style_ttl: S.ttl, text_mask: maskT })).text_emb

  const latentLen = Math.floor((Math.floor(dur * S.sampleRate) + S.chunkSize - 1) / S.chunkSize)
  let latent = new Float32Array(S.latentDim * latentLen)
  for (let i = 0; i < latent.length; i++) latent[i] = normal()
  const lmaskT = f32(new Float32Array(latentLen).fill(1), [1, 1, latentLen])
  const totalT = f32(new Float32Array([steps]), [1])
  for (let step = 0; step < steps; step++) {
    const out = await S.ve.run({
      noisy_latent: f32(latent, [1, S.latentDim, latentLen]),
      text_emb: emb,
      style_ttl: S.ttl,
      text_mask: maskT,
      latent_mask: lmaskT,
      total_step: totalT,
      current_step: f32(new Float32Array([step]), [1]),
    })
    latent = out.denoised_latent.data
  }
  const wav = (await S.vo.run({ latent: f32(latent, [1, S.latentDim, latentLen]) })).wav_tts.data
  return { wav: Float32Array.from(wav), dur }
}

async function synth({ text, lang, steps, speed }) {
  const t0 = performance.now()
  const parts = chunkText(text, lang === 'ko' || lang === 'ja' ? 120 : 300)
  const silence = Math.floor(0.3 * S.sampleRate)
  const waves = []
  let total = 0
  let audioS = 0
  for (const part of parts) {
    const { wav, dur } = await inferChunk(part, lang, steps, speed)
    if (waves.length) { waves.push(new Float32Array(silence)); total += silence; audioS += 0.3 }
    waves.push(wav)
    total += wav.length
    audioS += dur
  }
  const out = new Float32Array(total)
  let o = 0
  for (const w of waves) { out.set(w, o); o += w.length }
  // The model pads to a whole latent chunk; keep what it was asked to say.
  const keep = out.subarray(0, Math.floor(audioS * S.sampleRate))
  return { ms: performance.now() - t0, wav: keep, audioS, sampleRate: S.sampleRate }
}

self.onmessage = async ({ data }) => {
  try {
    if (data.type === 'load') self.postMessage({ id: data.id, loadMs: await load(data) })
    else if (data.type === 'synth') {
      const r = await synth(data)
      self.postMessage({ id: data.id, ...r }, [r.wav.buffer])
    }
  } catch (e) {
    self.postMessage({ id: data.id, error: `${e?.name}: ${e?.message ?? e}` })
  }
}
