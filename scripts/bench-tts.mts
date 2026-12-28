/**
 * Generation-time benchmark: Piper (the app's own engine) against Supertonic 3
 * on CPU and on the Mac's GPU (onnxruntime's CoreML provider).
 *
 *     SUPERTONIC_HELPER=/path/to/supertonic-nodejs SUPERTONIC_ASSETS=/path/to/supertonic-assets \
 *       npx tsx scripts/bench-tts.mts [--runs 5] [--out results.json] [--wav-dir dir]
 *
 * SUPERTONIC_HELPER holds Supertone's nodejs/helper.js (patched to pass
 * executionProviders; upstream throws "GPU mode is not supported yet") with
 * its node_modules. SUPERTONIC_ASSETS holds onnx/ and voice_styles/ from
 * huggingface.co/supertone-oss-archive/supertonic-3.
 *
 * What is measured: wall time of one synthesize call on text that is already
 * in memory, so phonemizing, inference and vocoding count and model loading
 * does not. The first call is reported separately as "cold" because CoreML
 * compiles its graph there. Real-time factor (RTF) is seconds spent per
 * second of audio, so lower is faster and 0.1 means 10x real time.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import * as ortWeb from 'onnxruntime-web'
import { phonemize } from 'phonemizer'
import { PiperTtsProvider } from '../lib/adapters/tts/piper'
import { createPiperEngine, type PiperConfig } from '../lib/adapters/tts/piper-engine'
import { exposePiperDurations } from '../lib/adapters/tts/piper-onnx-patch'
import { piperModelUrl } from '../lib/adapters/tts/piper-model-cache'

const argv = process.argv.slice(2)
const flag = (name: string, fallback: string) => {
  const i = argv.indexOf(`--${name}`)
  return i >= 0 ? argv[i + 1]! : fallback
}
const RUNS = Number(flag('runs', '5'))
const WAV_DIR = flag('wav-dir', '')
const OUT = flag('out', '')
const PIPER_VOICE = flag('piper-voice', 'en_US-ljspeech-medium')
const HELPER = process.env.SUPERTONIC_HELPER
const ASSETS = process.env.SUPERTONIC_ASSETS
if (!HELPER || !ASSETS) throw new Error('Set SUPERTONIC_HELPER and SUPERTONIC_ASSETS (see the header of this file).')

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

type Result = {
  engine: string
  text: string
  chars: number
  loadMs: number
  coldMs: number
  warmMs: number[]
  medianMs: number
  audioS: number
  rtf: number
}
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!

/** Runs `fn` once cold, then RUNS times warm; fn returns seconds of audio. */
async function measure(
  engine: string,
  textName: string,
  text: string,
  loadMs: number,
  fn: () => Promise<{ audioS: number; save?: (file: string) => Promise<void> }>,
): Promise<Result> {
  let t = performance.now()
  const cold = await fn()
  const coldMs = performance.now() - t
  const warmMs: number[] = []
  let last = cold
  for (let i = 0; i < RUNS; i++) {
    t = performance.now()
    last = await fn()
    warmMs.push(performance.now() - t)
  }
  if (WAV_DIR && last.save) {
    await mkdir(WAV_DIR, { recursive: true })
    await last.save(path.join(WAV_DIR, `${engine.replace(/[^a-z0-9]+/gi, '_')}-${textName}.wav`))
  }
  const medianMs = median(warmMs)
  const r = { engine, text: textName, chars: text.length, loadMs, coldMs, warmMs, medianMs, audioS: last.audioS, rtf: medianMs / 1000 / last.audioS }
  console.log(
    `${engine.padEnd(26)} ${textName.padEnd(6)} load ${(loadMs / 1000).toFixed(1).padStart(5)}s  cold ${(coldMs / 1000).toFixed(2).padStart(6)}s  warm ${(medianMs / 1000).toFixed(2).padStart(6)}s  audio ${last.audioS.toFixed(1).padStart(5)}s  RTF ${r.rtf.toFixed(3)} (${(1 / r.rtf).toFixed(1)}x)`,
  )
  return r
}

function wav16(pcm: Int16Array, rate: number): Buffer {
  const b = Buffer.alloc(44 + pcm.length * 2)
  b.write('RIFF', 0); b.writeUInt32LE(36 + pcm.length * 2, 4); b.write('WAVEfmt ', 8)
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22)
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34)
  b.write('data', 36); b.writeUInt32LE(pcm.length * 2, 40)
  Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength).copy(b, 44)
  return b
}

console.log(`${os.cpus()[0]?.model}, node ${process.version}, ${RUNS} warm runs per cell\n`)
const results: Result[] = []

// ---- Piper: the app's engine, onnxruntime-web's wasm build -----------------
{
  const cache = path.join(os.tmpdir(), 'piper-samples-cache')
  await mkdir(cache, { recursive: true })
  const cached = async (url: string) => {
    const file = path.join(cache, path.basename(url))
    if (!existsSync(file)) {
      const res = await fetch(url)
      if (!res.ok) throw new Error(`${url}: ${res.status}`)
      await writeFile(file, new Uint8Array(await res.arrayBuffer()))
    }
    return new Uint8Array(await readFile(file))
  }
  const t0 = performance.now()
  const url = piperModelUrl(PIPER_VOICE)
  const config = JSON.parse(new TextDecoder().decode(await cached(`${url}.json`))) as PiperConfig
  const { model, durations } = exposePiperDurations(await cached(url))
  const session = await ortWeb.InferenceSession.create(model, { executionProviders: ['wasm'] })
  const engine = createPiperEngine({ ort: ortWeb, session, config, espeak: phonemize, durations })
  const provider = new PiperTtsProvider({ loader: async () => engine })
  const loadMs = performance.now() - t0
  for (const { name, text } of TEXTS) {
    results.push(
      await measure(`Piper ${PIPER_VOICE.split('-')[1]} (wasm CPU)`, name, text, loadMs, async () => {
        const { pcm, sampleRate } = await provider.synthesize(text, PIPER_VOICE)
        return { audioS: pcm.length / sampleRate, save: (f) => writeFile(f, wav16(pcm, sampleRate)) }
      }),
    )
  }
}

// ---- Supertonic 3: Supertone's Node helper, onnxruntime-node ---------------
const helper = await import(path.join(HELPER, 'helper.js'))
for (const gpu of [false, true]) {
  const label = gpu ? 'CoreML GPU/ANE' : 'CPU'
  const t0 = performance.now()
  const tts = await helper.loadTextToSpeech(path.join(ASSETS, 'onnx'), gpu)
  const style = helper.loadVoiceStyle([path.join(ASSETS, 'voice_styles', 'M1.json')])
  const loadMs = performance.now() - t0
  for (const steps of [8, 4]) {
    for (const { name, text } of TEXTS) {
      results.push(
        await measure(`Supertonic3 ${label} s${steps}`, name, text, loadMs, async () => {
          const { wav, duration } = await tts.call(text, 'en', style, steps, 1.05)
          const audioS = duration[0] as number
          return {
            audioS,
            save: async (f: string) => helper.writeWavFile(f, wav.slice(0, Math.floor(tts.sampleRate * audioS)), tts.sampleRate),
          }
        }),
      )
    }
  }
}

if (OUT) await writeFile(OUT, JSON.stringify(results, null, 2))
process.exit(0)
