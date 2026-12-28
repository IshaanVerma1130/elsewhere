import { Mp3Encoder } from '@breezystack/lamejs'

const SAMPLES_PER_BLOCK = 1152 // one MPEG frame
const DEFAULT_KBPS = 64

/**
 * The duration of the PCM going INTO the encoder. Kept because the segment
 * planner and the truncation guard both reason about raw sample counts, but
 * it is NOT what should be stored for a rendition - see mp3DurationMs.
 */
export function durationMs(sampleCount: number, sampleRate: number): number {
  return Math.round((sampleCount / sampleRate) * 1000)
}

// Layer III bitrates in kbps, indexed by the header's 4-bit bitrate index.
// Index 0 is "free" and 15 is "bad"; both are rejected before use.
const L3_BITRATES_MPEG1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0]
const L3_BITRATES_MPEG2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0]
const SAMPLE_RATES = {
  mpeg1: [44100, 48000, 32000],
  mpeg2: [22050, 24000, 16000],
  mpeg25: [11025, 12000, 8000],
}

/**
 * How long the ENCODED file actually plays, counted from its MPEG frames.
 *
 * `durationMs(pcm.length, sampleRate)` - what was stored before this - is the
 * duration of the input, and it under-reports the output: LAME prepends
 * encoder delay and pads the final frame out to a whole number of samples.
 * Measured against a real stored rendition, the gap is 62ms on a 21.9s chunk
 * (21850 stored vs 21912 actual, the latter confirmed by macOS `afinfo`).
 *
 * That gap is per chunk and the player's timeline lays all 448 of them end to
 * end, deriving each slot's start from the sum of the ones before it. Sixty
 * milliseconds a chunk is about 27 seconds of drift by the end of a 3.16-hour
 * book, and every resume point mapped through global time drifts with it.
 *
 * Returns null rather than throwing if the frames cannot be walked: the
 * caller then falls back to the PCM duration, which is exactly today's
 * behaviour and so strictly no worse than not having this at all.
 *
 * NOTE on the naive version of this: scanning for 0xFF sync bytes and
 * advancing a fixed step double-counts, because those two bytes occur inside
 * frame payloads too. A first attempt at this measurement reported 1673
 * frames for the file that actually has 913. The only way to land on real
 * boundaries is to advance by each frame's own decoded length, which is what
 * this does.
 */
export function mp3DurationMs(bytes: Uint8Array): number | null {
  const frames = mp3Frames(bytes)
  if (!frames) return null
  return Math.round((frames.samples / frames.sampleRate) * 1000)
}

export type Mp3Frames = {
  /** Offset of the first frame, past any leading ID3v2 tag. */
  start: number
  /** Offset just past the last whole frame; a truncated tail is not counted. */
  end: number
  /** Byte length of every frame, in order. */
  sizes: number[]
  /** Total PCM samples across the frames. */
  samples: number
  sampleRate: number
  samplesPerFrame: number
  mpeg1: boolean
  mono: boolean
}

/**
 * Walks an MPEG Layer III stream frame by frame. Shared by mp3DurationMs and
 * the M4B export, which has to know every frame's size to build the MP4
 * sample table. See mp3DurationMs for why the walk must advance by each
 * frame's own decoded length rather than scanning for sync bytes.
 */
export function mp3Frames(bytes: Uint8Array): Mp3Frames | null {
  let pos = 0

  // Skip an ID3v2 tag if one is present: its 4-byte syncsafe size counts
  // only the body, so the 10-byte header is added back.
  if (bytes.length > 10 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
    const size =
      ((bytes[6] & 0x7f) << 21) |
      ((bytes[7] & 0x7f) << 14) |
      ((bytes[8] & 0x7f) << 7) |
      (bytes[9] & 0x7f)
    pos = 10 + size
  }

  const start = pos
  const sizes: number[] = []
  let samples = 0
  let sampleRate = 0
  let samplesPerFrame = 0
  let mpeg1 = false
  let mono = false

  while (pos + 4 <= bytes.length) {
    if (!(bytes[pos] === 0xff && (bytes[pos + 1] & 0xe0) === 0xe0)) return null

    const versionBits = (bytes[pos + 1] >> 3) & 0x03
    const layerBits = (bytes[pos + 1] >> 1) & 0x03
    const bitrateIndex = (bytes[pos + 2] >> 4) & 0x0f
    const rateIndex = (bytes[pos + 2] >> 2) & 0x03
    const padding = (bytes[pos + 2] >> 1) & 0x01

    // Layer III only: it is the only layer this app encodes, and the frame
    // length formula differs per layer. Anything else is not ours to measure.
    if (versionBits === 0b01 || layerBits !== 0b01) return null
    if (bitrateIndex === 0 || bitrateIndex === 0x0f || rateIndex === 0b11) return null

    mpeg1 = versionBits === 0b11
    const rates =
      versionBits === 0b11
        ? SAMPLE_RATES.mpeg1
        : versionBits === 0b10
          ? SAMPLE_RATES.mpeg2
          : SAMPLE_RATES.mpeg25
    const rate = rates[rateIndex]
    const bitrate = (mpeg1 ? L3_BITRATES_MPEG1 : L3_BITRATES_MPEG2)[bitrateIndex] * 1000

    // MPEG-1 Layer III carries 1152 samples per frame; MPEG-2 and 2.5 carry
    // 576. At this app's 24kHz that is the 576 case, so hardcoding 1152 -
    // the number most MP3 documentation leads with - would report every
    // duration at double. The coefficient in the frame-length formula halves
    // with it for the same reason.
    samplesPerFrame = mpeg1 ? 1152 : 576
    const frameLength = Math.floor(((mpeg1 ? 144 : 72) * bitrate) / rate) + padding
    if (frameLength <= 0 || pos + frameLength > bytes.length) break

    mono = ((bytes[pos + 3] >> 6) & 0x03) === 0b11
    samples += samplesPerFrame
    sampleRate = rate
    sizes.push(frameLength)
    pos += frameLength
  }

  if (samples === 0 || sampleRate === 0) return null
  return { start, end: pos, sizes, samples, sampleRate, samplesPerFrame, mpeg1, mono }
}

export function encodeMp3(
  pcm: Int16Array,
  sampleRate: number,
  kbps: number = DEFAULT_KBPS,
): Uint8Array {
  const encoder = new Mp3Encoder(1, sampleRate, kbps)
  const blocks: Uint8Array[] = []

  for (let offset = 0; offset < pcm.length; offset += SAMPLES_PER_BLOCK) {
    const block = pcm.subarray(offset, offset + SAMPLES_PER_BLOCK)
    const encoded = encoder.encodeBuffer(block)
    if (encoded.length > 0) blocks.push(new Uint8Array(encoded))
  }

  const tail = encoder.flush()
  if (tail.length > 0) blocks.push(new Uint8Array(tail))

  const total = blocks.reduce((sum, b) => sum + b.length, 0)
  const out = new Uint8Array(total)
  let cursor = 0
  for (const block of blocks) {
    out.set(block, cursor)
    cursor += block.length
  }
  return out
}

/**
 * Distinguishes "the client sent something wrong" from "the server broke",
 * so a route can answer 400 rather than 500. Matched with `instanceof`, the
 * way NotFoundError already is — never by matching the message text, which
 * silently reclassifies the moment someone rewords it.
 */
export class RenditionValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'RenditionValidationError'
  }
}

/**
 * Below Vercel's 4.5MB request body cap, so an over-sized upload fails with
 * our message rather than the platform's opaque one. A 4,500-character chunk
 * at 64kbps is roughly 560KB, so this leaves ample headroom.
 */
export const MAX_RENDITION_BYTES = 4_000_000

/**
 * Uploaded audio is generated in the browser, so unlike server-side renditions
 * it is not inherently trustworthy. This checks the bytes really are MPEG
 * audio before they are stored and later served as `audio/mpeg`.
 *
 * This is not a defence against a malicious upload — the route is
 * authenticated and ownership-checked, so the only person who could store
 * junk here is the chunk's own owner. The point is to catch OUR bugs: a
 * truncated buffer from the browser encoder, a failed generation that
 * returns a stub, a half-finished upload — before it is stored and served
 * back as if it were real audio. That means the sync bits alone are not
 * enough; a two-byte blob that merely starts with 0xFF/0xE0 must not pass,
 * so the full frame header is decoded and its reserved/invalid fields are
 * rejected. Some encoders emit an ID3v2 tag first instead of a bare frame,
 * which starts with the ASCII "ID3" — that case is left as a length/prefix
 * check only, since we don't attempt to validate tag internals.
 *
 * MPEG audio frame header layout (4 bytes, MSB first):
 *   byte 0:            1111 1111                     — sync (high 8 bits)
 *   byte 1: bits 7-5    111                            — sync (low 3 bits)
 *           bits 4-3    VV                             — MPEG version
 *           bits 2-1    LL                             — layer
 *           bit  0      P                              — protection bit
 *   byte 2: bits 7-4    BBBB                            — bitrate index
 *           bits 3-2    SS                              — sampling-rate index
 *           bit  1      pad, bit 0  private
 */
export function assertMp3(bytes: Uint8Array): void {
  if (bytes.length === 0) {
    throw new RenditionValidationError('Audio body is empty')
  }
  if (bytes.length > MAX_RENDITION_BYTES) {
    throw new RenditionValidationError(
      `Audio body is too large: ${bytes.length} bytes exceeds ${MAX_RENDITION_BYTES}`,
    )
  }

  const id3 = bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33
  if (id3) return

  // Even the smallest frame the MPEG spec allows (MPEG 2.5, Layer III,
  // 8 kbps, 8 kHz) runs to several dozen bytes once encoded; real encoder
  // output we've observed never comes close to this floor. Anything shorter
  // cannot be a genuine frame, so reject it up front rather than reading
  // header fields that may not even exist in the buffer.
  const MIN_FRAME_BYTES = 32
  if (bytes.length < MIN_FRAME_BYTES) {
    throw new RenditionValidationError('Audio body is not MP3 data')
  }

  // Frame sync: eleven set bits — 0xFF, then the top three bits of the next byte.
  const frameSync = bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0
  if (!frameSync) {
    throw new RenditionValidationError('Audio body is not MP3 data')
  }

  const version = (bytes[1] >> 3) & 0x03 // 01 = reserved
  const layer = (bytes[1] >> 1) & 0x03 // 00 = reserved
  const bitrateIndex = (bytes[2] >> 4) & 0x0f // 0000 = free, 1111 = bad
  const samplingRateIndex = (bytes[2] >> 2) & 0x03 // 11 = reserved

  const reservedVersion = version === 0b01
  const reservedLayer = layer === 0b00
  const invalidBitrate = bitrateIndex === 0b0000 || bitrateIndex === 0b1111
  const reservedSamplingRate = samplingRateIndex === 0b11

  if (reservedVersion || reservedLayer || invalidBitrate || reservedSamplingRate) {
    throw new RenditionValidationError('Audio body is not MP3 data')
  }
}
