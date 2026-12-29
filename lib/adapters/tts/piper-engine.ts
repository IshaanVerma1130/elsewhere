import { alignPiperSentence, wordsNeedingWeights, wordWeights, type SentenceWord } from './piper-align'
import { piperPhonemes, phonemesToIds, textPhonemes, type Espeak, type PhonemeIdMap } from './piper-phonemize'
import { piperGlyphs, piperTotalFrames, PIPER_HOP } from './piper-timings'

/** The slice of a Piper voice's `.onnx.json` this reads. */
export type PiperConfig = {
  audio: { sample_rate: number }
  espeak: { voice: string }
  inference: { noise_scale: number; length_scale: number; noise_w: number }
  num_speakers: number
  phoneme_id_map: PhonemeIdMap
  /** Absent on older voices, which are all eSpeak. */
  phoneme_type?: string
  vowel_clusters?: string[][]
}

/** The phoneme types this runs. The others (pinyin, kana, ...) each need a model of their own. */
const SUPPORTED_PHONEME_TYPES = ['espeak', 'text']

/** The slice of onnxruntime-web this uses, so a test can stand in for it. */
export type OrtLike = {
  Tensor: new (type: 'int64' | 'float32', data: BigInt64Array | Float32Array, dims: number[]) => unknown
}
export type SessionLike = {
  outputNames: readonly string[]
  run(feeds: Record<string, unknown>): Promise<Record<string, { data: ArrayLike<number> }>>
}

/** One spoken sentence. Chars are offsets into the text that was spoken; ms from the start of `audio`. */
export type Spoken = {
  audio: Float32Array
  sampleRate: number
  words: SentenceWord[]
  /** True when the words were timed from the model's own durations. */
  exact: boolean
}

export type PiperEngine = {
  speak(text: string): Promise<Spoken>
}

/**
 * One loaded voice. Everything model-specific lives here: text to phoneme
 * ids, the inference call, and turning the model's durations into word
 * times. The provider above it knows nothing about phonemes.
 *
 * Durations come from the stock model's `/Ceil` node, made a graph output
 * by exposePiperDurations (piper-onnx-patch.ts), which reports the output's
 * name. When it found none, `durations` is null: the voice still speaks,
 * its words spread by character position and flagged inexact, which the
 * provider turns into "no timings".
 */
export function createPiperEngine(deps: {
  ort: OrtLike
  session: SessionLike
  config: PiperConfig
  espeak: Espeak
  /** The duration output's name, or null when the model has none. */
  durations: string | null
}): PiperEngine {
  const { ort, session, config, espeak, durations } = deps
  const hasDurations = durations !== null && session.outputNames.includes(durations)
  const sampleRate = config.audio.sample_rate
  const multiSpeaker = config.num_speakers > 1
  const phonemeType = config.phoneme_type ?? 'espeak'
  if (!SUPPORTED_PHONEME_TYPES.includes(phonemeType)) {
    throw new Error(`This voice reads ${phonemeType} phonemes, which this player cannot make`)
  }

  return {
    async speak(text) {
      const phonemes = phonemeType === 'text' ? textPhonemes(text) : await piperPhonemes(text, espeak, config.espeak.voice)
      const { ids, symbols } = phonemesToIds(phonemes, config.phoneme_id_map, config.vowel_clusters)
      const { noise_scale, length_scale, noise_w } = config.inference
      const feeds: Record<string, unknown> = {
        input: new ort.Tensor('int64', BigInt64Array.from(ids, BigInt), [1, ids.length]),
        input_lengths: new ort.Tensor('int64', BigInt64Array.of(BigInt(ids.length)), [1]),
        scales: new ort.Tensor('float32', Float32Array.of(noise_scale, length_scale, noise_w), [3]),
      }
      if (multiSpeaker) feeds.sid = new ort.Tensor('int64', BigInt64Array.of(0n), [1])

      const out = await session.run(feeds)
      // Copied: the tensor's buffer belongs to the runtime and is reused.
      const audio = Float32Array.from(out.output.data)
      const audioMs = (audio.length / sampleRate) * 1000

      let words: SentenceWord[] = []
      let exact = false
      try {
        const frames = hasDurations && out[durations!] ? Array.from(out[durations!].data) : null
        // The sum-equals-length relation is what says these durations are THIS audio's.
        // Letters are not phonemes, so a text voice has no phoneme times to read words from.
        if (frames && phonemeType === 'espeak' && piperTotalFrames(frames) * PIPER_HOP === audio.length) {
          const glyphs = piperGlyphs(symbols, frames, sampleRate)
          if (glyphs) {
            const weights = await wordWeights(wordsNeedingWeights(text, glyphs), espeak, config.espeak.voice)
            ;({ words, exact } = alignPiperSentence(text, glyphs, audioMs, weights))
          }
        }
        if (!exact) words = alignPiperSentence(text, [], audioMs).words
      } catch {
        // Timing must not be able to fail audio.
        words = []
        exact = false
      }
      return { audio, sampleRate, words, exact }
    },
  }
}
