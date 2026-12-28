import { floatToPcm16 } from '@/lib/audio/pcm'
import type { ChunkWordTiming, TtsProvider, Voice } from './types'
import { TtsProviderError } from './types'
import { KOKORO_VOICES, DEFAULT_KOKORO_VOICE } from './kokoro-voices'
import { KOKORO_MODEL_ID, KOKORO_BACKEND, type KokoroBackend } from './kokoro-backend'
import { segmentSentences } from '@/lib/text/sentences'
import { createWorkerLoader, spawnKokoroWorker } from './kokoro-worker-loader'
import { abortError, raceAbort } from '@/lib/abort'
import { clientLog } from '@/lib/log/client'
import { funnel } from '@/lib/log/funnel'
import { modelCached } from '@/lib/model-cache'
import { phonemeSpans, totalFrames, SAMPLES_PER_FRAME } from './kokoro-timings'
import { alignSegment, interpolateSegment } from './kokoro-align'

/** Kokoro's own chunking guidance; our chunker already caps well below this. */
const MAX_CHARS = 4500

/**
 * Kokoro stops generating at roughly this duration no matter how much text
 * it is given, and says nothing about it. Measured in a browser: 300 chars
 * produced 22.0s, 600 produced 28.6s, and 900 and 1200 produced 28.6s
 * exactly — identical audio for twice the words.
 *
 * On the real book that silently dropped ~9,456 characters across 92 of 448
 * chunks (2.08% of the text), which is why long chunks appeared to stop
 * mid-thought.
 */
export const KOKORO_CAP_MS = 28_600

/**
 * The widest segment this will ever hand to one call, and the narrowest.
 *
 * These are sanity rails, not the budget. The budget itself is MEASURED per
 * run — see `msPerChar` below — because a fixed character budget is really a
 * guess about a speaking rate, and that guess broke this book twice in both
 * directions: 800 chars assumed 27.68 ms/char, the real rate is ~59, and 56
 * of 61 chunks lost the tail of a segment. Guess the other way and the book
 * is chopped into needless seams, each with its own silence.
 */
export const MAX_SEGMENT_CHARS = 800
const MIN_SEGMENT_CHARS = 120

/**
 * Seed for the measured rate, in ms per character.
 *
 * Measured against real stored audio: 463 characters spoken in 27.28s,
 * bounded on both sides by spliced paragraph silence so the boundaries are
 * exact. It is only a starting point — after the first segment of a run the
 * provider uses what it actually observed.
 */
const SEED_MS_PER_CHAR = 58.9

/**
 * How much of the cap a planned segment is allowed to aim for. The margin
 * absorbs the variation between one sentence and the next; anything that
 * still overruns is caught by the re-split.
 */
const CAP_TARGET = 0.7

/**
 * How much of the token limit a planned segment aims for. Smaller than the
 * duration target because the char-to-token ratio varies sentence by
 * sentence - a line of numerals phonemizes far longer than the same number
 * of letters.
 */
const TOKEN_TARGET = 0.8

/**
 * The real limit, in the unit the model actually counts.
 *
 * Kokoro takes at most 512 phoneme tokens, two of which are the boundary
 * markers, and kokoro-js tokenizes with `truncation: true` - it discards
 * everything past that point and returns the short audio without an error.
 * Seconds and characters were only ever proxies for this number, which is
 * why both proxies were wrong.
 */
export const KOKORO_MAX_TOKENS = 510

/**
 * Fallback threshold, used only when a backend cannot report token counts
 * (a mock in a test, or a kokoro-js upgrade that moves the tokenizer).
 *
 * 0.9, not the 0.98 this used to be: a segment measured at 27,470ms came
 * back at 0.96 of the cap and sailed through, which is how the truncation
 * shipped twice. Kokoro does not stop at exactly the cap, so a threshold
 * that assumes it does will keep missing.
 */
const TRUNCATION_RATIO = 0.9

/** Halving four times takes any segment to 1/16th. Past that, something
 *  other than length is wrong and failing loudly is the honest answer. */
const MAX_RESPLIT_DEPTH = 4

/**
 * Silence inserted where the book has a deliberate blank line.
 *
 * Kokoro treats "\n\n" as ordinary whitespace and runs paragraphs together,
 * so the pause has to be added by us. 600ms is long enough to register as a
 * paragraph break rather than a breath, and short enough not to drag across
 * the 1,164 breaks this book contains.
 */
export const PARAGRAPH_PAUSE_MS = 600

/**
 * Silence between two segments inside the same paragraph.
 *
 * Needed because of the trimming below, not in spite of it. Kokoro leaves
 * roughly 350ms of silence at each end of what it generates; trimming that
 * away is what stopped finer segmentation from making the book draggy, but
 * it also removed the only gap between one sentence and the next whenever a
 * sentence happened to fall on a segment boundary. The result was a sentence
 * starting on top of the previous one - abrupt mid-paragraph, while genuine
 * paragraph breaks still sounded right, because those get their own pause.
 *
 * Sentences INSIDE a segment are untouched: the model's own phrasing already
 * spaces them, and this only replaces the boundary it can no longer hear.
 *
 * 400ms rather than the 250 it started at: 250 restored the gap but still
 * read as clipped next to the model's own inter-sentence phrasing, which the
 * trim had been removing wholesale.
 */
export const SENTENCE_PAUSE_MS = 400

/**
 * Below this amplitude a sample counts as silence when trimming segment
 * edges. From ebook2audiobook's trim_audio, which uses the same threshold.
 */
const SILENCE_THRESHOLD = 0.003

/** Kept either side of the speech so a soft onset is never clipped. */
const TRIM_BUFFER_MS = 5

/**
 * Trims the silence Kokoro leaves at the start and end of every segment.
 *
 * Measured on a real rendition, each segment boundary carried roughly 700ms
 * of dead air, which is why splitting text more finely used to make the book
 * noticeably draggier - the cost of a seam, paid once per segment. Trimming
 * the model's own silence and then splicing OUR pause where the book
 * actually has one puts the pauses where the author put them, and makes a
 * smaller segment budget close to free.
 *
 * Returns the input untouched when it is silent throughout, rather than
 * returning nothing.
 */
/**
 * Current JS heap in MB, or null where the browser does not expose it.
 *
 * performance.memory is a Chrome extension to the standard and is typed
 * nowhere, hence the cast. It measures the JS heap ONLY - GPU buffers and
 * the WASM heap are invisible to it, which is itself the useful signal: if
 * this stays flat while the process grows, the growth is not ours.
 */
function heapMb(): number | null {
  const mem = (performance as unknown as { memory?: { usedJSHeapSize?: number } }).memory
  const used = mem?.usedJSHeapSize
  return typeof used === 'number' ? Math.round(used / 1_048_576) : null
}

/** The sample range trimSilence keeps: `[start, end)`, the whole input when it is silent throughout. */
export function trimSilenceRange(
  samples: Float32Array,
  sampleRate: number,
  threshold: number = SILENCE_THRESHOLD,
): { start: number; end: number } {
  let first = -1
  let last = -1
  for (let i = 0; i < samples.length; i += 1) {
    if (Math.abs(samples[i]) > threshold) {
      if (first === -1) first = i
      last = i
    }
  }
  if (first === -1) return { start: 0, end: samples.length }

  const buffer = Math.round((sampleRate * TRIM_BUFFER_MS) / 1000)
  return {
    start: Math.max(0, first - buffer),
    end: Math.min(samples.length, last + buffer + 1),
  }
}

export function trimSilence(
  samples: Float32Array,
  sampleRate: number,
  threshold: number = SILENCE_THRESHOLD,
): Float32Array {
  const { start, end } = trimSilenceRange(samples, sampleRate, threshold)
  // slice(), not subarray(): a subarray is a VIEW, and holding one keeps the
  // whole original buffer alive. Trimming 700ms off a 28s segment would
  // still retain every byte of it, for every segment of the chunk, until the
  // join released them. A copy is a few megabytes once; a view is all of
  // them at once.
  return samples.slice(start, end)
}

/**
 * Times the words of one spoken piece in the chunk's own audio clock.
 *
 * `offMs` is where this piece's kept audio starts in the joined output. The
 * model's times are from the start of its UNTRIMMED audio, so the silence
 * trimmed off the front is taken back out before the offset is added.
 *
 * Uses the model's durations when they account for every sample of the audio
 * (the 600-samples-per-frame relation, which fails for a different model or
 * speed); otherwise spreads the words by character position over the kept
 * audio. Never throws: timing must not be able to fail audio.
 */
function timePiece(
  text: string,
  textStart: number,
  audio: RawAudioLike,
  range: { start: number; end: number },
  offMs: number,
): { words: ChunkWordTiming[]; exact: boolean } {
  const rate = audio.sampling_rate
  const trimStartMs = (range.start / rate) * 1000
  const keptMs = ((range.end - range.start) / rate) * 1000
  const clamp = (ms: number) => Math.min(Math.max(ms, offMs), offMs + keptMs)
  const place = (w: { start: number; end: number; startMs: number; endMs: number }): ChunkWordTiming => ({
    start: textStart + w.start,
    end: textStart + w.end,
    startMs: clamp(offMs + w.startMs - trimStartMs),
    endMs: clamp(offMs + w.endMs - trimStartMs),
  })
  try {
    if (
      audio.durations &&
      typeof audio.phonemes === 'string' &&
      totalFrames(audio.durations) * SAMPLES_PER_FRAME === audio.audio.length
    ) {
      const spans = phonemeSpans(audio.phonemes, audio.durations, rate)
      if (spans) return { words: alignSegment(text, spans).map(place), exact: true }
    }
  } catch {
    // Fall through to interpolation.
  }
  try {
    const endMs = (range.end / rate) * 1000
    return { words: interpolateSegment(text, trimStartMs, endMs).map(place), exact: false }
  } catch {
    return { words: [], exact: false }
  }
}

export type Segment = {
  text: string
  /** True when a paragraph separator follows, so a pause belongs after it. */
  endsParagraph: boolean
}

/** Splits one paragraph's body on sentence boundaries, within the budget. */
function splitWithinBudget(body: string, budget: number): string[] {
  if (body.length <= budget) return [body]

  // Sentence ends are the only split points that never land inside a word.
  const ends = segmentSentences(body)
    .map((sentence) => sentence.end)
    .filter((end) => end > 0)

  const pieces: string[] = []
  let start = 0

  while (start < body.length) {
    const limit = start + budget
    if (limit >= body.length) {
      pieces.push(body.slice(start))
      break
    }

    let cut = -1
    for (const end of ends) {
      if (end > start && end <= limit) cut = end
      else if (end > limit) break
    }

    // No sentence boundary inside the budget means one sentence is longer
    // than the whole budget. Fall back to the last WORD boundary before
    // giving up and cutting mid-word: a hard cut lands inside a word, and
    // both halves are then phonemized as fragments, so the seam is
    // mispronounced on both sides. (Borrowed from ebook2audiobook, which
    // regresses through hard punctuation, then soft, then whitespace before
    // it will cut blind.)
    if (cut <= start) {
      const space = body.lastIndexOf(' ', limit)
      if (space > start) cut = space + 1
    }

    // Still nothing: a single unbroken run longer than the budget. Hard-split
    // at the limit - `cut` MUST advance past `start` or this loop never
    // terminates.
    if (cut <= start) cut = limit

    pieces.push(body.slice(start, cut))
    start = cut
  }

  return pieces
}

/**
 * Splits text into pieces that each stay under Kokoro's duration cap, cutting
 * at paragraph breaks first and sentence boundaries second.
 *
 * Paragraph breaks ALWAYS end a segment, even when both sides would fit in
 * one - that is what lets a pause be inserted between them. Everything else
 * splits only when the budget requires it.
 *
 * Segments TILE the input: joining their text reproduces the original exactly,
 * separators included. That invariant is the point - this function exists
 * because text went missing once already.
 */
export function planSegments(text: string, budget: number = MAX_SEGMENT_CHARS): Segment[] {
  if (text.length === 0) return []

  // Every newline run in the real book is exactly "\n\n"; matching \n{2,}
  // keeps this consistent with segmentSentences, which splits the same way.
  const separator = /\n{2,}/g
  const blocks: { start: number; end: number; sepEnd: number }[] = []
  let cursor = 0
  let match: RegExpExecArray | null
  while ((match = separator.exec(text)) !== null) {
    blocks.push({ start: cursor, end: match.index, sepEnd: match.index + match[0].length })
    cursor = match.index + match[0].length
  }
  blocks.push({ start: cursor, end: text.length, sepEnd: text.length })

  const segments: Segment[] = []

  for (const block of blocks) {
    const body = text.slice(block.start, block.end)
    const sep = text.slice(block.end, block.sepEnd)

    // A separator with nothing before it (a trailing or doubled break) must
    // still be carried so tiling holds, but must never become a segment of
    // its own - Kokoro has no words to speak and would waste an inference
    // call on whitespace.
    if (body.trim().length === 0) {
      if (segments.length > 0) {
        const last = segments[segments.length - 1]
        last.text += body + sep
      } else if (body.length + sep.length > 0) {
        segments.push({ text: body + sep, endsParagraph: false })
      }
      continue
    }

    const pieces = splitWithinBudget(body, budget)
    pieces.forEach((piece, i) => {
      const isLast = i === pieces.length - 1
      segments.push({
        // The separator rides on the last piece so the segments still tile.
        text: isLast ? piece + sep : piece,
        // Only the last piece of a paragraph ends one: marking every piece
        // would drop a pause into the middle of a long paragraph.
        endsParagraph: isLast && sep.length > 0,
      })
    })
  }

  return segments
}

export type RawAudioLike = {
  audio: Float32Array
  sampling_rate: number
  /**
   * How many phoneme tokens the text actually needed, counted with the
   * tokenizer's truncation turned OFF. Above KOKORO_MAX_TOKENS the audio in
   * this same object is missing the overflow. Null when the backend could
   * not report it, in which case the duration check below is the fallback.
   */
  tokens?: number | null
  /**
   * The model's per-token durations, in frames, pads included (length =
   * phonemes.length + 2). These are its UNROUNDED float predictions;
   * phonemeSpans does the rounding.
   */
  durations?: Float32Array | null
  /** The phoneme string the model was fed, one token per character. */
  phonemes?: string | null
}

export type KokoroLike = {
  generate(text: string, opts: { voice: string }): Promise<RawAudioLike>
}

type KokoroFactory = {
  from_pretrained(
    modelId: string,
    opts: {
      dtype: string
      device: string
      progress_callback?: (info: { status: string; progress?: number }) => void
    },
  ): Promise<KokoroLike>
}

export type KokoroLoader = ((
  backend: KokoroBackend,
  onProgress?: (fraction: number) => void,
) => Promise<KokoroLike>) & {
  terminate?: () => void
}

/**
 * The URL the Kokoro browser bundle is served from. scripts/vendor-kokoro.mjs
 * copies it there, together with the ONNX runtime files it fetches at run time.
 */
export const KOKORO_BUNDLE_URL = '/vendor/kokoro/kokoro.web.js'

/**
 * Inference runs in a Web Worker, not on the main thread.
 *
 * Measured: on the main thread every generate() call froze the page 8 times,
 * up to ~1.5s each. Apple Silicon shares memory between CPU and GPU, so a
 * stall that long blocks WindowServer and freezes the whole desktop rather
 * than just the tab. In a worker the longest main-thread stall measured was
 * 25ms with zero stalls over 50ms, and inference ran ~36% faster for no
 * longer contending with the main thread.
 *
 * The worker still loads KOKORO_BUNDLE_URL by URL for the reason the bundle
 * test records: put that file through the bundler and its
 * `new URL(asset, import.meta.url)` lookups break and it silently falls back
 * to a CDN build we do not ship.
 *
 * Created lazily and shared: the loader spawns nothing until the first load,
 * so constructing a provider stays safe under Node, and one worker serves the
 * page instead of one per Generate click - which would strand the 305MB
 * model in memory every time.
 */
let sharedWorkerLoader: KokoroLoader | null = null

function getDefaultLoader(): KokoroLoader {
  if (!sharedWorkerLoader) {
    sharedWorkerLoader = createWorkerLoader(spawnKokoroWorker)
  }
  return sharedWorkerLoader
}

export class KokoroTtsProvider implements TtsProvider {
  readonly id = 'kokoro'
  // The first provider that cannot run on the server: the model executes in
  // the user's browser, on its processor (WASM). It CAN persist, though - the
  // browser encodes MP3 and uploads it, which is what canPersist means.
  readonly runsIn = 'browser' as const
  readonly canPersist = true
  // No rate limit of any kind: this is the user's own hardware, which is the
  // entire reason this provider exists.
  readonly limits = { maxChars: MAX_CHARS, rpm: null }

  private readonly loader: KokoroLoader
  /** What the model runs on: the processor, always (see KOKORO_BACKEND). */
  readonly backend: KokoroBackend = KOKORO_BACKEND
  private model: KokoroLike | null = null
  private loading: Promise<KokoroLike> | null = null

  /**
   * How long this voice actually takes to say a character, learned from the
   * audio it has already produced this run.
   *
   * The alternative is a fixed character budget, which is the same guess
   * wearing different clothes - and the guess has been wrong twice. Kokoro
   * imposes a hard ~28.6s ceiling per call that we cannot change, so the
   * only honest way to stay under it is to measure what this voice is doing
   * and size the next segment from that.
   */
  private msPerChar = SEED_MS_PER_CHAR

  /**
   * Characters per phoneme token, learned from what the tokenizer actually
   * produced. Null until the backend reports a count.
   */
  private charsPerToken: number | null = null

  /**
   * Characters to aim for in one call.
   *
   * Prefers the token measurement, because tokens are the unit the model
   * truncates on; falls back to the duration estimate only when nothing has
   * reported a token count yet.
   */
  private budgetChars(): number {
    const chars =
      this.charsPerToken !== null
        ? Math.round(KOKORO_MAX_TOKENS * TOKEN_TARGET * this.charsPerToken)
        : Math.round((KOKORO_CAP_MS * CAP_TARGET) / this.msPerChar)
    return Math.max(MIN_SEGMENT_CHARS, Math.min(MAX_SEGMENT_CHARS, chars))
  }

  /** Same weighting as the rate: history dominates, one segment nudges. */
  private observeTokens(chars: number, tokens: number): void {
    const ratio = chars / tokens
    this.charsPerToken =
      this.charsPerToken === null ? ratio : this.charsPerToken * 0.7 + ratio * 0.3
  }

  /**
   * Folds one segment's real rate into the estimate. Weighted toward history
   * so a single short segment - whose leading and trailing silence make it
   * look much slower per character than it is - cannot yank the budget.
   */
  private observeRate(chars: number, ms: number): void {
    if (chars < MIN_SEGMENT_CHARS) return
    this.msPerChar = this.msPerChar * 0.7 + (ms / chars) * 0.3
  }

  constructor(opts: { loader?: KokoroLoader } = {}) {
    this.loader = opts.loader ?? getDefaultLoader()
  }

  async voices(): Promise<Voice[]> {
    return KOKORO_VOICES
  }

  /**
   * Ends the worker so a stopped run gives its memory back - but only
   * once the model has loaded. A Stop during the download leaves it running
   * on purpose (see raceAbort): ending the worker there would throw away the
   * bytes already fetched, and the next Generate would start the 305MB
   * download over.
   */
  dispose(): void {
    if (!this.model) return
    this.loader.terminate?.()
    this.model = null
    this.loading = null
  }

  /**
   * Loads once and shares one in-flight promise, so the 448 chunks of a real
   * book download the model a single time - and two concurrent callers do
   * not each start their own 305MB download. A failure clears the promise so
   * the next attempt can retry rather than inheriting a cached rejection.
   */
  async load(
    onProgress?: (fraction: number) => void,
    signal?: AbortSignal,
  ): Promise<KokoroLike> {
    if (signal?.aborted) throw abortError()
    if (this.model) return this.model
    if (!this.loading) {
      const startedAt = Date.now()
      clientLog({ level: 'info', event: 'tts.model.load.started', device: this.backend.device })
      // Asked before the loader is invoked, because the loader is what
      // fills the cache. Only a load that really downloads is a funnel
      // step: a returning reader's load from cache says nothing about
      // whether they got through the wait.
      const startDevice = this.backend.device
      const startDtype = this.backend.dtype
      const downloading = modelCached().then((cached) => !cached)
      void downloading.then((yes) => {
        if (yes) clientLog(funnel('funnel.model_download_started', { engine: 'kokoro', device: startDevice, dtype: startDtype }))
      })
      this.loading = this.loader(this.backend, onProgress)
        .then((model) => {
          this.model = model
          clientLog({
            level: 'info',
            event: 'tts.model.load.succeeded',
            durationMs: Date.now() - startedAt,
          })
          void downloading.then((yes) => {
            if (!yes) return
            clientLog(
              funnel('funnel.model_download_completed', {
                engine: 'kokoro',
                device: this.backend.device,
                dtype: this.backend.dtype,
                durationMs: Date.now() - startedAt,
              }),
            )
          })
          return model
        })
        .catch((err) => {
          this.loading = null
          clientLog({
            level: 'error',
            event: 'tts.model.load.failed',
            durationMs: Date.now() - startedAt,
            err: {
              name: err instanceof Error ? err.name : 'Error',
              message: err instanceof Error ? err.message : String(err),
            },
          })
          throw err
        })
    }
    // raceAbort leaves the in-flight download running on purpose, so bytes
    // already on the wire finish into the browser cache and the next attempt
    // reuses them instead of starting over.
    return raceAbort(this.loading, signal)
  }

  async synthesize(
    text: string,
    voiceId: string,
    signal?: AbortSignal,
  ): Promise<{ pcm: Int16Array; sampleRate: number; timings?: ChunkWordTiming[] }> {
    // No `if (signal?.aborted)` fast-path here on purpose: load() already
    // checks on its first line, before the loader is ever invoked, so a
    // guard here would be redundant - and no test could tell it apart from
    // its absence, which is the tell.
    if (text.length > MAX_CHARS) {
      throw new TtsProviderError(
        this.id,
        `Text too long for one request: ${text.length} characters exceeds ${MAX_CHARS}`,
      )
    }
    let model: KokoroLike
    try {
      model = await this.load(undefined, signal)
    } catch (err) {
      // An abort during the model download is a stop, not a provider fault -
      // wrapping it as one would hide the cancellation from every caller
      // that classifies by error name.
      if (signal?.aborted) throw abortError()
      throw new TtsProviderError(
        this.id,
        `Could not load the Kokoro model: ${err instanceof Error ? err.message : String(err)}`,
      )
    }
    const voice = voiceId || DEFAULT_KOKORO_VOICE
    const segments = planSegments(text, this.budgetChars())

    // Emitted BEFORE the loop, not after: every other tts.* event fires once
    // model.generate() has already returned, so a generate() call that hangs
    // forever — the second incident that motivated this build — would
    // otherwise produce nothing at all. A `started` with no matching
    // `synthesized` is what makes a hang legible instead of just silent.
    clientLog({
      level: 'info',
      event: 'tts.chunk.started',
      chars: text.length,
      segments: segments.length,
    })

    try {
      const parts: Float32Array[] = []
      let sampleRate = 24000
      // Everything already in `parts`, speech and pauses: where the next piece
      // starts in the joined audio, which is the clock the timings are in.
      let outSamples = 0
      const push = (part: Float32Array) => {
        parts.push(part)
        outSamples += part.length
      }
      const timings: ChunkWordTiming[] = []
      let anyExact = false

      /**
       * Speaks one segment, and re-splits it if the audio comes back at the
       * cap.
       *
       * This is what makes the budget above non-load-bearing. A character
       * budget is a proxy for a TIME budget, and the conversion rate varies
       * by voice and by text — guessing it wrong is what truncated the book
       * twice. Re-splitting on suspicion cannot produce wrong audio: the
       * halves tile the same text, so the speech is the same. It only costs
       * a wasted inference on a segment that was legitimately long, and that
       * is a far better trade than silently dropping a paragraph.
       */
      const speak = async (text: string, depth: number, textStart: number): Promise<void> => {
        // Checked HERE, between segments, rather than only by the caller
        // racing this whole call: raceAbort cancels the wait, not the work,
        // so a stopped chunk used to keep generating its remaining segments
        // inside the singleton worker. The next Generate click then ran
        // concurrently with it on one ONNX session. A segment boundary is
        // the finest granularity available - model.generate() takes no
        // signal of its own.
        if (signal?.aborted) throw abortError()
        const segmentStartedAt = Date.now()
        const audio = await model.generate(text, { voice })
        sampleRate = audio.sampling_rate
        const ms = (audio.audio.length / audio.sampling_rate) * 1000

        // Exact when the backend reports it, thresholded only when it
        // cannot. A token count needs no margin and has no false positives:
        // over the limit IS truncated, by definition of what the tokenizer
        // just did.
        const truncated =
          typeof audio.tokens === 'number'
            ? audio.tokens > KOKORO_MAX_TOKENS
            : ms >= KOKORO_CAP_MS * TRUNCATION_RATIO

        if (truncated) {
          // splitWithinBudget hard-splits when no sentence boundary fits, so
          // a text longer than the halved budget always yields more than one
          // piece - the recursion cannot stall.
          const halves = planSegments(text, Math.ceil(text.length / 2))
          if (halves.length > 1 && depth < MAX_RESPLIT_DEPTH) {
            clientLog({
              level: 'warn',
              event: 'tts.segment.resplit',
              chars: text.length,
              durationMs: Math.round(ms),
              // Named to survive redaction: DENIED contains 'token' and is
              // matched as a substring, so a field called `tokens` comes out
              // [redacted] - a phoneme COUNT scrubbed as if it were a
              // credential. Renaming beats widening the denylist.
              phonemeCount: audio.tokens ?? null,
            })
            // The halves tile their parent, so each starts where the last ended.
            let at = textStart
            for (const half of halves) {
              await speak(half.text, depth + 1, at)
              at += half.text.length
            }
            return
          }

          clientLog({
            level: 'error',
            event: 'tts.chunk.truncated',
            chars: text.length,
            durationMs: Math.round(ms),
            phonemeCount: audio.tokens ?? null,
          })
          throw new TtsProviderError(
            this.id,
            `Segment of ${text.length} characters produced ${Math.round(ms)}ms of audio, at Kokoro's ~${KOKORO_CAP_MS}ms cap, and could not be split further — it was truncated.`,
          )
        }

        // Per-segment detail is deliberately `debug`: at `info` it would
        // treble the generation log for detail that only matters while
        // diagnosing.
        this.observeRate(text.length, ms)
        if (typeof audio.tokens === 'number' && audio.tokens > 0) {
          this.observeTokens(text.length, audio.tokens)
        }

        clientLog({
          level: 'debug',
          event: 'tts.segment.synthesized',
          chars: text.length,
          durationMs: Math.round(Date.now() - segmentStartedAt),
        })
        const range = trimSilenceRange(audio.audio, audio.sampling_rate)
        const timed = timePiece(text, textStart, audio, range, (outSamples / sampleRate) * 1000)
        timings.push(...timed.words)
        anyExact ||= timed.exact
        push(audio.audio.slice(range.start, range.end))
      }

      // Segments tile the text, so each starts where the last ended.
      let segmentStart = 0
      for (const [index, segment] of segments.entries()) {
        await speak(segment.text, 0, segmentStart)
        segmentStart += segment.text.length

        // A Float32Array is already zero-filled, so both pauses are silence
        // at no cost. Added once per segment, never per re-split piece.
        const isLast = index === segments.length - 1
        const pauseMs = segment.endsParagraph
          ? // The book's blank line, made audible.
            PARAGRAPH_PAUSE_MS
          : isLast
            ? // Nothing follows inside this chunk, and the next chunk brings
              // its own leading gap. A trailing pause here would just stack.
              0
            : // Restores the breath between sentences that trimming removed.
              SENTENCE_PAUSE_MS
        if (pauseMs > 0) {
          push(new Float32Array(Math.round((sampleRate * pauseMs) / 1000)))
        }
      }

      const totalSamples = parts.reduce((sum, p) => sum + p.length, 0)
      const totalDurationMs = Math.round((totalSamples / sampleRate) * 1000)
      const pcm =
        parts.length === 1
          ? floatToPcm16(parts[0])
          : (() => {
              const joined = new Float32Array(totalSamples)
              let offset = 0
              for (const part of parts) {
                joined.set(part, offset)
                offset += part.length
              }
              return floatToPcm16(joined)
            })()

      clientLog({
        level: 'info',
        event: 'tts.chunk.synthesized',
        chars: text.length,
        segments: segments.length,
        durationMs: totalDurationMs,
        // Measured rather than assumed. A JS heap that climbs chunk after
        // chunk is a leak on our side; one that sits flat while the process
        // still holds gigabytes points at onnxruntime-web's WASM heap,
        // which is not ours to fix but IS worth knowing. Chrome-only, and
        // absent elsewhere rather than faked.
        heapMb: heapMb(),
      })
      return { pcm, sampleRate, timings: anyExact ? timings : undefined }
    } catch (err) {
      // Already classified; re-throwing would double-wrap the message.
      if (err instanceof TtsProviderError) throw err
      // A cancellation is not a provider fault, and dressing it as one would
      // hide the stop from every caller that classifies by error name - the
      // runner reports it as a failed chunk, the panel shows an error rather
      // than "stopped", and /logs records a synthesis failure that never
      // happened.
      if (err instanceof Error && err.name === 'AbortError') throw err
      const providerErr = new TtsProviderError(
        this.id,
        err instanceof Error ? err.message : String(err),
      )
      clientLog({
        level: 'error',
        event: 'tts.chunk.failed',
        err: { name: providerErr.name, message: providerErr.message },
      })
      throw providerErr
    }
  }
}
