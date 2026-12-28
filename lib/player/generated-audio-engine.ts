import { nextGeneratedIndex, type Timeline } from './timeline'
import type { NarrationEngine, NarrationEvents, NarrationPosition, PlayOutcome } from './narration-engine'

/**
 * The src the element playing `chunkIndex` should be loaded with, or null
 * when that chunk has no audio here. Used to tell "this element is playing
 * the chunk the store is describing" from "this element has not caught up
 * yet".
 */
export type ResolveSrc = (chunkIndex: number) => string | null

export type GeneratedAudioSource = { timeline: Timeline; resolve: ResolveSrc }

/**
 * How long the playing element may sit without moving before it is
 * reloaded. Doubles after each retry on the same chunk, up to STALL_MAX_MS,
 * so a slow network is waited on rather than hammered.
 */
const STALL_MS = 4_000
const STALL_MAX_MS = 30_000

/**
 * Narrates pre-generated audio files through ONE <audio> element: at the
 * end of a passage the same element is given the next one. Spec section 9
 * chose a media element over Web Audio because
 * AudioBufferSourceNode.playbackRate is naive resampling that raises pitch,
 * which is unusable for narration; `preservesPitch` on a media element gives
 * browser-native pitch correction for free.
 *
 * It used to be two elements, the next passage preloading on the idle one
 * and the pair swapping at each boundary. On iPhone that hand-over was the
 * bug: after a short passage iOS parked the second element's start - its
 * audio fully loaded, no error, no sound - and narration sat silent until
 * something retried it. iOS lets an element it has seen played keep
 * playing whatever it is given next, so one element never meets that. The
 * cost is the moment it takes to open the next file at a paragraph break,
 * where a short pause reads as natural narration; prepare() warms the
 * browser's cache to keep it short.
 *
 * The `src` string the resolver returns is used as an IDENTITY CHECK below,
 * most importantly in the stale-timeupdate guard, so a resolver must return
 * a stable string per chunk. See hooks/useBlobUrls.ts.
 */
export class GeneratedAudioEngine implements NarrationEngine<GeneratedAudioSource> {
  /**
   * The element. Ref-shaped so the player can hand it to its tests, which
   * drive the real element.
   */
  readonly currentRef: { current: HTMLAudioElement | null } = { current: null }

  private timeline: Timeline = { slots: [], totalMs: 0 }
  private resolve: ResolveSrc = () => null
  private events: NarrationEvents | null = null
  /** Where the last seek put this engine. */
  private at: NarrationPosition = { chunkIndex: 0, offset: 0 }
  /**
   * The chunk the player has been told to be at, read live.
   *
   * Not the same as `at`. A seek reaches the player's store synchronously
   * and this engine only after React has re-rendered, and an element can
   * fire `timeupdate` in between. See onTime.
   */
  private readonly intendedChunk: () => number
  /**
   * True from a play() that reached the element to the next pause().
   * Tells a fresh press of Play from the player re-asserting play on a
   * re-render, which must never restart an element that has just ended.
   */
  private playing = false
  /**
   * The offset this engine last reported through onProgress.
   *
   * The player's position has two possible authors: the listener, who
   * seeked, and the element itself, echoing where it had got to. Only the
   * first is an instruction. Without knowing which, seek() treats its own
   * echo as a destination and seeks to it.
   */
  private reported: number | null = null
  /** The last file prepare() asked the browser to fetch ahead. */
  private warmed: string | null = null
  /** Kept here as well as on the element, so a muting asked for before open() is not lost. */
  private muted = false
  private listening = false
  /**
   * The stall watchdog, a safety net. On iPhone a passage could start and
   * never sound, the highlight moving on and Play only re-asking the stuck
   * element; the single element removes the hand-over that caused it, and
   * this recovers from anything like it that is left. Anything that moves
   * the element sets `moved`; a check that finds it unset reloads.
   */
  private watchdog: ReturnType<typeof setTimeout> | null = null
  private moved = false
  /** currentTime when the watchdog was armed: a locked phone may not deliver timeupdate, but the clock still moves. */
  private armedAt = 0
  private stalls = 0

  constructor(opts: { intendedChunk?: () => number } = {}) {
    this.intendedChunk = opts.intendedChunk ?? (() => this.at.chunkIndex)
  }

  open(): void {
    // Created once and kept across close(): on iPhone the element a tap has
    // started is the one iOS lets play on its own afterwards. Not rendered
    // as JSX because React would reconcile its `src` and fight the manual
    // loading below.
    if (!this.currentRef.current) {
      const el = new Audio()
      el.preload = 'auto'
      el.preservesPitch = true
      this.currentRef.current = el
    }
    const el = this.currentRef.current
    el.muted = this.muted
    if (this.listening) return
    el.addEventListener('timeupdate', this.onTime)
    el.addEventListener('ended', this.onEnded)
    el.addEventListener('error', this.onError)
    this.listening = true
  }

  close(): void {
    this.disarm()
    const el = this.currentRef.current
    if (!el) return
    el.removeEventListener('timeupdate', this.onTime)
    el.removeEventListener('ended', this.onEnded)
    el.removeEventListener('error', this.onError)
    this.listening = false
    el.pause()
    el.removeAttribute('src')
  }

  load(source: GeneratedAudioSource): void {
    this.timeline = source.timeline
    this.resolve = source.resolve
  }

  listen(events: NarrationEvents): () => void {
    this.events = events
    return () => {
      if (this.events === events) this.events = null
    }
  }

  // Point the active element at the chunk.
  seek(at: NarrationPosition, opts: { exact?: boolean } = {}): void {
    // A deliberate move within the chunk already playing goes exactly where
    // it was asked, however close: it is the listener's, not an echo. Only
    // ever within the chunk: a move to another chunk is applied by the
    // ordinary seek the player makes once it has re-rendered, which must
    // set currentTime only after changing src and calling load().
    if (opts.exact) {
      if (this.currentRef.current) this.currentRef.current.currentTime = at.offset / 1000
      return
    }
    if (at.chunkIndex !== this.at.chunkIndex) this.stalls = 0
    this.at = at
    const el = this.currentRef.current
    const slot = this.timeline.slots.find((s) => s.chunkIndex === at.chunkIndex)
    if (!el || !slot) return
    const url = this.resolve(at.chunkIndex)
    if (!url) return
    if (el.getAttribute('src') !== url) {
      el.setAttribute('src', url)
      el.load()
    }
    const active = el
    // Clamped defensively: a stored offset that is somehow larger than this
    // slot's own duration (e.g. a late/stale write from a previous chunk,
    // see the timeupdate guard below) must never seek the element past its
    // end, which would either skip the chunk immediately or start partway
    // through it.
    const clampedOffsetMs = Math.max(0, Math.min(at.offset, slot.durationMs))

    // Only seek when the element is not already there.
    //
    // The player calls this whenever `slot` changes, and `slot` gets a NEW
    // IDENTITY every time the manifest refresh replaces the entries -
    // roughly every ten seconds while a book is generating - even though its
    // contents are unchanged. Re-assigning currentTime is a real seek every
    // time, and a seek mid playback is expensive: measured against a 92s
    // chunk, repeated seeking held playback at 0.00s through 25 of them. The
    // audio "breaking" and jumping to the next chunk was this, compounding.
    const SEEK_TOLERANCE_MS = 250

    // An offset the element itself reported is not somewhere to go, it is
    // where it already was. The player calls this whenever `slot` changes
    // identity - every manifest refresh, and every chunk stored by a run in
    // progress - and generation is precisely when the store lags furthest
    // behind: the CPU is busy synthesizing, timeupdate fires less often and
    // renders queue, so the offset can be most of a second stale. Seeking
    // to it plays that second again, which is heard as the narrator
    // repeating a few words each time a chunk lands.
    const echo = this.reported !== null && Math.abs(at.offset - this.reported) < 1

    if (!echo && Math.abs(active.currentTime * 1000 - clampedOffsetMs) > SEEK_TOLERANCE_MS) {
      active.currentTime = clampedOffsetMs / 1000
    }
  }

  /**
   * Fetch the next passage's file ahead, so opening it at the boundary is
   * a cache hit. A blob: URL is already in memory and needs nothing.
   */
  prepare(chunkIndex: number | null): void {
    const url = chunkIndex === null ? null : this.resolve(chunkIndex)
    if (!url || url.startsWith('blob:') || url === this.warmed) return
    this.warmed = url
    if (typeof fetch === 'function') void fetch(url).catch(() => {})
  }

  play(): PlayOutcome {
    const el = this.currentRef.current
    if (!el) return 'waiting'
    const chunkIndex = this.at.chunkIndex
    // The passage has audio, but this device has not finished reading it:
    // audio kept in the browser gets its object URL from an async
    // IndexedDB read. Calling play() now would start an element with
    // nothing (or the previous passage) loaded, and the load() that
    // follows when the URL lands aborts that play - the element sits
    // paused under a Pause button until the listener presses twice. Wait:
    // the player asks again when its resolver changes, after seek() has
    // loaded the source.
    //
    // Clicking a line to listen from it while audio runs is the same case:
    // the element still holds the passage you were on. Pause it rather
    // than let the old passage keep talking under the new position.
    if (!this.resolve(chunkIndex)) {
      el.pause()
      return 'waiting'
    }
    // The player re-asserts play whenever its resolver changes, and that
    // legitimately happens mid-playback - the blob-storage resolver gets a
    // new identity whenever the IndexedDB window shifts. That is an async
    // read, so it can land in the instant between a passage's last
    // `timeupdate` and its `ended` event, while `el` is the element that
    // JUST finished. play() on an ended media element seeks it back to 0 and
    // starts it over - audibly, the first syllable of the passage that just
    // ended, repeated - and the `ended` handler (which owns advancing to the
    // next passage) then promotes the other element out from under it.
    // Never restart what has already ended.
    //
    // Only on a re-run while already playing, though: a fresh press of
    // Play on an ended element - the last passage of the book, after the
    // player paused at its end - is a request to hear it again, and
    // skipping it would leave a Pause button over silence.
    if (el.ended && this.playing) return 'continuing'
    const outcome: PlayOutcome = this.playing ? 'continuing' : 'started'
    // A press on an element that never got anything is a reason to fetch
    // again: play() alone only re-asks a load that is stuck.
    if (!this.playing && el.readyState === HTMLMediaElement.HAVE_NOTHING && el.getAttribute('src')) el.load()
    // play() returns a promise that rejects with AbortError whenever a
    // later load()/src change supersedes it before it resolves - exactly
    // what happens on a cross-chunk scrub. That rejection is expected and
    // benign, so it must not propagate as an unhandled rejection (Next.js
    // renders those as a runtime error overlay, which is what the user
    // hit). Any other rejection (e.g. NotAllowedError from the browser's
    // autoplay policy) is a real failure, and goes to the player.
    el.play().then(() => this.events?.onStarted?.(), (err: unknown) => {
      if (err instanceof DOMException && err.name === 'AbortError') return
      this.events?.onError({ chunkIndex, next: null, error: { kind: 'start', cause: err } })
    })
    this.playing = true
    this.arm(STALL_MS)
    return outcome
  }

  pause(): boolean {
    const was = this.playing
    this.currentRef.current?.pause()
    this.playing = false
    this.disarm()
    return was
  }

  setRate(rate: number): void {
    const el = this.currentRef.current
    if (!el) return
    el.preservesPitch = true
    // load() resets playbackRate to the default. The player re-applies the
    // speed after each passage's load, but the watchdog's reload has nobody
    // behind it: without the default set, a retried passage plays at 1x.
    el.defaultPlaybackRate = rate
    el.playbackRate = rate
  }

  setMuted(muted: boolean): void {
    this.muted = muted
    const el = this.currentRef.current
    if (el) el.muted = muted
  }

  now(): number | null {
    return this.currentRef.current ? this.currentRef.current.currentTime * 1000 : null
  }

  private onTime = (event: Event) => {
    const el = event.currentTarget as HTMLAudioElement
    this.moved = true
    // A `timeupdate` can belong to the file before the one the player now
    // names: one queued just after `ended`, or one fired after a seek,
    // skip or scrub moved the player's position but before React re-ran
    // the effect that loads the new file. The store's setState is
    // synchronous and React's commit is not, so in between the element
    // still holds the PREVIOUS file, and its currentTime belongs to that
    // file. Reporting it anyway pairs the old chunk's position with the new
    // chunk's index, which seeks the new passage past its own end at a
    // boundary, moves the scrubber thumb off where it was dragged,
    // highlights the wrong sentence, and can be persisted as the resume
    // point.
    //
    // The intended chunk is read live rather than from `at` precisely
    // because `at` is the stale half of the race: at this instant it still
    // holds the pre-seek index, so comparing against it would compare the
    // old src with the old src and let every stale write through.
    if (el.getAttribute('src') !== this.resolve(this.intendedChunk())) return
    const ms = el.currentTime * 1000
    // Recorded BEFORE the report, so seek() can never see the new offset
    // without the note that this engine authored it.
    this.reported = ms
    this.events?.onProgress({ chunkIndex: this.intendedChunk(), offset: ms })
  }

  private onEnded = () => {
    this.moved = true
    const chunkIndex = this.at.chunkIndex
    // Step over chunks with no audio rather than stalling: a book being
    // generated has holes, and stopping at the first one would make the
    // player look broken. The player moves to `next`, and its seek loads
    // that file into this same element.
    const next = nextGeneratedIndex(this.timeline, chunkIndex + 1)
    this.events?.onEnded({ chunkIndex, next })
  }

  private onError = () => {
    const el = this.currentRef.current
    const chunkIndex = this.at.chunkIndex
    // Recover exactly as `ended` does, so one transient failure among 448
    // sequential requests costs one chunk rather than the session. The
    // move to `next` loads a new file, which is what clears the element's
    // error: play() on an element left at NETWORK_NO_SOURCE with no
    // intervening load() rejects again, forever.
    const next = nextGeneratedIndex(this.timeline, chunkIndex + 1)
    this.events?.onError({ chunkIndex, next, error: { kind: 'chunk', mediaErrorCode: el?.error?.code ?? null } })
  }

  private arm(ms: number): void {
    this.disarm()
    this.moved = false
    this.armedAt = this.currentRef.current?.currentTime ?? 0
    this.watchdog = setTimeout(() => this.checkStall(ms), ms)
  }

  private disarm(): void {
    if (this.watchdog) clearTimeout(this.watchdog)
    this.watchdog = null
  }

  private checkStall(ms: number): void {
    this.watchdog = null
    const el = this.currentRef.current
    if (!this.playing || !el || el.ended) return
    if (this.moved || el.currentTime !== this.armedAt) {
      this.arm(STALL_MS)
      return
    }
    this.stalls += 1
    this.events?.onStall?.({
      chunkIndex: this.at.chunkIndex,
      attempt: this.stalls,
      readyState: el.readyState,
      networkState: el.networkState,
    })
    // Reload from where it was: a fresh fetch is what a stuck load needs,
    // and the offset survives it.
    const offset = el.currentTime
    el.load()
    if (offset > 0) {
      el.addEventListener('loadedmetadata', () => { el.currentTime = offset }, { once: true })
    }
    el.play().catch(() => {})
    this.arm(Math.min(ms * 2, STALL_MAX_MS))
  }
}
