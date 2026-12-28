/**
 * Rebuilds the public sample - public/sample/sample.json, audio/<n>.mp3 and
 * timings/<chunkId>.json - from public/sample/dracula.epub, narrated
 * in a free Piper voice. See docs/sample-book.md.
 *
 *     npx tsx scripts/build-piper-sample.mts ["<attribution line>"]
 *
 * The sample is a stranger's first impression of the product, so it is made
 * in a voice they will actually be given: a Piper voice, which every reader
 * runs on their own device for free. Kokoro is not in the free product.
 *
 * Every step is the app's own. The text is cut exactly as build-sample.mts
 * (and the ingest pipeline) cuts it; each passage is normalized by the rules
 * normalizer, as prepareChunk does for a reader without a Gemini key;
 * synthesized by PiperTtsProvider.synthesize; encoded by encodeMp3; timed by
 * mp3DurationMs; and its word timings mapped back onto the raw text by
 * toStoredTimings - the browser runner's path, so the read-along underlines
 * the sample exactly as it does a reader's own book.
 *
 * The model is cached in the OS temp directory (~63 MB, shared with
 * make-piper-voice-samples.mts), so a second run downloads nothing.
 */
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import * as lamejs from '@breezystack/lamejs'
import * as ort from 'onnxruntime-web'
import { phonemize } from 'phonemizer'
import { parseEpub } from '../lib/epub/parse'
import { chunkText } from '../lib/text/chunk'
import { prepareChapter } from '../lib/text/prepare'
import type { ManifestEntry } from '../lib/player/manifest'
import { PiperTtsProvider } from '../lib/adapters/tts/piper'
import { createPiperEngine, type PiperConfig } from '../lib/adapters/tts/piper-engine'
import { exposePiperDurations } from '../lib/adapters/tts/piper-onnx-patch'
import { piperModelUrl } from '../lib/adapters/tts/piper-model-cache'
import { NEW_BOOK_PIPER_VOICE } from '../lib/adapters/tts/piper-voices'
import { normalizeRulesWithMap } from '../lib/adapters/normalizer/mapped-text'
import { toStoredTimings } from '../lib/read-along/word-timing'

// See make-piper-voice-samples.mts: without this, tsx's CommonJS require()
// of lamejs gets an IIFE build that exports nothing, and the failure reads
// "Mp3Encoder is not a constructor".
const require = createRequire(import.meta.url)
const lamejsCjs = require.resolve('@breezystack/lamejs')
require(lamejsCjs)
require.cache[lamejsCjs]!.exports = lamejs
const { encodeMp3, mp3DurationMs } = await import('../lib/audio/mp3')

const VOICE = NEW_BOOK_PIPER_VOICE
const SAMPLE_DIR = path.join(process.cwd(), 'public', 'sample')
const AUDIO_DIR = path.join(SAMPLE_DIR, 'audio')
const TIMINGS_DIR = path.join(SAMPLE_DIR, 'timings')
const CACHE_DIR = path.join(os.tmpdir(), 'piper-samples-cache')

async function cached(url: string): Promise<Uint8Array> {
  const file = path.join(CACHE_DIR, path.basename(url))
  if (!existsSync(file)) {
    console.log(`downloading ${url}`)
    const res = await fetch(url)
    if (!res.ok) throw new Error(`${url}: ${res.status}`)
    await writeFile(file, new Uint8Array(await res.arrayBuffer()))
  }
  return new Uint8Array(await readFile(file))
}

/** The attribution already shipped, unless a new one is passed. */
async function attributionLine(): Promise<string> {
  if (process.argv[2]) return process.argv[2]
  try {
    const old = JSON.parse(await readFile(path.join(SAMPLE_DIR, 'sample.json'), 'utf8')) as { attribution?: string }
    return old.attribution ?? ''
  } catch {
    return ''
  }
}

await mkdir(CACHE_DIR, { recursive: true })
const attribution = await attributionLine()
const book = await parseEpub(new Uint8Array(await readFile(path.join(SAMPLE_DIR, 'dracula.epub'))))

const modelUrl = piperModelUrl(VOICE)
const config = JSON.parse(new TextDecoder().decode(await cached(`${modelUrl}.json`))) as PiperConfig
const { model, durations } = exposePiperDurations(await cached(modelUrl))
if (!durations) throw new Error(`${VOICE}: the model exposes no durations, so there would be no word timings`)
const session = await ort.InferenceSession.create(model, { executionProviders: ['wasm'] })
const engine = createPiperEngine({ ort, session, config, espeak: phonemize, durations })
const provider = new PiperTtsProvider({ loader: async () => engine })

// Old files go first: a book that shrank must not leave a stale <n>.mp3 or
// timings file behind for nothing to reference.
await rm(AUDIO_DIR, { recursive: true, force: true })
await rm(TIMINGS_DIR, { recursive: true, force: true })
await mkdir(AUDIO_DIR, { recursive: true })
await mkdir(TIMINGS_DIR, { recursive: true })

const chapters: unknown[] = []
const chunks: unknown[] = []
const blocks: Record<string, unknown> = {}
const entries: ManifestEntry[] = []

let index = 0
let audioBytes = 0
for (const chapter of book.chapters) {
  // As build-sample.mts: apparatus is dropped, not shipped and hidden.
  if (chapter.matter !== 'body') continue
  const id = `c${chapter.index}`
  chapters.push({ id, index: chapter.index, title: chapter.title, depth: chapter.depth })

  const prepared = prepareChapter(chapter.text, chapter.blocks)
  blocks[id] = prepared.blocks

  for (const piece of chunkText(prepared.text, { hardBreaks: prepared.hardBreaks })) {
    const chunkId = `${id}-${index}`
    chunks.push({
      id: chunkId, chapterId: id, index, rawText: piece.text,
      sentenceOffsets: piece.sentenceOffsets,
      charStart: piece.charStart, charEnd: piece.charEnd,
    })

    const spoken = normalizeRulesWithMap(piece.text)
    const { pcm, sampleRate, timings: words } = await provider.synthesize(spoken.text, VOICE)
    const mp3 = encodeMp3(pcm, sampleRate)
    const ms = mp3DurationMs(mp3)
    if (ms === null) throw new Error(`${chunkId}: encoder output did not parse as MP3 frames`)
    const timings = toStoredTimings(words, spoken.edits, sampleRate)
    if (!timings || timings.length === 0) throw new Error(`${chunkId}: no word timings`)

    await writeFile(path.join(AUDIO_DIR, `${index}.mp3`), mp3)
    // The shape /api/chunks/:id/timings answers, so the client reads both alike.
    await writeFile(path.join(TIMINGS_DIR, `${chunkId}.json`), JSON.stringify({ timings }))
    audioBytes += mp3.length

    entries.push({
      chunkId, chunkIndex: index, chapterId: id,
      storageKey: `/sample/audio/${index}.mp3`,
      renditionId: `piper-${index}`,
      durationMs: ms,
      status: 'ready',
      // As bookManifest: the spoken text's length, not the raw text's.
      textLength: spoken.text.length,
      sentenceOffsets: piece.sentenceOffsets,
      hasTimings: true,
    })
    console.log(`${chunkId.padEnd(8)} ${(mp3.length / 1024).toFixed(1).padStart(6)} KB  ${(ms / 1000).toFixed(1).padStart(5)} s  ${timings.length} words`)
    index += 1
  }
}

await writeFile(
  path.join(SAMPLE_DIR, 'sample.json'),
  JSON.stringify({
    title: book.title, author: book.author, attribution, voiceId: VOICE,
    chapters, chunks, entries, blocks,
  }),
)
const files = (await readdir(AUDIO_DIR)).length
console.log(
  `wrote public/sample - ${chapters.length} chapters, ${index} chunks, ${files} MP3s, ` +
    `${(audioBytes / 1024 / 1024).toFixed(2)} MB audio, voice ${VOICE}`,
)
// The client logger's flush timer would otherwise keep Node alive.
process.exit(0)
