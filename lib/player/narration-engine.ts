/**
 * What the player talks to when it wants something narrated.
 *
 * The player (useAudiobookPlayer) owns the decisions that do not depend on
 * how the sound is made: where the listener is, what to do at the end of the
 * book, which chunks to step over, what to log. An engine owns the medium:
 * today two <audio> elements playing generated files (GeneratedAudioEngine),
 * and later the browser's own speech voices, which have no files at all.
 *
 * The player calls these from React effects, so every method is called far
 * more often than the position actually changes - on every manifest refresh,
 * every resolver identity, every passage boundary. An engine must treat a
 * call that changes nothing as nothing to do. Repeating work it is already
 * doing (re-seeking, re-starting) is audible.
 */

/**
 * A place in the narration: a chunk, and how far into it.
 *
 * `offset` is in the engine's own unit. For GeneratedAudioEngine that is
 * milliseconds into the chunk's recording, which is what the store's
 * `offsetMs` holds. A device voice has no milliseconds, only characters
 * spoken; the stored position becomes text-based before one is wired in, and
 * converts at this boundary.
 */
export type NarrationPosition = { chunkIndex: number; offset: number }

export type NarrationError =
  /** The chunk itself could not be narrated: its file failed to load. */
  | { kind: 'chunk'; mediaErrorCode: number | null }
  /** The medium refused to start, e.g. the browser's autoplay policy. */
  | { kind: 'start'; cause: unknown }

export type NarrationEvents = {
  /** Where narration has got to while it plays. Not a seek: nobody asked to go there. */
  onProgress: (at: NarrationPosition) => void
  /**
   * A chunk finished. The engine has already moved itself on to `next`, the
   * next chunk it can narrate, ready to play from its start; null means
   * there is nothing after it and the engine stays where it was.
   */
  onEnded: (e: { chunkIndex: number; next: number | null }) => void
  /**
   * Something went wrong. A `chunk` error has been stepped over exactly as
   * `onEnded` steps (one bad chunk must not cost the session); after a
   * `start` error `next` is always null and the engine has not moved.
   */
  onError: (e: { chunkIndex: number; next: number | null; error: NarrationError }) => void
  /** A `play` has begun. Fires on every successful start, muted or not. */
  onStarted?: () => void
  /**
   * Narration was meant to be playing and the medium has not moved; the
   * engine is retrying. `attempt` counts from 1 for this chunk.
   */
  onStall?: (e: { chunkIndex: number; attempt: number; readyState: number; networkState: number }) => void
}

/** What `play` did. The player logs a press, not every re-run of its effect. */
export type PlayOutcome =
  /** Narration started where it had been stopped. */
  | 'started'
  /** It was already narrating; nothing was restarted. */
  | 'continuing'
  /** Nothing to narrate this chunk from yet. Asked again once there is. */
  | 'waiting'

export interface NarrationEngine<Source> {
  /** Take hold of the medium. Browser-only, so called from an effect, never during render. */
  open(): void
  /** Stop narrating and let go of the medium. */
  close(): void
  /** What can be narrated, and how to reach it. Called again whenever either changes. */
  load(source: Source): void
  /** Who hears the engine's events. Returns the way to stop listening. */
  listen(events: NarrationEvents): () => void
  /**
   * Be at `at`. The player calls this whenever its position may have
   * changed, so a position the engine is already at, or one it reported
   * itself through `onProgress`, must change nothing. `exact` is a
   * deliberate move within the chunk being narrated, which goes there even
   * when it is close.
   */
  seek(at: NarrationPosition, opts?: { exact?: boolean }): void
  /** The chunk likely to be narrated next, to get ready ahead of time. A hint; ignoring it is allowed. */
  prepare(chunkIndex: number | null): void
  /** Narrate from where the last `seek` put the engine. */
  play(): PlayOutcome
  /** Stop narrating. True when it had been narrating. */
  pause(): boolean
  /** Speed, 1 being normal. Pitch is the engine's to keep. */
  setRate(rate: number): void
  /** Silence the narration without stopping it: the clock `now` reads keeps running. */
  setMuted(muted: boolean): void
  /**
   * The offset into the chunk being narrated, read live from the medium;
   * null when there is none. The word underline reads this sixty times a
   * second, far more often than `onProgress` fires.
   */
  now(): number | null
}
