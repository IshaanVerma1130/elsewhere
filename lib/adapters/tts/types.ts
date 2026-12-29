export type Voice = {
  id: string
  name: string
  description: string
}

/** One spoken word. Chars are offsets into the text passed to synthesize(); ms from the start of the returned PCM. */
export type ChunkWordTiming = { start: number; end: number; startMs: number; endMs: number }

export interface TtsProvider {
  id: string
  voices(): Promise<Voice[]>
  /**
   * Returns RAW PCM. Encoding, storage and caching are the pipeline's job.
   *
   * The signal is not just for politeness. A chunk is synthesised as several
   * segments in sequence, and racing the whole call against an abort - which
   * is what callers did before this parameter existed - cancels the WAIT
   * while the work grinds on. With a module-singleton worker behind it, the
   * next Generate click then shares a session with the run the user thought
   * they had stopped, doubling GPU pressure on the machine that worker
   * exists to keep responsive. Implementations should check it between
   * segments and throw an AbortError.
   */
  synthesize(
    text: string,
    voiceId: string,
    signal?: AbortSignal,
  ): Promise<{ pcm: Int16Array; sampleRate: number; timings?: ChunkWordTiming[] }>
  runsIn: 'server' | 'browser' | 'both'
  canPersist: boolean
  limits: { maxChars: number; rpm: number | null }
}

/** Daily or per-minute quota is gone. The book parks and resumes later. */
export class QuotaExhaustedError extends Error {
  constructor(
    message = 'TTS quota exhausted',
    readonly retryAfterMs: number | null = null,
  ) {
    super(message)
    this.name = 'QuotaExhaustedError'
  }
}

/** Any other provider failure, with the provider named for diagnosis. */
export class TtsProviderError extends Error {
  constructor(
    readonly providerId: string,
    message: string,
  ) {
    super(message)
    this.name = 'TtsProviderError'
  }
}
