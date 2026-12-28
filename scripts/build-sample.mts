/**
 * Assembles public/sample/sample.json from an EPUB and the manifest of a
 * book already generated in the browser. See docs/sample-book.md.
 *
 * Run with: npx tsx scripts/build-sample.ts <epub> <entries.json> "<attribution>"
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import path from 'node:path'
import { parseEpub } from '../lib/epub/parse'
import { chunkText } from '../lib/text/chunk'
import { prepareChapter } from '../lib/text/prepare'
import type { ManifestEntry } from '../lib/player/manifest'

const [, , epubPath, entriesPath, attribution] = process.argv
if (!epubPath || !entriesPath) {
  console.error('usage: build-sample.ts <epub> <entries.json> "<attribution>"')
  process.exit(1)
}

const book = await parseEpub(new Uint8Array(await readFile(epubPath)))
const generated = JSON.parse(await readFile(entriesPath, 'utf8')) as ManifestEntry[]

const chapters: unknown[] = []
const chunks: unknown[] = []
const blocks: Record<string, unknown> = {}
const entries: ManifestEntry[] = []

let index = 0
for (const chapter of book.chapters) {
  // The sample is the book as a reader meets it, so apparatus is dropped
  // outright rather than shipped and hidden.
  if (chapter.matter !== 'body') continue
  const id = `c${chapter.index}`
  chapters.push({ id, index: chapter.index, title: chapter.title, depth: chapter.depth })

  // Exactly what the ingest pipeline did to this chapter before it was
  // cut up and narrated. Calling chunkText on the raw text instead put
  // the boundaries in different places from the audio being shipped
  // beside them, which the highlight then drifted against.
  const prepared = prepareChapter(chapter.text, chapter.blocks)
  blocks[id] = prepared.blocks

  for (const piece of chunkText(prepared.text, { hardBreaks: prepared.hardBreaks })) {
    const chunkId = `${id}-${index}`
    chunks.push({
      id: chunkId, chapterId: id, index, rawText: piece.text,
      sentenceOffsets: piece.sentenceOffsets,
      charStart: piece.charStart, charEnd: piece.charEnd,
    })
    // Durations come from the real generated audio; the text side only
    // has to agree about order and count.
    const source = generated[index]
    entries.push({
      chunkId, chunkIndex: index, chapterId: id,
      storageKey: `/sample/audio/${index}.mp3`,
      renditionId: `s${index}`,
      durationMs: source?.durationMs ?? null,
      status: source?.durationMs ? 'ready' : 'pending',
      textLength: piece.text.length,
      sentenceOffsets: piece.sentenceOffsets,
    })
    index += 1
  }
}

if (index !== generated.length) {
  console.warn(
    `WARNING: ${index} chunks from the EPUB but ${generated.length} in the manifest. ` +
      `They must line up, or the highlight will drift. Re-export from the same book.`,
  )
}

const out = path.join(process.cwd(), 'public', 'sample')
await mkdir(out, { recursive: true })
await writeFile(
  path.join(out, 'sample.json'),
  JSON.stringify({ title: book.title, author: book.author, attribution: attribution ?? '', chapters, chunks, entries, blocks }),
)
console.log(`wrote public/sample/sample.json — ${chapters.length} chapters, ${index} chunks`)
