import { describe, it, expect } from 'vitest'
import { planExport, assembleExport, exportFilename, type ExportChunk } from '../export'
import { encodeMp3, mp3DurationMs, mp3Frames } from '../mp3'

const chunk = (id: string, chapterId: string, durationMs: number): ExportChunk => ({
  chunkId: id,
  chapterId,
  durationMs,
})

// Durations measured from real lamejs output at the production settings, so
// the arithmetic here is the arithmetic a real book does.
const chunks = [
  chunk('a', 'ch0', 2064),
  chunk('b', 'ch0', 1560),
  chunk('c', 'ch1', 3048),
  chunk('d', 'ch1', 864),
]
const chapters = [
  { chapterId: 'ch0', title: 'One' },
  { chapterId: 'ch1', title: 'Two' },
]
const allSizes = new Map([
  ['a', 100],
  ['b', 200],
  ['c', 300],
  ['d', 400],
])

describe('planExport', () => {
  it('sums durations into cumulative chapter boundaries', () => {
    const plan = planExport({ chunks, chapters, sizes: allSizes })
    expect(plan.chapters.map((c) => [c.startMs, c.endMs])).toEqual([
      [0, 3624],
      [3624, 7536],
    ])
    expect(plan.totalMs).toBe(7536)
  })

  it('skips chunks with no bytes and keeps the remaining markers truthful', () => {
    // Markers have to describe the file that actually exists, not the one the
    // server thinks exists.
    const sizes = new Map([
      ['a', 100],
      ['c', 300],
      ['d', 400],
    ])
    const plan = planExport({ chunks, chapters, sizes })
    expect(plan.skippedChunkIds).toEqual(['b'])
    expect(plan.includedChunkIds).toEqual(['a', 'c', 'd'])
    expect(plan.chapters[0]).toMatchObject({ startMs: 0, endMs: 2064 })
    expect(plan.chapters[1]).toMatchObject({ startMs: 2064, endMs: 5976 })
  })

  it('drops a chapter with no included chunks rather than emitting a zero-length one', () => {
    const sizes = new Map([
      ['c', 300],
      ['d', 400],
    ])
    const plan = planExport({ chunks, chapters, sizes })
    expect(plan.chapters).toHaveLength(1)
    expect(plan.chapters[0].title).toBe('Two')
    expect(plan.chapters[0].startMs).toBe(0)
  })

  it('falls back to a generic title for a chapter the manifest did not name', () => {
    const plan = planExport({ chunks, chapters: [], sizes: allSizes })
    expect(plan.chapters.every((c) => c.title === 'Chapter')).toBe(true)
  })
})

describe('assembleExport', () => {
  // Cast at the Blob boundary: @types/node's Uint8Array augmentation does not
  // structurally match lib.dom's BlobPart. Same cause as the BodyInit cast in
  // lib/synthesis/browser-runner.ts; the bytes are a real Uint8Array.
  const blobOf = (bytes: Uint8Array): Blob => new Blob([bytes as BlobPart])

  const encode = (seconds: number, freq: number): Uint8Array => {
    const n = Math.round(24000 * seconds)
    const pcm = new Int16Array(n)
    for (let i = 0; i < n; i++) pcm[i] = Math.round(Math.sin((2 * Math.PI * freq * i) / 24000) * 8000)
    return encodeMp3(pcm, 24000)
  }

  // Finds the first box of `path` (['moov','udta','chpl']) in an MP4, or null.
  // `meta` is a full box, so its children start 4 bytes after its header.
  const find = (bytes: Uint8Array, path: string[], from = 0, to = bytes.length): [number, number] | null => {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    for (let pos = from; pos + 8 <= to; ) {
      const size = view.getUint32(pos)
      const type = String.fromCharCode(...bytes.slice(pos + 4, pos + 8))
      if (type === path[0]) {
        if (path.length === 1) return [pos + 8, pos + size]
        return find(bytes, path.slice(1), pos + 8, pos + size)
      }
      pos += size
    }
    return null
  }

  const build = async (clipSeconds: number[], titles: string[]) => {
    const clips = clipSeconds.map((s, i) => encode(s, 330 + i * 110))
    const ids = clips.map((_, i) => `k${i}`)
    const plan = planExport({
      chunks: ids.map((id, i) => chunk(id, `c${i}`, mp3DurationMs(clips[i])!)),
      chapters: titles.map((title, i) => ({ chapterId: `c${i}`, title })),
      sizes: new Map(ids.map((id, i) => [id, clips[i].length])),
    })
    const out = await assembleExport({
      meta: { title: 'Real', author: 'Encoder' },
      plan,
      blobs: new Map(ids.map((id, i) => [id, blobOf(clips[i])])),
    })
    return { plan, bytes: new Uint8Array(await out.arrayBuffer()), out, clips }
  }

  it('wraps real MP3 frames so the sample table lands on them and the length is the plan\'s', async () => {
    // The whole feature rests on two things the zero-filled arrays used
    // elsewhere cannot show: that the chunk offsets in moov point at real
    // MPEG frames in mdat, and that the concatenated frames play for exactly
    // the sum of their stored durations.
    const { plan, bytes, out } = await build([2.0, 1.5, 3.0], ['One', 'Two', 'Three'])
    expect(out.type).toBe('audio/mp4')
    expect(String.fromCharCode(...bytes.slice(4, 12))).toBe('ftypM4B ')

    const [mdatStart, mdatEnd] = find(bytes, ['mdat'])!
    const moovStart = find(bytes, ['moov'])![0]
    expect(moovStart).toBeLessThan(mdatStart) // faststart: a player can begin at once

    const stco = find(bytes, ['moov', 'trak', 'mdia', 'minf', 'stbl', 'stco'])!
    const view = new DataView(bytes.buffer)
    expect(view.getUint32(stco[0] + 8)).toBe(mdatStart) // first chunk offset, past entry count
    expect(bytes[mdatStart]).toBe(0xff)
    expect(bytes[mdatStart + 1] & 0xe0).toBe(0xe0)

    expect(mp3DurationMs(bytes.slice(mdatStart, mdatEnd))).toBe(plan.totalMs)
    expect(mp3Frames(bytes.slice(mdatStart, mdatEnd))!.sizes.length).toBe(
      view.getUint32(find(bytes, ['moov', 'trak', 'mdia', 'minf', 'stbl', 'stsz'])![0] + 8),
    )
  })

  it('writes the chapters VLC reads, with their real start times', async () => {
    // Regression: the MP3 export carried ID3 CHAP frames that VLC never
    // shows, so a book played with no chapter list. VLC reads Nero chpl from
    // an MP4, which is what this checks was actually written.
    const { plan, bytes } = await build([1.0, 1.0], ['One', 'Two'])
    const [start] = find(bytes, ['moov', 'udta', 'chpl'])!
    const view = new DataView(bytes.buffer)
    let pos = start + 4 + 4 // version/flags, reserved
    const count = bytes[pos++]
    const seen: [number, string][] = []
    for (let i = 0; i < count; i++) {
      const t = view.getUint32(pos) * 2 ** 32 + view.getUint32(pos + 4)
      const len = bytes[pos + 8]
      seen.push([t / 10_000, new TextDecoder().decode(bytes.slice(pos + 9, pos + 9 + len))])
      pos += 9 + len
    }
    expect(seen).toEqual(plan.chapters.map((c) => [c.startMs, c.title]))
  })

  it('omits chunks that were skipped by the plan', async () => {
    const clips = [encode(1, 440), encode(1, 550)]
    const plan = planExport({
      chunks: [chunk('a', 'c0', mp3DurationMs(clips[0])!), chunk('b', 'c0', mp3DurationMs(clips[1])!)],
      chapters: [{ chapterId: 'c0', title: 'One' }],
      sizes: new Map([['b', clips[1].length]]),
    })
    const out = await assembleExport({
      meta: { title: 'T', author: null },
      plan,
      blobs: new Map([['b', blobOf(clips[1])]]),
    })
    const bytes = new Uint8Array(await out.arrayBuffer())
    const [s, e] = find(bytes, ['mdat'])!
    expect(e - s).toBe(mp3Frames(clips[1])!.end - mp3Frames(clips[1])!.start)
  })
})

describe('exportFilename', () => {
  it('joins title and author, and tolerates a missing author', () => {
    expect(exportFilename({ title: 'A Book', author: 'Jane' })).toBe('A Book - Jane.m4b')
    expect(exportFilename({ title: 'A Book', author: null })).toBe('A Book.m4b')
  })

  it('strips characters that are illegal in filenames', () => {
    expect(exportFilename({ title: 'A/B: C', author: null })).toBe('A-B- C.m4b')
  })
})
