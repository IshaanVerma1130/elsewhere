import type { ChunkWordTiming, TtsProvider, Voice } from './types'
import { TtsProviderError } from './types'
import { PIPER_VOICES, NEW_BOOK_PIPER_VOICE } from './piper-voices'
import { createPiperWorkerLoader, spawnPiperWorker, type PiperLoader } from './piper-worker-loader'
import type { PiperEngine } from './piper-engine'
import { isHeadingChunk, silenceSamples, type BreakPolicy } from './breaks'
import { segmentSentences } from '@/lib/text/sentences'
import { abortError, raceAbort } from '@/lib/abort'
import { floatToPcm16 } from '@/lib/audio/pcm'
import { clientLog } from '@/lib/log/client'
import { funnel } from '@/lib/log/funnel'
import { piperVoiceCached } from './piper-model-cache'

export { type PiperLoader } from './piper-worker-loader'

const MAX_CHARS = 4500

/**
 * The longest text handed to the model in one call. VITS has no hard cap the
 * way Kokoro's 510 tokens is one, but a very long input is run as one
 * sequence, so memory and latency grow with it and prosody over a 600
 * character sentence is poor. piper-tts-web cuts at 400; so does this.
 */
export const MAX_PIECE_CHARS = 400

/**
 * Silence after a sentence inside a paragraph. Piper's own CLI default is
 * 200ms; its voices end each sentence in very little silence of their own,
 * so unlike Kokoro nothing is trimmed and only this separates them.
 */
export const PIPER_SENTENCE_PAUSE_MS = 250

/** Silence at a paragraph break, the same as the Kokoro path so a book sounds alike on either. */
export const PIPER_PARAGRAPH_PAUSE_MS = 600

/**
 * Silence before a heading. The prose chunk ahead of it ends with none, so
 * without this a heading follows the last word of the section before it with
 * no breath at all.
 */
export const PIPER_HEADING_LEAD_MS = 500

/**
 * Cuts one sentence into pieces of at most `max` characters, at the last
 * clause mark before the limit, else the last space, else blind. The pieces
 * tile the sentence, so offsets into them add up.
 */
export function splitLongSentence(text: string, max: number = MAX_PIECE_CHARS): string[] {
  if (text.length <= max) return [text]
  const pieces: string[] = []
  let start = 0
  while (start < text.length) {
    if (text.length - start <= max) {
      pieces.push(text.slice(start))
      break
    }
    const window = text.slice(start, start + max)
    let cut = Math.max(window.lastIndexOf(', '), window.lastIndexOf('; '), window.lastIndexOf(': ')) + 2
    if (cut <= 2) cut = window.lastIndexOf(' ') + 1
    if (cut <= 1) cut = max
    pieces.push(text.slice(start, start + cut))
    start += cut
  }
  return pieces
}

/**
 * Piper's voices end a sentence in almost no silence of their own, so every
 * break is the provider's. Audio compatibility: these numbers and the rules
 * below decide the samples of every Piper rendition already made (the
 * golden test in piper.test.ts pins them).
 */
export const PIPER_BREAKS: BreakPolicy = {
  headingLeadMs: PIPER_HEADING_LEAD_MS,
  pieceGapMs: 120,
  pauseAfterMs({ gapAfter, isLast, headingChunk }) {
    // A paragraph pause only where the text really has a blank line. The
    // sentence splitter marks the last sentence of every paragraph,
    // including the one that ends the chunk, and a pause there would
    // stack on the next chunk's own opening.
    if (/\n{2,}/.test(gapAfter)) return PIPER_PARAGRAPH_PAUSE_MS
    if (isLast) return headingChunk ? PIPER_PARAGRAPH_PAUSE_MS : 0
    return PIPER_SENTENCE_PAUSE_MS
  },
}

let defaultLoader: PiperLoader | null = null
function getDefaultLoader(): PiperLoader {
  defaultLoader ??= createPiperWorkerLoader(spawnPiperWorker)
  return defaultLoader
}

/**
 * Piper (VITS) narration in the browser, chosen for a run when the voice
 * is a Piper voice (engineForVoice).
 *
 * Contract matches KokoroTtsProvider: raw Int16 PCM at the voice's own sample
 * rate (16000 for low, 22050 for medium), plus word timings in the chunk's
 * own clock when the model reported durations.
 */
export class PiperTtsProvider implements TtsProvider {
  readonly id = 'piper'
  readonly runsIn = 'browser' as const
  readonly canPersist = true
  readonly limits = { maxChars: MAX_CHARS, rpm: null }
  private readonly breaks = PIPER_BREAKS

  private readonly loader: PiperLoader
  private engine: { voiceId: string; ready: Promise<PiperEngine> } | null = null

  constructor(opts: { loader?: PiperLoader } = {}) {
    this.loader = opts.loader ?? getDefaultLoader()
  }

  async voices(): Promise<Voice[]> {
    return PIPER_VOICES
  }

  dispose(): void {
    this.loader.terminate?.()
    this.engine = null
  }

  /** Loads a voice once and shares the in-flight promise; a failure clears it so the next call retries. */
  async load(voiceId: string, onProgress?: (fraction: number) => void, signal?: AbortSignal): Promise<PiperEngine> {
    if (signal?.aborted) throw abortError()
    if (!this.engine || this.engine.voiceId !== voiceId) {
      // Asked before the loader runs, because the loader is what fills the
      // cache. Only a real download is a funnel step, as for Kokoro.
      const startedAt = Date.now()
      const downloading = piperVoiceCached(voiceId).then((cached) => !cached)
      void downloading.then((yes) => {
        if (yes) clientLog(funnel('funnel.model_download_started', { engine: 'piper', voiceId }))
      })
      const ready = this.loader(voiceId, onProgress)
      void ready.then(
        () =>
          downloading.then((yes) => {
            if (yes) clientLog(funnel('funnel.model_download_completed', { engine: 'piper', voiceId, durationMs: Date.now() - startedAt }))
          }),
        () => {},
      )
      this.engine = { voiceId, ready }
      ready.catch(() => {
        if (this.engine?.ready === ready) this.engine = null
      })
    }
    return raceAbort(this.engine.ready, signal)
  }

  async synthesize(
    text: string,
    voiceId: string,
    signal?: AbortSignal,
  ): Promise<{ pcm: Int16Array; sampleRate: number; timings?: ChunkWordTiming[] }> {
    if (text.length > MAX_CHARS) {
      throw new TtsProviderError(this.id, `Text too long for one request: ${text.length} characters exceeds ${MAX_CHARS}`)
    }
    let engine: PiperEngine
    try {
      engine = await this.load(voiceId || NEW_BOOK_PIPER_VOICE, undefined, signal)
    } catch (err) {
      if (signal?.aborted) throw abortError()
      throw new TtsProviderError(this.id, `Could not load the Piper voice: ${err instanceof Error ? err.message : String(err)}`)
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
      let anyExact = false

      const sentences = segmentSentences(text)
      const headingChunk = isHeadingChunk(text, sentences)
      for (const [index, sentence] of sentences.entries()) {
        let at = sentence.start
        const pieces = splitLongSentence(sentence.text)
        for (const [p, piece] of pieces.entries()) {
          // Between pieces: the finest granularity, as with Kokoro's segments.
          // The worker takes no signal of its own.
          if (signal?.aborted) throw abortError()
          const spoken = await engine.speak(piece)
          sampleRate = spoken.sampleRate
          if (index === 0 && p === 0 && headingChunk) push(silenceSamples(sampleRate, this.breaks.headingLeadMs))
          const offMs = (outSamples / sampleRate) * 1000
          for (const w of spoken.words) {
            timings.push({ start: at + w.start, end: at + w.end, startMs: offMs + w.startMs, endMs: offMs + w.endMs })
          }
          anyExact ||= spoken.exact
          push(spoken.audio)
          // A cut inside a sentence is a breath, not a stop.
          if (p < pieces.length - 1) push(silenceSamples(sampleRate, this.breaks.pieceGapMs))
          at += piece.length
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
      return { pcm: floatToPcm16(joined), sampleRate: sampleRate || 22050, timings: anyExact ? timings : undefined }
    } catch (err) {
      if (err instanceof TtsProviderError) throw err
      if (err instanceof Error && err.name === 'AbortError') throw err
      throw new TtsProviderError(this.id, err instanceof Error ? err.message : String(err))
    }
  }
}
