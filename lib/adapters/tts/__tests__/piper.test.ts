import { describe, it, expect, vi } from 'vitest'
import { PiperTtsProvider, PIPER_PARAGRAPH_PAUSE_MS, PIPER_HEADING_LEAD_MS, splitLongSentence } from '../piper'
import { createPiperEngine, type PiperConfig } from '../piper-engine'
import { PIPER_HOP } from '../piper-timings'

vi.mock('@/lib/log/client', () => ({ clientLog: vi.fn() }))

// A Piper voice with the real model swapped for arithmetic: every token gets
// 1-3 frames of audio, reported through w_ceil exactly as the patched model
// reports them. Everything between the text and the PCM (phonemizing, token
// ids, durations, word alignment, joining sentences) is the real code.
const RATE = 22050
const SYMBOLS = ['_', '^', '$', ' ', ',', '.', ...'abcdefghijklmnopqrstuvwxyz']
const config: PiperConfig = {
  audio: { sample_rate: RATE },
  espeak: { voice: 'en-us' },
  inference: { noise_scale: 0.667, length_scale: 1, noise_w: 0.8 },
  num_speakers: 1,
  phoneme_id_map: Object.fromEntries(SYMBOLS.map((s, i) => [s, [i]])),
}
const espeak = async (text: string) => [text.toLowerCase().replace(/[^a-z ]/g, '')]
const framesFor = (ids: bigint[]) => ids.map((id) => 1 + (Number(id) % 3))

function fakeEngine(withDurations: boolean) {
  const ort = { Tensor: class { constructor(public type: string, public data: ArrayLike<unknown>) {} } }
  const session = {
    outputNames: withDurations ? ['output', 'w_ceil'] : ['output'],
    async run(feeds: Record<string, unknown>) {
      const frames = framesFor([...(feeds.input as { data: BigInt64Array }).data])
      const total = frames.reduce((a, b) => a + b, 0)
      const out: Record<string, { data: ArrayLike<number> }> = { output: { data: new Float32Array(total * PIPER_HOP).fill(0.1) } }
      if (withDurations) out.w_ceil = { data: Float32Array.from(frames) }
      return out
    },
  }
  return createPiperEngine({ ort: ort as never, session, config, espeak, durations: withDurations ? 'w_ceil' : null })
}

describe('PiperTtsProvider', () => {
  // Regression guard for the contract the player depends on. Timings must be
  // on the CHUNK's clock: a second sentence's words start after the first
  // sentence's audio and the pause between them, not back at zero, and each
  // word's char range must still slice the original text (offsets from the
  // second sentence are relative to the whole chunk, not to the sentence).
  it('times each word on the chunk clock and returns PCM as long as the audio it timed', async () => {
    const engine = fakeEngine(true)
    const provider = new PiperTtsProvider({ loader: async () => engine })
    const text = 'Hello there, my friend.\n\nGood night.'

    const { pcm, sampleRate, timings } = await provider.synthesize(text, 'en_US-test-medium')

    expect(sampleRate).toBe(RATE)
    expect(pcm).toBeInstanceOf(Int16Array)
    expect(timings!.map((w) => text.slice(w.start, w.end))).toEqual(['Hello', 'there', 'my', 'friend', 'Good', 'night'])

    // The first sentence's audio is what the engine says it is; the second starts after it plus the paragraph pause.
    const first = await engine.speak('Hello there, my friend.')
    const second = await engine.speak('Good night.')
    const pauseSamples = Math.round((RATE * PIPER_PARAGRAPH_PAUSE_MS) / 1000)
    expect(pcm.length).toBe(first.audio.length + pauseSamples + second.audio.length)
    const goodStartMs = timings![4].startMs
    expect(goodStartMs).toBeGreaterThanOrEqual(((first.audio.length + pauseSamples) / RATE) * 1000)
    expect(timings![5].endMs).toBeLessThanOrEqual((pcm.length / RATE) * 1000)
    for (let i = 1; i < timings!.length; i += 1) expect(timings![i].startMs).toBeGreaterThanOrEqual(timings![i - 1].startMs)
  })

  // Regression: a heading is its own chunk, and the prose chunk before it ends
  // with no silence, so "...this world." ran straight into "Market Cycle
  // Gurus". The heading's own audio has to open with a breath, and its words
  // must be timed after it.
  it('opens a heading chunk with silence and times its words after it', async () => {
    const engine = fakeEngine(true)
    const provider = new PiperTtsProvider({ loader: async () => engine })

    const { pcm, timings } = await provider.synthesize('Market Cycle Gurus', 'en_US-test-medium')

    const spoken = await engine.speak('Market Cycle Gurus')
    const lead = Math.round((RATE * PIPER_HEADING_LEAD_MS) / 1000)
    const tail = Math.round((RATE * PIPER_PARAGRAPH_PAUSE_MS) / 1000)
    expect(pcm.length).toBe(lead + spoken.audio.length + tail)
    expect(timings![0].startMs).toBeGreaterThanOrEqual((lead / RATE) * 1000)
  })

  // Audio compatibility: every Piper rendition already made was stitched
  // with these silences, and a book keeps playing only while a regenerated
  // chunk is stitched the same way. The numbers are written out here on
  // purpose (22050 Hz: 250 ms = 5513 samples, 600 ms = 13230, 120 ms =
  // 2646), not read from the constants, so changing a pause, or the break
  // policy that decides where one goes, fails this test.
  it('stitches sentences, paragraphs and cut pieces with the shipped silences', async () => {
    const engine = fakeEngine(true)
    const provider = new PiperTtsProvider({ loader: async () => engine })
    const len = async (t: string) => (await engine.speak(t)).audio.length

    const prose = 'Hello there. Good night.\n\nThe end.'
    const a = await provider.synthesize(prose, 'en_US-test-medium')
    expect(a.pcm.length).toBe((await len('Hello there.')) + 5513 + (await len('Good night.')) + 13230 + (await len('The end.')))

    const long = `${'abc '.repeat(120)}end.`
    const pieces = splitLongSentence(long)
    expect(pieces.length).toBeGreaterThan(1)
    const b = await provider.synthesize(long, 'en_US-test-medium')
    let expected = 2646 * (pieces.length - 1)
    for (const piece of pieces) expected += await len(piece)
    expect(b.pcm.length).toBe(expected)
  })
})
