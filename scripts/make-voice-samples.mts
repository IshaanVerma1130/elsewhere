/**
 * Writes the voice audition clips: one sentence in each Kokoro voice, to
 * public/voices/kokoro/<voiceId>.mp3. See docs/voice-samples.md.
 *
 *     npx tsx scripts/make-voice-samples.mts
 *
 * Runs headless, in Node. kokoro-js's own package `exports` resolve to its
 * Node build (scripts/vendor-kokoro.mjs explains why that is a problem for
 * the browser and not here), which runs the model on onnxruntime-node's CPU
 * backend - no WebGPU, no browser.
 *
 * The clips must sound like what a reader will actually be given, or the
 * audition is a lie. So nothing about the voice is decided here: the model
 * id, the dtype, the voice list, the text handling and the encoder are all
 * the app's own, imported rather than restated -
 *
 *   - the dtype is KOKORO_BACKEND's, q4, which is what every reader gets;
 *   - the audio goes through KokoroTtsProvider.synthesize, the same method
 *     the browser runner calls, so silence trimming and PCM conversion are
 *     identical;
 *   - encodeMp3 is the encoder the runner uses, at its default 64 kbps mono.
 *
 * Only the runtime differs: onnxruntime-node here, onnxruntime-web's WASM
 * build in the browser. Same weights at the same precision; the difference
 * is floating-point rounding, not a different voice.
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import * as lamejs from '@breezystack/lamejs'
import { KokoroTTS } from 'kokoro-js'
import { KokoroTtsProvider, type KokoroLike } from '../lib/adapters/tts/kokoro'
import { KOKORO_MODEL_ID, KOKORO_BACKEND } from '../lib/adapters/tts/kokoro-backend'
import { KOKORO_VOICES } from '../lib/adapters/tts/kokoro-voices'

// This package has no "type": "module", so tsx compiles lib/audio/mp3.ts as
// CommonJS, and its `import { Mp3Encoder }` becomes a require() - which
// lamejs's exports map answers with an IIFE build that exports nothing. The
// failure reads "Mp3Encoder is not a constructor" and names neither cause.
// Hand require() the ES module this file already imported, before mp3.ts
// loads, so the encoder is the same code the app bundles.
const require = createRequire(import.meta.url)
const lamejsCjs = require.resolve('@breezystack/lamejs')
require(lamejsCjs)
require.cache[lamejsCjs]!.exports = lamejs
const { encodeMp3, mp3DurationMs } = await import('../lib/audio/mp3')

/**
 * Verbatim from The Real Princess, the sample book's first tale
 * (public/sample/sample.json, chunk 1). Prose rather than a pangram: a
 * narrator is chosen for how they carry a comma and a clause, not for
 * coverage of phonemes. Change it here and in docs/voice-samples.md.
 */
const SENTENCE = 'But he was very sad, because he wanted to marry a real Princess.'

const OUT_DIR = path.join(process.cwd(), 'public', 'voices', 'kokoro')

const backend = KOKORO_BACKEND

const provider = new KokoroTtsProvider({
  loader: async (b) => {
    const tts = await KokoroTTS.from_pretrained(KOKORO_MODEL_ID, {
      dtype: b.dtype,
      device: 'cpu',
    })
    return tts as unknown as KokoroLike
  },
})

console.log(`model ${KOKORO_MODEL_ID}, dtype ${backend.dtype}, device cpu`)
console.log(`"${SENTENCE}"`)
await mkdir(OUT_DIR, { recursive: true })

let total = 0
for (const voice of KOKORO_VOICES) {
  const { pcm, sampleRate } = await provider.synthesize(SENTENCE, voice.id)
  const mp3 = encodeMp3(pcm, sampleRate)
  const ms = mp3DurationMs(mp3)
  if (ms === null) throw new Error(`${voice.id}: encoder output did not parse as MP3 frames`)
  await writeFile(path.join(OUT_DIR, `${voice.id}.mp3`), mp3)
  total += mp3.length
  console.log(
    `${voice.id.padEnd(12)} ${(mp3.length / 1024).toFixed(1).padStart(5)} KB  ${(ms / 1000).toFixed(2)} s`,
  )
}
console.log(`${KOKORO_VOICES.length} clips, ${(total / 1024).toFixed(1)} KB total`)
