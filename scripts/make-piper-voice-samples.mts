/**
 * Writes the Piper audition clips: one passage in each Piper voice, to
 * public/voices/piper/<voiceId>.mp3. See docs/voice-samples.md.
 *
 * The passage is from Bram Stoker's Dracula, chapter 2 (Project Gutenberg
 * #345, public domain), where the wolves howl outside the castle. It is
 * copied verbatim, quote marks and `--` included, and opens on words rather
 * than a date or number, which a narrator's first syllable should not be.
 *
 *     npx tsx scripts/make-piper-voice-samples.mts          # voices with no clip yet
 *     npx tsx scripts/make-piper-voice-samples.mts --all    # every voice, remade
 *
 * A voice in another language speaks a short greeting in its own language
 * (GREETINGS below), phonemized by the full eSpeak NG the worker uses for
 * those voices; the English voices speak the Dracula passage. The greetings
 * were written for this and have had no native read.
 *
 * The clips must sound like what a reader will be given, so nothing about
 * the voice is decided here. The model is the stock file from Hugging Face,
 * patched by exposePiperDurations exactly as the worker does; the phonemizer
 * is the same `phonemizer` package; the audio goes through
 * PiperTtsProvider.synthesize and encodeMp3, the runner's own path. Only the
 * runtime differs: onnxruntime-web's Node build here, its browser WASM
 * build for a reader - the same kernels.
 *
 * Models are kept in the OS temp directory between runs (about 2.6 GB for
 * all 38), so a second run downloads nothing.
 */
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import * as lamejs from '@breezystack/lamejs'
import * as ort from 'onnxruntime-web'
import { phonemize } from 'phonemizer'
import ESpeakNg from 'espeak-ng'
import { createEspeakNg, type EspeakNgFactory } from '../lib/adapters/tts/espeak-ng'
import type { Espeak } from '../lib/adapters/tts/piper-phonemize'
import { PiperTtsProvider } from '../lib/adapters/tts/piper'
import { createPiperEngine, type PiperConfig, type PiperEngine } from '../lib/adapters/tts/piper-engine'
import { exposePiperDurations } from '../lib/adapters/tts/piper-onnx-patch'
import { piperModelUrl } from '../lib/adapters/tts/piper-model-cache'
import { PIPER_VOICES } from '../lib/adapters/tts/piper-voices'

// Same shim as make-voice-samples.mts, for the same reason: this package has
// no "type": "module", so tsx compiles lib/audio/mp3.ts as CommonJS, and its
// `import { Mp3Encoder }` becomes a require() - which lamejs's exports map
// answers with an IIFE build that exports nothing. The failure reads
// "Mp3Encoder is not a constructor" and names neither cause. Hand require()
// the ES module this file already imported, before mp3.ts loads, so the
// encoder is the same code the app bundles.
const require = createRequire(import.meta.url)
const lamejsCjs = require.resolve('@breezystack/lamejs')
require(lamejsCjs)
require.cache[lamejsCjs]!.exports = lamejs
const { encodeMp3, mp3DurationMs } = await import('../lib/audio/mp3')

/** About 6 s spoken: long enough to hear a voice carry a comma and a clause. */
const SENTENCE =
  'The Count\u2019s eyes gleamed, and he said: \u201CListen to them--the children of the night. What music they make!\u201D'

/** One short greeting per language, "Hello. This is my voice. I can read your book aloud." */
const GREETINGS: Record<string, string> = {
  bg: 'Здравейте. Това е моят глас. Мога да чета книгата ви на глас.',
  bn: 'নমস্কার। এটা আমার কণ্ঠস্বর। আমি আপনার বইটি জোরে পড়ে শোনাতে পারি।',
  ca: 'Hola. Aquesta és la meva veu. Puc llegir el teu llibre en veu alta.',
  cs: 'Dobrý den. Tohle je můj hlas. Dokážu vám nahlas přečíst vaši knihu.',
  de: 'Guten Tag. Das ist meine Stimme. Ich kann Ihnen Ihr Buch vorlesen.',
  el: 'Γεια σας. Αυτή είναι η φωνή μου. Μπορώ να σας διαβάσω το βιβλίο σας φωναχτά.',
  es: 'Hola. Esta es mi voz. Puedo leerte tu libro en voz alta.',
  et: 'Tere. See on minu hääl. Ma oskan sulle sinu raamatut ette lugeda.',
  fi: 'Hei. Tämä on minun ääneni. Voin lukea kirjasi ääneen.',
  fr: 'Bonjour. Voici ma voix. Je peux vous lire votre livre à voix haute.',
  hu: 'Jó napot. Ez az én hangom. Fel tudom olvasni a könyvét.',
  it: 'Buongiorno. Questa è la mia voce. Posso leggerti il tuo libro ad alta voce.',
  kk: 'Сәлеметсіз бе. Бұл менің дауысым. Мен сіздің кітабыңызды дауыстап оқи аламын.',
  ne: 'नमस्ते। यो मेरो आवाज हो। म तपाईंको किताब ठूलो स्वरमा पढ्न सक्छु।',
  nl: 'Goedendag. Dit is mijn stem. Ik kan uw boek voor u voorlezen.',
  no: 'God dag. Dette er stemmen min. Jeg kan lese boken din høyt.',
  pl: 'Dzień dobry. To jest mój głos. Mogę przeczytać twoją książkę na głos.',
  pt: 'Olá. Esta é a minha voz. Posso ler o seu livro em voz alta.',
  ro: 'Bună ziua. Aceasta este vocea mea. Pot să vă citesc cartea cu voce tare.',
  ru: 'Здравствуйте. Это мой голос. Я могу прочитать вашу книгу вслух.',
  sk: 'Dobrý deň. Toto je môj hlas. Viem vám nahlas prečítať vašu knihu.',
  sv: 'Hej. Det här är min röst. Jag kan läsa din bok högt.',
  uk: 'Доброго дня. Це мій голос. Я можу прочитати вашу книжку вголос.',
}
const textFor = (family: string) => GREETINGS[family] ?? SENTENCE

// The same two phonemizers the worker has: `phonemizer` for English, eSpeak NG
// with every language for the rest.
const espeakWasm = readFileSync(createRequire(import.meta.url).resolve('espeak-ng/dist/espeak-ng.wasm'))
let compiledEspeak: Promise<WebAssembly.Module> | null = null
const espeakNg = createEspeakNg(ESpeakNg as unknown as EspeakNgFactory, () => (compiledEspeak ??= WebAssembly.compile(espeakWasm)))
const espeak: Espeak = (text, language) => (language.startsWith('en') ? phonemize(text, language) : espeakNg(text, language))

const REMAKE_ALL = process.argv.includes('--all')
const OUT_DIR = path.join(process.cwd(), 'public', 'voices', 'piper')
const CACHE_DIR = path.join(os.tmpdir(), 'piper-samples-cache')

async function cached(url: string): Promise<Uint8Array> {
  const file = path.join(CACHE_DIR, path.basename(url))
  if (!existsSync(file)) {
    const res = await fetch(url)
    if (!res.ok) throw new Error(`${url}: ${res.status}`)
    await writeFile(file, new Uint8Array(await res.arrayBuffer()))
  }
  return new Uint8Array(await readFile(file))
}

await mkdir(OUT_DIR, { recursive: true })
await mkdir(CACHE_DIR, { recursive: true })
console.log(`"${SENTENCE}"`)

let total = 0
let timed = 0
let made = 0
for (const voice of PIPER_VOICES) {
  if (!REMAKE_ALL && existsSync(path.join(OUT_DIR, `${voice.id}.mp3`))) continue
  const modelUrl = piperModelUrl(voice.id)
  const config = JSON.parse(new TextDecoder().decode(await cached(`${modelUrl}.json`))) as PiperConfig
  const { model, durations } = exposePiperDurations(await cached(modelUrl))
  if (durations) timed += 1
  const session = await ort.InferenceSession.create(model, { executionProviders: ['wasm'] })
  const engine: PiperEngine = createPiperEngine({ ort, session, config, espeak, durations })
  const provider = new PiperTtsProvider({ loader: async () => engine })
  const { pcm, sampleRate } = await provider.synthesize(textFor(voice.family), voice.id)
  const mp3 = encodeMp3(pcm, sampleRate)
  const ms = mp3DurationMs(mp3)
  if (ms === null) throw new Error(`${voice.id}: encoder output did not parse as MP3 frames`)
  await writeFile(path.join(OUT_DIR, `${voice.id}.mp3`), mp3)
  total += mp3.length
  made += 1
  // A voice is spoken once, so its model is not kept: all of them are over 3 GB.
  await rm(path.join(CACHE_DIR, path.basename(modelUrl)), { force: true })
  console.log(`${voice.id.padEnd(36)} ${(mp3.length / 1024).toFixed(1).padStart(5)} KB  ${(ms / 1000).toFixed(2)} s`)
}
console.log(`${made} clips, ${(total / 1024).toFixed(1)} KB total, ${timed} with durations`)
// The client logger's flush timer would otherwise keep Node alive.
process.exit(0)
