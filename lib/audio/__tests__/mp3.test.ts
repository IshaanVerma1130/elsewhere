import { describe, it, expect } from 'vitest'
import { encodeMp3, durationMs, assertMp3, MAX_RENDITION_BYTES, RenditionValidationError, mp3DurationMs } from '../mp3'

// One second of a 440 Hz tone at 24 kHz — real signal, not silence, so the
// encoder cannot trivially collapse it.
function tone(seconds: number, sampleRate = 24000): Int16Array {
  const pcm = new Int16Array(Math.floor(seconds * sampleRate))
  for (let i = 0; i < pcm.length; i += 1) {
    pcm[i] = Math.round(Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 12000)
  }
  return pcm
}

describe('durationMs', () => {
  it('converts sample count to milliseconds', () => {
    expect(durationMs(24000, 24000)).toBe(1000)
    expect(durationMs(12000, 24000)).toBe(500)
    expect(durationMs(0, 24000)).toBe(0)
  })
})

describe('encodeMp3', () => {
  it('produces a non-empty buffer with an MPEG frame sync', () => {
    const mp3 = encodeMp3(tone(1), 24000)
    expect(mp3.length).toBeGreaterThan(0)
    // Every MPEG audio frame starts with 11 set sync bits.
    expect(mp3[0]).toBe(0xff)
    expect(mp3[1] & 0xe0).toBe(0xe0)
  })

  it('compresses substantially versus raw PCM', () => {
    const pcm = tone(1)
    const mp3 = encodeMp3(pcm, 24000)
    expect(mp3.length).toBeLessThan(pcm.length * 2 * 0.25)
  })

  it('scales roughly linearly with duration', () => {
    const one = encodeMp3(tone(1), 24000).length
    const two = encodeMp3(tone(2), 24000).length
    expect(two).toBeGreaterThan(one * 1.5)
    expect(two).toBeLessThan(one * 2.5)
  })

  it('honours the bitrate argument', () => {
    const low = encodeMp3(tone(2), 24000, 32).length
    const high = encodeMp3(tone(2), 24000, 128).length
    expect(high).toBeGreaterThan(low)
  })

  it('handles empty input by still producing a valid MPEG frame', () => {
    // LAME's flush() emits a frame even with zero samples fed in — this is
    // real encoder behavior, not a bug, so assert it explicitly rather than
    // just checking that the call doesn't throw.
    const mp3 = encodeMp3(new Int16Array(0), 24000)
    expect(mp3.length).toBeGreaterThan(0)
    expect(mp3[0]).toBe(0xff)
    expect(mp3[1] & 0xe0).toBe(0xe0)
  })

  it('handles a buffer shorter than one encoder block', () => {
    const mp3 = encodeMp3(tone(0.01), 24000)
    expect(mp3.length).toBeGreaterThan(0)
    expect(mp3[0]).toBe(0xff)
    expect(mp3[1] & 0xe0).toBe(0xe0)
  })
})

describe('assertMp3', () => {
  const tone = (seconds: number) => {
    const pcm = new Int16Array(24000 * seconds)
    for (let i = 0; i < pcm.length; i += 1) {
      pcm[i] = Math.round(Math.sin((i / 24000) * 440 * 2 * Math.PI) * 8000)
    }
    return pcm
  }

  it('accepts audio produced by our own encoder', () => {
    expect(() => assertMp3(encodeMp3(tone(1), 24000))).not.toThrow()
  })

  it('rejects an empty body', () => {
    expect(() => assertMp3(new Uint8Array(0))).toThrow(/empty/i)
  })

  it('rejects bytes that are not an MPEG frame', () => {
    expect(() => assertMp3(new Uint8Array([0x00, 0x01, 0x02, 0x03]))).toThrow(/not.*mp3/i)
  })

  it('rejects a PNG masquerading as audio', () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    expect(() => assertMp3(png)).toThrow(/not.*mp3/i)
  })

  it('accepts a file that opens with an ID3 tag', () => {
    const id3 = new Uint8Array(16)
    id3.set([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x0a], 0)
    expect(() => assertMp3(id3)).not.toThrow()
  })

  it('rejects a body over the size cap', () => {
    const tooBig = new Uint8Array(MAX_RENDITION_BYTES + 1)
    tooBig[0] = 0xff
    tooBig[1] = 0xfb
    expect(() => assertMp3(tooBig)).toThrow(/too large/i)
  })

  it('caps below the platform body limit so our message wins', () => {
    expect(MAX_RENDITION_BYTES).toBeLessThan(4_500_000)
  })

  it('throws RenditionValidationError (an instanceof Error) for an empty body', () => {
    expect.assertions(2)
    try {
      assertMp3(new Uint8Array(0))
    } catch (err) {
      expect(err).toBeInstanceOf(RenditionValidationError)
      expect(err).toBeInstanceOf(Error)
    }
  })

  it('throws RenditionValidationError (an instanceof Error) for non-MP3 bytes', () => {
    expect.assertions(2)
    try {
      assertMp3(new Uint8Array([0x00, 0x01, 0x02, 0x03]))
    } catch (err) {
      expect(err).toBeInstanceOf(RenditionValidationError)
      expect(err).toBeInstanceOf(Error)
    }
  })

  it('throws RenditionValidationError (an instanceof Error) for an over-size body', () => {
    expect.assertions(2)
    const tooBig = new Uint8Array(MAX_RENDITION_BYTES + 1)
    tooBig[0] = 0xff
    tooBig[1] = 0xfb
    try {
      assertMp3(tooBig)
    } catch (err) {
      expect(err).toBeInstanceOf(RenditionValidationError)
      expect(err).toBeInstanceOf(Error)
    }
  })

  // Builds a synthetic (never-encoder-produced) frame header long enough to
  // clear the minimum-length gate, so tests below can isolate exactly one
  // reserved/invalid field at a time rather than being rejected for length.
  function fakeFrame(byte1: number, byte2: number, length = 64): Uint8Array {
    const bytes = new Uint8Array(length)
    bytes[0] = 0xff
    bytes[1] = byte1
    bytes[2] = byte2
    return bytes
  }

  it('rejects a bare two-byte sync-only body (the case that motivated this check)', () => {
    // Sync bits alone are not proof of a real frame — this is exactly the
    // input a sync-only check would have waved through.
    expect(() => assertMp3(new Uint8Array([0xff, 0xe0]))).toThrow(/not.*mp3/i)
  })

  it('rejects a short body even when every header field it does have is valid', () => {
    // Isolates the minimum-length gate from the field checks below: every
    // byte present here decodes to a legitimate, non-reserved field
    // (version 3, layer III, bitrate index 8, sampling-rate index 1 — the
    // same combination real encodeMp3 output uses), so only the length gate
    // can be rejecting this input.
    expect(() => assertMp3(fakeFrame(0xfb, 0x84, 10))).toThrow(/not.*mp3/i)
  })

  it('rejects a reserved MPEG version (bits 01)', () => {
    // sync 111, version 01 (reserved), layer 01 (Layer III, valid), protection 0
    // byte2: bitrate index 1000 (valid), sampling-rate index 01 (valid)
    expect(() => assertMp3(fakeFrame(0xea, 0x84))).toThrow(/not.*mp3/i)
  })

  it('rejects a reserved layer (bits 00)', () => {
    // sync 111, version 10 (MPEG2, valid), layer 00 (reserved), protection 0
    // byte2: bitrate index 1000 (valid), sampling-rate index 01 (valid)
    expect(() => assertMp3(fakeFrame(0xf0, 0x84))).toThrow(/not.*mp3/i)
  })

  it('rejects a free bitrate index (0000)', () => {
    // byte1: sync 111, version 11 (MPEG1, valid), layer 01 (valid), protection 1
    // byte2: bitrate index 0000 (free), sampling-rate index 00 (valid)
    expect(() => assertMp3(fakeFrame(0xfb, 0x00))).toThrow(/not.*mp3/i)
  })

  it('rejects a reserved bitrate index (1111)', () => {
    // byte2: bitrate index 1111 (reserved/bad), sampling-rate index 00 (valid)
    expect(() => assertMp3(fakeFrame(0xfb, 0xf0))).toThrow(/not.*mp3/i)
  })

  it('rejects a reserved sampling-rate index (11)', () => {
    // byte2: bitrate index 1000 (valid), sampling-rate index 11 (reserved)
    expect(() => assertMp3(fakeFrame(0xfb, 0x8c))).toThrow(/not.*mp3/i)
  })

  it('still accepts real encodeMp3 output across a range of durations, including a very short one', () => {
    // Regression guard: the header check must never be stricter than what our
    // own encoder actually emits. Asserts on encodeMp3's real bytes, not a
    // hand-built fixture, because a too-strict check here would silently
    // break every upload.
    const durationsSeconds = [0.001, 0.01, 0.1, 1, 2]
    for (const seconds of durationsSeconds) {
      const mp3 = encodeMp3(tone(seconds), 24000)
      expect(() => assertMp3(mp3)).not.toThrow()
    }
    // The degenerate zero-sample case (LAME still flushes a frame) is the
    // shortest real output the encoder produces — the tightest fit against
    // the minimum-length gate.
    expect(() => assertMp3(encodeMp3(new Int16Array(0), 24000))).not.toThrow()
  })
})

describe('mp3DurationMs — the duration actually stored for a rendition', () => {
  // The bug: durationMs(pcm.length, sampleRate) measures the input, and LAME's
  // encoder delay plus final-frame padding make the output longer. The player
  // lays 448 slots end to end from these numbers, so a per-chunk error becomes
  // cumulative drift over the book.
  it('reports the encoded length, which is longer than the PCM going in', () => {
    const sampleRate = 24000
    const pcm = new Int16Array(sampleRate * 5) // exactly 5.000s of silence
    const encoded = mp3DurationMs(encodeMp3(pcm, sampleRate))

    expect(durationMs(pcm.length, sampleRate)).toBe(5000)
    expect(encoded).not.toBeNull()
    // Strictly longer, and by a bounded amount - not an arbitrary number.
    expect(encoded!).toBeGreaterThan(5000)
    expect(encoded!).toBeLessThan(5200)
  })

  it('counts 576-sample frames at 24kHz, not 1152', () => {
    // MPEG-2 Layer III carries 576 samples per frame. Most MP3 documentation
    // leads with MPEG-1's 1152, and using it here would report every duration
    // at roughly double.
    const sampleRate = 24000
    const pcm = new Int16Array(sampleRate * 10)
    const encoded = mp3DurationMs(encodeMp3(pcm, sampleRate))!
    expect(encoded).toBeGreaterThan(10_000)
    expect(encoded).toBeLessThan(10_400)
  })

  it('scales with the input rather than returning a constant', () => {
    const sampleRate = 24000
    const five = mp3DurationMs(encodeMp3(new Int16Array(sampleRate * 5), sampleRate))!
    const twenty = mp3DurationMs(encodeMp3(new Int16Array(sampleRate * 20), sampleRate))!
    expect(twenty - five).toBeGreaterThan(14_900)
    expect(twenty - five).toBeLessThan(15_100)
  })

  it('does not double-count the 0xFF bytes that occur inside frame payloads', () => {
    // A naive scan that looks for a sync word and steps a fixed distance
    // counts false syncs in the payload as frames. That is not hypothetical:
    // it reported 1673 frames for a real file with 913. Noise (rather than
    // silence) is what makes payload bytes dense enough to expose it.
    const sampleRate = 24000
    const pcm = new Int16Array(sampleRate * 5)
    for (let i = 0; i < pcm.length; i += 1) {
      pcm[i] = Math.round(Math.sin(i / 3) * 30000)
    }
    const encoded = mp3DurationMs(encodeMp3(pcm, sampleRate))!
    expect(encoded).toBeGreaterThan(5000)
    expect(encoded).toBeLessThan(5200)
  })

  it('returns null on bytes it cannot walk, so the caller can fall back', () => {
    expect(mp3DurationMs(new Uint8Array([1, 2, 3, 4]))).toBeNull()
    expect(mp3DurationMs(new Uint8Array(0))).toBeNull()
  })
})
