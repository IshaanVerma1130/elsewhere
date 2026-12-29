import { buildM4bHead, type M4bMeta } from './m4b'
import { mp3Frames } from './mp3'

export type ExportMeta = M4bMeta
export type ExportChunk = { chunkId: string; chapterId: string; durationMs: number }
export type ExportChapterInput = { chapterId: string; title: string }

/** Resolves a chunk's stored MP3 bytes, or null when this device has none. */
export type BytesForChunk = (chunkId: string) => Promise<Blob | null>

export type ExportChapter = { title: string; startMs: number; endMs: number }

export type ExportPlan = {
  chapters: ExportChapter[]
  includedChunkIds: string[]
  skippedChunkIds: string[]
  totalMs: number
}

/**
 * Lays included chunks end to end and derives chapter boundaries from their
 * stored durations.
 *
 * Those durations are the ENCODED frame durations (see mp3DurationMs), and
 * MPEG frames concatenate exactly - four clips measuring 2064/1560/3048/864ms
 * individually walk to 7536ms once joined, byte for byte. So summing them is
 * not an estimate; it is the concatenated file's real playback time, and
 * nothing needs re-measuring at export.
 *
 * A chunk is included only when `sizes` has an entry for it. That is the
 * single definition of "we have the bytes" - the server's opinion does not
 * enter into it, because in browser-storage mode the server has no bytes at
 * all and in server mode an object can still have gone missing.
 *
 */
export function planExport(args: {
  chunks: ExportChunk[]
  chapters: ExportChapterInput[]
  sizes: Map<string, number>
}): ExportPlan {
  const { chunks, chapters, sizes } = args
  const includedChunkIds: string[] = []
  const skippedChunkIds: string[] = []

  const titleOf = new Map(chapters.map((c) => [c.chapterId, c.title]))
  const out: ExportChapter[] = []
  let ms = 0
  let current: { chapterId: string; chapter: ExportChapter } | null = null

  for (const c of chunks) {
    if (!sizes.has(c.chunkId)) {
      skippedChunkIds.push(c.chunkId)
      continue
    }
    if (!current || current.chapterId !== c.chapterId) {
      current = {
        chapterId: c.chapterId,
        chapter: { title: titleOf.get(c.chapterId) ?? 'Chapter', startMs: ms, endMs: ms },
      }
      out.push(current.chapter)
    }
    includedChunkIds.push(c.chunkId)
    ms += c.durationMs
    current.chapter.endMs = ms
  }

  return { chapters: out, includedChunkIds, skippedChunkIds, totalMs: ms }
}

/**
 * Wraps every included chunk's MPEG frames in one M4B.
 *
 * Each chunk is read once to walk its frames, because the MP4 sample table
 * needs every frame's size, but the file itself is still assembled from
 * `Blob.slice`s of the stored chunks. The browser keeps those disk-backed, so
 * a 300MB export never materializes 300MB in JS memory; only one chunk's
 * bytes are in memory at a time.
 *
 * Whatever precedes the first frame in a chunk (an ID3 tag) and any truncated
 * tail after the last whole frame are cut, so the sample table and the bytes
 * agree exactly.
 */
export async function assembleExport(args: {
  meta: ExportMeta
  plan: ExportPlan
  blobs: Map<string, Blob>
}): Promise<Blob> {
  const { meta, plan, blobs } = args
  const chunkFrames: number[][] = []
  const pieces: Blob[] = []
  let format: { sampleRate: number; samplesPerFrame: number; mpeg1: boolean; mono: boolean } | null = null

  for (const id of plan.includedChunkIds) {
    const blob = blobs.get(id)
    if (!blob) throw new Error(`Chunk ${id} was planned but has no audio.`)
    const frames = mp3Frames(new Uint8Array(await blob.arrayBuffer()))
    if (!frames) throw new Error(`Chunk ${id} is not readable MP3 audio.`)
    const { sampleRate, samplesPerFrame, mpeg1, mono } = frames
    if (format && (format.sampleRate !== sampleRate || format.mpeg1 !== mpeg1 || format.mono !== mono)) {
      // One track has one sample rate; mixing would play at the wrong speed.
      throw new Error(`Chunk ${id} was encoded differently from the chunks before it.`)
    }
    format ??= { sampleRate, samplesPerFrame, mpeg1, mono }
    chunkFrames.push(frames.sizes)
    pieces.push(blob.slice(frames.start, frames.end))
  }
  if (!format) throw new Error('Nothing to export.')

  const head = buildM4bHead(meta, plan.chapters, { ...format, chunkFrames })
  // @types/node augments Uint8Array to Uint8Array<ArrayBufferLike>, which does
  // not structurally match lib.dom's BlobPart (that wants the plain
  // ArrayBuffer-backed form). The bytes are a real Uint8Array at runtime. Same
  // cause as the BodyInit cast in lib/synthesis/browser-runner.ts.
  return new Blob([head as BlobPart, ...pieces], { type: 'audio/mp4' })
}

export function exportFilename(meta: ExportMeta): string {
  const base = meta.author ? `${meta.title} - ${meta.author}` : meta.title
  // Replace what filesystems reject; keep spaces, which they do not.
  return `${base.replace(/[/\\?%*:|"<>]/g, '-')}.m4b`
}
