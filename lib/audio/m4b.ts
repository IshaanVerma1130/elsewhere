/**
 * The head of an M4B audiobook: ftyp, moov and the mdat header, for audio that
 * is already MPEG Layer III.
 *
 * The MP3 frames go in untouched. An MP4 audio track can carry MPEG audio as
 * is (the esds object type says which kind), so nothing is decoded or
 * re-encoded and the book's real duration stays the sum of its frames. Only
 * the container changes, and with it a chapter list that players with an MP4
 * demuxer read. ID3 chapters in an .mp3 are not read by VLC, which is what
 * this replaces.
 *
 * Chapters are written as a Nero `chpl` atom: one flat list of start times
 * and titles. Its count is a single byte, so a book with more than 255
 * chapters keeps only the first 255.
 *
 * Hand-built like the ID3 tag it replaced: the boxes needed are a small,
 * stable subset of ISO 14496-12 and the project takes no new dependency.
 */

export type M4bMeta = { title: string; author: string | null }
export type M4bChapter = { title: string; startMs: number }

export type M4bAudio = {
  sampleRate: number
  samplesPerFrame: number
  mpeg1: boolean
  mono: boolean
  /** Byte length of every MPEG frame in each source chunk, in play order. */
  chunkFrames: number[][]
}

const MAX_CHAPTERS = 255
const MAX_TITLE_BYTES = 255
const U32_LIMIT = 2 ** 32

const enc = new TextEncoder()

const concat = (parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

const u8 = (...n: number[]) => Uint8Array.from(n)
const u16 = (n: number) => u8((n >>> 8) & 0xff, n & 0xff)
const u32 = (n: number) => u8((n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff)
const zeros = (n: number) => new Uint8Array(n)
const ascii = (s: string) => enc.encode(s)

/** A box: 32-bit size, 4-character type, payload. */
const box = (type: string, ...payload: Uint8Array[]): Uint8Array => {
  const body = concat(payload)
  // iTunes tag names start with the single byte 0xA9, which UTF-8 would
  // write as two.
  const name = type.charCodeAt(0) === 0xa9 ? u8(0xa9, ...ascii(type.slice(1))) : ascii(type)
  return concat([u32(8 + body.length), name, body])
}

/** A full box adds a version byte and 24 bits of flags ahead of the payload. */
const fullBox = (type: string, flags: number, ...payload: Uint8Array[]): Uint8Array =>
  box(type, u32(flags), ...payload)

const MATRIX = concat([
  u32(0x00010000), u32(0), u32(0),
  u32(0), u32(0x00010000), u32(0),
  u32(0), u32(0), u32(0x40000000),
])

/** An MPEG-4 descriptor: tag, one-byte length, body. All ours are under 128. */
const descriptor = (tag: number, ...body: Uint8Array[]): Uint8Array => {
  const b = concat(body)
  return concat([u8(tag, b.length), b])
}

function esds(audio: M4bAudio, avgBitrate: number): Uint8Array {
  // 0x6B is MPEG-1 audio, 0x69 MPEG-2. Layer III at this app's 24kHz is
  // MPEG-2, and a player picks its decoder from this byte.
  const objectType = audio.mpeg1 ? 0x6b : 0x69
  const decoderConfig = descriptor(
    0x04,
    u8(objectType, 0x15), // audio stream
    u8(0, 0, 0), // buffer size, unknown
    u32(avgBitrate),
    u32(avgBitrate),
  )
  const slConfig = descriptor(0x06, u8(0x02))
  return fullBox('esds', 0, descriptor(0x03, u16(0), u8(0), decoderConfig, slConfig))
}

function utf8Title(title: string): Uint8Array {
  let t = title
  while (enc.encode(t).length > MAX_TITLE_BYTES) t = t.slice(0, -1)
  return enc.encode(t)
}

function chpl(chapters: M4bChapter[]): Uint8Array {
  const kept = chapters.slice(0, MAX_CHAPTERS)
  const entries = kept.map((c) => {
    const title = utf8Title(c.title)
    const t = c.startMs * 10_000 // 100ns units
    return concat([u32(Math.floor(t / U32_LIMIT)), u32(t % U32_LIMIT), u8(title.length), title])
  })
  return box('chpl', u8(1, 0, 0, 0), u32(0), u8(kept.length), ...entries)
}

const textItem = (type: string, value: string) =>
  box(type, box('data', u32(1), u32(0), enc.encode(value)))

function ilst(meta: M4bMeta): Uint8Array {
  const items = [textItem('©nam', meta.title), textItem('©alb', meta.title)]
  if (meta.author) items.push(textItem('©ART', meta.author))
  // stik 2 files it as an audiobook rather than music.
  items.push(box('stik', box('data', u32(21), u32(0), u8(2))))
  return box('ilst', ...items)
}

function moov(meta: M4bMeta, chapters: M4bChapter[], audio: M4bAudio, dataStart: number): Uint8Array {
  const { sampleRate, samplesPerFrame } = audio
  const frames = audio.chunkFrames.flat()
  const totalSamples = frames.length * samplesPerFrame
  const totalBytes = frames.reduce((n, s) => n + s, 0)
  const durationMs = Math.round((totalSamples / sampleRate) * 1000)
  const avgBitrate = Math.round((totalBytes * 8 * sampleRate) / totalSamples)

  const mp4a = box(
    'mp4a',
    zeros(6),
    u16(1), // data reference
    zeros(8),
    u16(audio.mono ? 1 : 2),
    u16(16),
    zeros(4),
    u32(sampleRate * 0x10000),
    esds(audio, avgBitrate),
  )

  const sizes = new Uint8Array(frames.length * 4)
  const sizesView = new DataView(sizes.buffer)
  frames.forEach((size, i) => sizesView.setUint32(i * 4, size))

  // One MP4 chunk per source chunk, so a player seeking lands near a boundary
  // it can find, and the table stays a plain list.
  const stsc = new Uint8Array(audio.chunkFrames.length * 12)
  const stco = new Uint8Array(audio.chunkFrames.length * 4)
  const stscView = new DataView(stsc.buffer)
  const stcoView = new DataView(stco.buffer)
  let offset = dataStart
  audio.chunkFrames.forEach((chunk, i) => {
    stscView.setUint32(i * 12, i + 1)
    stscView.setUint32(i * 12 + 4, chunk.length)
    stscView.setUint32(i * 12 + 8, 1)
    stcoView.setUint32(i * 4, offset)
    offset += chunk.reduce((n, s) => n + s, 0)
  })

  const stbl = box(
    'stbl',
    fullBox('stsd', 0, u32(1), mp4a),
    fullBox('stts', 0, u32(1), u32(frames.length), u32(samplesPerFrame)),
    fullBox('stsc', 0, u32(audio.chunkFrames.length), stsc),
    fullBox('stsz', 0, u32(0), u32(frames.length), sizes),
    fullBox('stco', 0, u32(audio.chunkFrames.length), stco),
  )

  const trak = box(
    'trak',
    fullBox(
      'tkhd',
      3, // enabled, in movie
      zeros(8),
      u32(1),
      zeros(4),
      u32(durationMs),
      zeros(8),
      u16(0), u16(0), u16(0x0100), u16(0),
      MATRIX,
      zeros(8),
    ),
    box(
      'mdia',
      fullBox('mdhd', 0, zeros(8), u32(sampleRate), u32(totalSamples), u16(0x55c4), u16(0)),
      fullBox('hdlr', 0, zeros(4), ascii('soun'), zeros(12), ascii('SoundHandler\0')),
      box(
        'minf',
        fullBox('smhd', 0, zeros(4)),
        box('dinf', fullBox('dref', 0, u32(1), fullBox('url ', 1))),
        stbl,
      ),
    ),
  )

  const udta = box(
    'udta',
    chpl(chapters),
    fullBox('meta', 0, fullBox('hdlr', 0, zeros(4), ascii('mdir'), ascii('appl'), zeros(8), u8(0)), ilst(meta)),
  )

  return box(
    'moov',
    fullBox(
      'mvhd',
      0,
      zeros(8),
      u32(1000),
      u32(durationMs),
      u32(0x00010000),
      u16(0x0100),
      zeros(10),
      MATRIX,
      zeros(24),
      u32(2),
    ),
    trak,
    udta,
  )
}

/**
 * Everything ahead of the audio bytes. The caller appends the frames, in order
 * and whole, straight after it.
 *
 * moov goes first so a player can start before the file has finished arriving,
 * which means the chunk offsets inside it depend on its own length. That looks
 * circular but is not: every field is fixed width, so the length is the same
 * whatever offsets it holds. The first pass measures and the second is real,
 * and the check between them catches a field turning variable-width, which
 * would shift every offset and play garbage.
 */
export function buildM4bHead(meta: M4bMeta, chapters: M4bChapter[], audio: M4bAudio): Uint8Array {
  const totalBytes = audio.chunkFrames.reduce((n, c) => n + c.reduce((m, s) => m + s, 0), 0)
  const ftyp = box('ftyp', ascii('M4B '), u32(0), ascii('M4B '), ascii('mp42'), ascii('isom'))
  const mdatHeader = u32(8 + totalBytes)
  const probe = moov(meta, chapters, audio, 0)
  const dataStart = ftyp.length + probe.length + 8
  if (dataStart + totalBytes >= U32_LIMIT) {
    throw new Error('This book is too large for one M4B file (4GB limit).')
  }
  const real = moov(meta, chapters, audio, dataStart)
  if (real.length !== probe.length) {
    throw new Error(
      `moov length changed between passes (${probe.length} -> ${real.length}); ` +
        'a variable-width field was introduced and chunk offsets can no longer be trusted.',
    )
  }
  return concat([ftyp, real, mdatHeader, ascii('mdat')])
}
