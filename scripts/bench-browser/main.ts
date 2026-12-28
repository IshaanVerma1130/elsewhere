/**
 * In-browser generation-time benchmark: Piper (the app's own worker and
 * provider) against Supertonic 3 on WASM and WebGPU. See build.mjs.
 *
 * Wall time of one synthesize call on text already in memory; the first call
 * is "cold" (WebGPU compiles its shaders there), then `runs` warm calls whose
 * median is reported. RTF is seconds spent per second of audio.
 */
import { encodeMp3 } from '../../lib/audio/mp3'
import { PiperTtsProvider } from '../../lib/adapters/tts/piper'
import { createPiperWorkerLoader, spawnPiperWorker } from '../../lib/adapters/tts/piper-worker-loader'

const params = new URLSearchParams(location.search)
const RUNS = Number(params.get('runs') ?? 3)
const PIPER_VOICE = params.get('piper') ?? 'en_US-ljspeech-medium'
const ONLY = params.get('only') // e.g. "piper", "st-wasm", "st-webgpu"
const STEPS = (params.get('steps') ?? '8,4').split(',').map(Number)

const SHORT =
  'The Count’s eyes gleamed, and he said: “Listen to them--the children of the night. What music they make!”'
const LONG = [
  'This morning, I took a walk in the park, and the sound of the birds and the breeze was so pleasant that I stopped for a long time just to listen.',
  'The road wound down through the valley, past the mill and the dark line of firs, and by the time we reached the village the lamps were already lit.',
  'Nobody spoke at supper. The old woman kept her eyes on the fire, and the clock on the mantel ticked on as though nothing in the house had changed.',
  'When morning came, the fog had lifted from the river, and for the first time in many days he could see the far bank clearly.',
].join(' ')
const TEXTS = [
  { name: 'short', text: SHORT },
  { name: 'long', text: LONG },
]

type Row = {
  engine: string
  text: string
  chars: number
  loadMs: number
  coldMs: number
  warmMs: number[]
  medianMs: number
  audioS: number
  rtf: number
  mp3: string // base64
}

const $ = (id: string) => document.getElementById(id)!
const log = (s: string) => {
  $('log').textContent += s + '\n'
  console.log(s)
}
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!
const b64 = (u: Uint8Array) => {
  let s = ''
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000))
  return btoa(s)
}
const toInt16 = (f: Float32Array) => Int16Array.from(f, (x) => Math.max(-32768, Math.min(32767, Math.round(x * 32767))))

const rows: Row[] = []

async function cell(
  engine: string,
  textName: string,
  text: string,
  loadMs: number,
  fn: () => Promise<{ audioS: number; pcm: Int16Array; rate: number }>,
) {
  let t = performance.now()
  await fn()
  const coldMs = performance.now() - t
  const warmMs: number[] = []
  let last!: Awaited<ReturnType<typeof fn>>
  for (let i = 0; i < RUNS; i++) {
    t = performance.now()
    last = await fn()
    warmMs.push(performance.now() - t)
  }
  const medianMs = median(warmMs)
  const row: Row = {
    engine, text: textName, chars: text.length, loadMs, coldMs, warmMs, medianMs,
    audioS: last.audioS, rtf: medianMs / 1000 / last.audioS,
    mp3: b64(encodeMp3(last.pcm, last.rate)),
  }
  rows.push(row)
  const tr = document.createElement('tr')
  for (const v of [engine, textName, (loadMs / 1000).toFixed(1), (coldMs / 1000).toFixed(2), (medianMs / 1000).toFixed(2), row.audioS.toFixed(1), `${row.rtf.toFixed(3)} (${(1 / row.rtf).toFixed(1)}x)`]) {
    const td = document.createElement('td')
    td.textContent = v
    tr.append(td)
  }
  $('tbl').querySelector('tbody')!.append(tr)
  log(`${engine} ${textName}: cold ${(coldMs / 1000).toFixed(2)}s warm ${(medianMs / 1000).toFixed(2)}s [${warmMs.map((m) => (m / 1000).toFixed(2)).join(', ')}] audio ${row.audioS.toFixed(1)}s`)
}

type Reply = { id: number; error?: string; loadMs?: number; ms?: number; wav?: Float32Array; audioS?: number; sampleRate?: number }

function stWorker() {
  const w = new Worker('/bench/st-worker.js', { type: 'module' })
  let n = 0
  const call = (msg: object, transfer: Transferable[] = []) =>
    new Promise<Reply>((resolve, reject) => {
      const id = (n += 1)
      const on = (e: MessageEvent<Reply>) => {
        if (e.data.id !== id) return
        w.removeEventListener('message', on)
        e.data.error ? reject(new Error(e.data.error)) : resolve(e.data)
      }
      w.addEventListener('message', on)
      w.addEventListener('error', (e) => reject(new Error(e.message)), { once: true })
      w.postMessage({ id, ...msg }, transfer)
    })
  return { call, terminate: () => w.terminate() }
}

async function runPiper() {
  const t0 = performance.now()
  const loader = createPiperWorkerLoader(spawnPiperWorker)
  const provider = new PiperTtsProvider({ loader })
  await provider.load(PIPER_VOICE)
  const loadMs = performance.now() - t0
  for (const { name, text } of TEXTS) {
    await cell(`Piper ${PIPER_VOICE.split('-')[1]} (app worker, WASM CPU)`, name, text, loadMs, async () => {
      const { pcm, sampleRate } = await provider.synthesize(text, PIPER_VOICE)
      return { audioS: pcm.length / sampleRate, pcm, rate: sampleRate }
    })
  }
  provider.dispose()
}

async function runSupertonic(ep: 'wasm' | 'webgpu') {
  const w = stWorker()
  const { loadMs } = await w.call({ type: 'load', ep, base: '/bench/assets' })
  log(`Supertonic ${ep} loaded in ${((loadMs ?? 0) / 1000).toFixed(1)}s`)
  for (const steps of STEPS) {
    for (const { name, text } of TEXTS) {
      await cell(`Supertonic 3 ${ep === 'wasm' ? 'WASM CPU' : 'WebGPU'}, ${steps} steps`, name, text, loadMs ?? 0, async () => {
        const r = await w.call({ type: 'synth', text, lang: 'en', steps, speed: 1.05 })
        return { audioS: r.audioS!, pcm: toInt16(r.wav!), rate: r.sampleRate! }
      })
    }
  }
  w.terminate()
}

async function main() {
  $('run').setAttribute('disabled', '')
  const gpu = (navigator as { gpu?: { requestAdapter(): Promise<{ info?: Record<string, string> } | null> } }).gpu
  const adapter = gpu ? await gpu.requestAdapter() : null
  const env = { ua: navigator.userAgent, cores: navigator.hardwareConcurrency, isolated: crossOriginIsolated, webgpu: adapter ? { ...(adapter.info ?? {}) } : null, runs: RUNS }
  $('env').textContent = JSON.stringify(env)
  try {
    if (!ONLY || ONLY === 'piper') await runPiper()
    if (!ONLY || ONLY === 'st-wasm') await runSupertonic('wasm')
    if (!ONLY || ONLY === 'st-webgpu') await runSupertonic('webgpu')
    log('DONE')
  } catch (e) {
    log(`ERROR ${(e as Error).stack ?? e}`)
  }
  ;(window as unknown as { __bench: unknown }).__bench = { env, rows }
  const res = await fetch(`/__save/bench-${ONLY ?? 'all'}.json`, { method: 'POST', body: JSON.stringify({ env, rows }) })
  log(res.ok ? 'results saved' : `save failed ${res.status}`)
}

$('run').addEventListener('click', () => void main())
if (params.get('auto')) void main()
