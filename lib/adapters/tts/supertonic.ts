import type { ChunkWordTiming, TtsProvider, Voice } from './types'
import { TtsProviderError } from './types'
import { createSupertonicWorkerLoader, spawnSupertonicWorker, type SupertonicEngine, type SupertonicLoader } from './supertonic-worker-loader'
import { SUPERTONIC_MAX_PIECE_CHARS, SUPERTONIC_SPEED, SUPERTONIC_STEPS, SUPERTONIC_VOICES } from './supertonic-voices'
import { estimateWordTimings, trimToSpeech } from './supertonic-timings'
import { splitLongSentence } from './piper'
import { isHeadingChunk, silenceSamples, type BreakPolicy } from './breaks'
import { segmentSentences } from '@/lib/text/sentences'
import { abortError, raceAbort } from '@/lib/abort'
import { floatToPcm16 } from '@/lib/audio/pcm'

const MAX_CHARS = 4500

/**
 * Passages one worker serves before it is replaced. ONNX Runtime's WebGPU
 * keeps a buffer for every tensor shape it has seen and never returns one,
 * and every sentence is a new length. That took Kokoro's GPU process from
 * 3 GB to 8 GB in five minutes (git: 743cd78c); only ending the process that
 * owns the buffers frees them. Supertonic measured flat on an M3 over 49
 * minutes of audio, so this is insurance for other GPUs and runtime
 * versions: a restart is about 1.6 s from the cache, once in about five
 * minutes of generating.
 */
export const SUPERTONIC_RECYCLE_AFTER = 40

/** Quiet kept either side of the speech when a clip is trimmed. */
const SUPERTONIC_EDGE_MS = 60

/**
 * Supertonic's breaks. The model ends every clip in about 0.6 s of
 * near-silence and starts it with about 0.45 s, and inside one call it
 * leaves only 0.1-0.4 s between sentences (scripts/bench-browser/probe.ts).
 * So clips are trimmed to the speech plus SUPERTONIC_EDGE_MS each side, and
 * these silences are all that separates them: a sentence ends up about
 * 0.37 s from the next, a paragraph about 0.72 s, as one call would leave it.
 * The model cannot be told about a paragraph: its front end folds newlines
 * to spaces. Its own silence is not set by punctuation either (a comma
 * leaves 0-0.2 s, a colon 0.2-0.3 s, depending on the voice), so nothing is
 * added inside a sentence.
 */
export const SUPERTONIC_BREAKS: BreakPolicy = {
  headingLeadMs: 400,
  pieceGapMs: 120,
  pauseAfterMs({ gapAfter, isLast, headingChunk }) {
    if (/\n{2,}/.test(gapAfter)) return 600
    if (isLast) return headingChunk ? 600 : 0
    return 250
  },
}

let defaultLoader: SupertonicLoader | null = null
function getDefaultLoader(): SupertonicLoader {
  defaultLoader ??= createSupertonicWorkerLoader(spawnSupertonicWorker)
  return defaultLoader
}

/**
 * Supertonic 3 narration in the browser, on the GPU (WebGPU), chosen for a
 * run when the voice is a Supertonic voice (engineForVoice).
 *
 * Contract matches PiperTtsProvider: raw Int16 PCM at the model's own rate
 * (44.1 kHz), plus word timings. The model reports one duration per
 * sentence, not per word, so the words are placed from the audio's own
 * pauses and syllable counts (supertonic-timings.ts): an estimate, but
 * anchored clause by clause, not a constant speaking rate.
 */
export class SupertonicTtsProvider implements TtsProvider {
  readonly id = 'supertonic'
  readonly runsIn = 'browser' as const
  readonly canPersist = true
  readonly limits = { maxChars: MAX_CHARS, rpm: null }
  private readonly breaks = SUPERTONIC_BREAKS

  private readonly loader: SupertonicLoader
  private ready: Promise<SupertonicEngine> | null = null
  private sinceRecycle = 0

  constructor(opts: { loader?: SupertonicLoader } = {}) {
    this.loader = opts.loader ?? getDefaultLoader()
  }

  async voices(): Promise<Voice[]> {
    return SUPERTONIC_VOICES
  }

  dispose(): void {
    this.loader.terminate?.()
    this.ready = null
    this.sinceRecycle = 0
  }

  /** Loads the model once and shares the in-flight promise; a failure clears it so the next call retries. */
  async load(onProgress?: (fraction: number) => void, signal?: AbortSignal): Promise<SupertonicEngine> {
    if (signal?.aborted) throw abortError()
    if (!this.ready) {
      const ready = this.loader(onProgress)
      this.ready = ready
      ready.catch(() => {
        if (this.ready === ready) this.ready = null
      })
    }
    return raceAbort(this.ready, signal)
  }

  async synthesize(
    text: string,
    voiceId: string,
    signal?: AbortSignal,
  ): Promise<{ pcm: Int16Array; sampleRate: number; timings?: ChunkWordTiming[] }> {
    if (text.length > MAX_CHARS) {
      throw new TtsProviderError(this.id, `Text too long for one request: ${text.length} characters exceeds ${MAX_CHARS}`)
    }
    let engine: SupertonicEngine
    try {
      // Between passages, never during one: a call in flight would wait on a
      // worker that no longer exists.
      if (this.sinceRecycle >= SUPERTONIC_RECYCLE_AFTER) this.dispose()
      engine = await this.load(undefined, signal)
      this.sinceRecycle += 1
    } catch (err) {
      if (signal?.aborted) throw abortError()
      throw new TtsProviderError(this.id, `Could not load the Supertonic model: ${err instanceof Error ? err.message : String(err)}`)
    }
    try {
      const parts: Float32Array[] = []
      let sampleRate = 0
      // Everything already in `parts`, speech and pauses: where the next
      // piece starts, which is the clock the timings are in.
      let outSamples = 0
      const push = (part: Float32Array) => {
        parts.push(part)
        outSamples += part.length
      }
      const timings: ChunkWordTiming[] = []
      const sentences = segmentSentences(text)
      const headingChunk = isHeadingChunk(text, sentences)
      for (const [index, sentence] of sentences.entries()) {
        let at = sentence.start
        const pieces = splitLongSentence(sentence.text, SUPERTONIC_MAX_PIECE_CHARS)
        for (const [p, piece] of pieces.entries()) {
          if (signal?.aborted) throw abortError()
          const spoken = await engine.speak(piece, voiceId, SUPERTONIC_STEPS, SUPERTONIC_SPEED)
          sampleRate = spoken.sampleRate
          const audio = trimToSpeech(spoken.audio, sampleRate, SUPERTONIC_EDGE_MS)
          if (index === 0 && p === 0 && headingChunk) push(silenceSamples(sampleRate, this.breaks.headingLeadMs))
          const offMs = (outSamples / sampleRate) * 1000
          for (const w of estimateWordTimings(piece, audio, sampleRate)) {
            timings.push({ start: at + w.start, end: at + w.end, startMs: offMs + w.startMs, endMs: offMs + w.endMs })
          }
          push(audio)
          at += piece.length
          if (p < pieces.length - 1) push(silenceSamples(sampleRate, this.breaks.pieceGapMs))
        }
        const isLast = index === sentences.length - 1
        const gapAfter = text.slice(sentence.end, isLast ? text.length : sentences[index + 1].start)
        const pauseMs = this.breaks.pauseAfterMs({ gapAfter, isLast, headingChunk })
        if (pauseMs > 0 && sampleRate > 0) push(silenceSamples(sampleRate, pauseMs))
      }
      const joined = new Float32Array(outSamples)
      let offset = 0
      for (const part of parts) {
        joined.set(part, offset)
        offset += part.length
      }
      return { pcm: floatToPcm16(joined), sampleRate: sampleRate || 44100, timings: timings.length > 0 ? timings : undefined }
    } catch (err) {
      if (err instanceof TtsProviderError) throw err
      if (err instanceof Error && err.name === 'AbortError') throw err
      throw new TtsProviderError(this.id, err instanceof Error ? err.message : String(err))
    }
  }
}
