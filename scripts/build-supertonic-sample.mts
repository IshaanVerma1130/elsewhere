/**
 * Step 1 of 2 in rebuilding the public sample in Supertonic. Cuts
 * public/sample/dracula.epub into the same chunks the Piper sample has,
 * normalizes each chunk's text as a reader's own would be, and writes the
 * plan the browser page narrates from: public/bench/sample-plan.json.
 *
 *     npx tsx scripts/build-supertonic-sample.mts ["<attribution line>"]
 *
 * Nothing here synthesizes. Supertonic runs on WebGPU, which only a browser
 * has, so step 2 is the page scripts/bench-browser/sample.html, served by
 * serve.mjs, which writes the bundle into a staging folder (see docs/sample-book.md).
 * public/sample is not touched by either step; it is replaced by hand once the
 * staged bundle has been listened to.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { parseEpub } from '../lib/epub/parse'
import { chunkText } from '../lib/text/chunk'
import { prepareChapter } from '../lib/text/prepare'
import { normalizeRulesWithMap } from '../lib/adapters/normalizer/mapped-text'
import { SUPERTONIC_VOICES } from '../lib/adapters/tts/supertonic-voices'

const VOICE = 'supertonic-f2'
const SAMPLE_DIR = path.join(process.cwd(), 'public', 'sample')
const BENCH_DIR = path.join(process.cwd(), 'public', 'bench')

const voice = SUPERTONIC_VOICES.find((v) => v.id === VOICE)
if (!voice) throw new Error(`${VOICE} is not in SUPERTONIC_VOICES`)
const VOICE_NAME = voice.name

/** The attribution already shipped names the Piper voice; a new one is passed or written here. */
function attributionLine(): string {
  if (process.argv[2]) return process.argv[2]
  return `From Dracula by Bram Stoker, chapter I (Project Gutenberg #345) — public domain. Narrated with Supertone's Supertonic 3 in the ${VOICE_NAME} voice.`
}

const book = await parseEpub(new Uint8Array(await readFile(path.join(SAMPLE_DIR, 'dracula.epub'))))

const chapters: unknown[] = []
const chunks: unknown[] = []
const blocks: Record<string, unknown> = {}
// One per passage, in the order the page narrates them; the page adds audio and timings.
const pieces: unknown[] = []

let index = 0
for (const chapter of book.chapters) {
  // As build-piper-sample.mts: apparatus is dropped, not shipped and hidden.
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
    pieces.push({
      chunkId, chapterId: id, index,
      spoken: spoken.text,
      edits: spoken.edits,
      sentenceOffsets: piece.sentenceOffsets,
    })
    index += 1
  }
}

await mkdir(BENCH_DIR, { recursive: true })
await writeFile(
  path.join(BENCH_DIR, 'sample-plan.json'),
  JSON.stringify({
    title: book.title, author: book.author, attribution: attributionLine(), voiceId: VOICE,
    chapters, chunks, blocks, pieces,
  }),
)
console.log(`wrote public/bench/sample-plan.json - ${chapters.length} chapters, ${index} passages, voice ${VOICE}`)
// The client logger's flush timer would otherwise keep Node alive.
process.exit(0)
