import { create } from 'zustand'
import type { ManifestEntry } from '@/lib/player/manifest'
import type { ChapterStart } from '@/lib/reader/chapter-position'

/** The presets the speed list offers. Any speed in [MIN, MAX] can be set as a custom one. */
export const PLAYBACK_SPEEDS = [0.75, 1, 1.25, 1.5, 1.75, 2] as const
export const MIN_SPEED = 0.5
export const MAX_SPEED = 3
/** A custom speed moves in steps of this size, as YouTube's custom slider does. */
export const SPEED_STEP = 0.05
export type PlaybackSpeed = number

/** Whether a value is a speed the player can be set to. */
export function isPlaybackSpeed(v: unknown): v is PlaybackSpeed {
  return typeof v === 'number' && Number.isFinite(v) && v >= MIN_SPEED && v <= MAX_SPEED
}

/** Clamps to the range and snaps to the step, dropping float noise such as 1.2500000002. */
export function normalizeSpeed(v: number): PlaybackSpeed {
  const clamped = Math.min(MAX_SPEED, Math.max(MIN_SPEED, v))
  return Math.round(Math.round(clamped / SPEED_STEP) * SPEED_STEP * 100) / 100
}

/**
 * Which book the transport is carrying, and what the bar needs to name it
 * and to resume it. The transport outlives the page that started it: it is
 * mounted in the root layout and keeps this book through navigation, so the
 * descriptor has to travel with it rather than being read off the page.
 */
export type LoadedBook = {
  bookId: string
  providerId: string
  title: string
  author: string | null
  /** An image id, for the cover beside the title. */
  coverId: string | null
  chapterStarts: ChapterStart[]
  initialVoiceId: string
  /** Where this load starts; the bar seeds the store from it on mount. */
  initialPosition: { chunkIndex: number; offsetMs: number }
  /** True when the load was a click on the text: it plays at once. */
  autoplay: boolean
}

export type PlayerState = {
  /** Null until a book is loaded, and again after the loaded one is deleted. */
  book: LoadedBook | null
  /**
   * What audio exists for the loaded book, as the transport last learned it.
   * Owned here, not by the page, because the page is no longer the only
   * thing that can see this book.
   */
  entries: ManifestEntry[]
  setEntries: (entries: ManifestEntry[]) => void
  /**
   * Make this the book the transport carries. A different book replaces the
   * old one outright (the bar is keyed on it, so nothing of the old book's
   * audio, sleep timer or buffers survives); the same book is left alone,
   * because its live position is newer than anything a page can offer.
   */
  loadBook: (book: Omit<LoadedBook, 'autoplay'>, entries: ManifestEntry[], autoplay?: boolean) => void
  unloadBook: () => void
  chunkIndex: number
  offsetMs: number
  /**
   * Bumped by every setPosition, never by setOffset. A seek inside the
   * chunk already playing changes neither the chunk nor anything the
   * element effect keys on, so without this it could not tell "the
   * listener asked to go here" from "the element reported it was here".
   */
  seekId: number
  isPlaying: boolean
  speed: PlaybackSpeed
  voiceId: string
  setPosition: (chunkIndex: number, offsetMs: number) => void
  setOffset: (offsetMs: number) => void
  play: () => void
  pause: () => void
  toggle: () => void
  setSpeed: (speed: PlaybackSpeed) => void
  setVoice: (voiceId: string) => void
  /**
   * Whether the narration is silenced. The word underline follows the audio
   * element's clock, which keeps running muted, so the landing page can
   * show the reader at work before the visitor has asked for sound.
   */
  muted: boolean
  setMuted: (muted: boolean) => void
  /**
   * Start playing with the sound off. Resolves true once the engine reports
   * the element playing, false if the start is refused (autoplay policy)
   * or playback is paused before it lands. Never throws.
   */
  playMuted: () => Promise<boolean>
  /** The engine's word that a start requested by playMuted has landed. */
  reportStarted: () => void
  /** The last passage of the book just ended, in this session. */
  justFinished: boolean
  markFinished: () => void
  clearFinished: () => void
}

/** Settles the playMuted in flight, if any. One at a time: a newer call settles the older as false. */
/**
 * How long a muted start may take to report before it is given up. Long
 * enough for the first chunk to load on a slow connection: 4 s could give
 * up on a start that was only slow, not refused.
 */
const MUTED_START_TIMEOUT_MS = 10_000
let settleStart: ((ok: boolean) => void) | null = null

export const usePlayerStore = create<PlayerState>((set, get) => ({
  book: null,
  entries: [],
  setEntries: (entries) => set({ entries }),
  loadBook: (book, entries, autoplay = false) => {
    const current = get().book
    if (current?.bookId === book.bookId) {
      // Already this book. A click on its text is still a request to play
      // from there, which is the caller's to make with setPosition.
      return
    }
    set((s) => ({
      book: { ...book, autoplay },
      entries,
      chunkIndex: book.initialPosition.chunkIndex,
      offsetMs: book.initialPosition.offsetMs,
      seekId: s.seekId + 1,
      // Playing starts in the bar, once it knows what this browser holds:
      // see PlayerBar's autoplay effect.
      isPlaying: false,
      // The landing page narrates muted; a real book must not inherit that.
      muted: false,
      voiceId: book.initialVoiceId,
      justFinished: false,
    }))
  },
  unloadBook: () =>
    set({ book: null, entries: [], isPlaying: false, muted: false, chunkIndex: 0, offsetMs: 0, justFinished: false }),
  chunkIndex: 0,
  offsetMs: 0,
  seekId: 0,
  isPlaying: false,
  speed: 1,
  voiceId: '',

  // One setter rather than two, because a seek changes both and two separate
  // updates would render an instant where the new chunk is paired with the
  // old chunk's offset.
  setPosition: (chunkIndex, offsetMs) => set((s) => ({ chunkIndex, offsetMs, seekId: s.seekId + 1 })),
  setOffset: (offsetMs) => set({ offsetMs }),
  play: () => set({ isPlaying: true }),
  pause: () => set({ isPlaying: false }),
  toggle: () => set((s) => ({ isPlaying: !s.isPlaying })),
  setSpeed: (speed) => set({ speed: normalizeSpeed(speed) }),
  // Rewinds to the start of the current chunk: a different voice is a
  // different recording of different length, so the old offset would point
  // somewhere meaningless inside it.
  setVoice: (voiceId) => set({ voiceId, offsetMs: 0 }),

  muted: false,
  setMuted: (muted) => set({ muted }),
  playMuted: () => {
    settleStart?.(false)
    // Already playing: nothing will start again, so nothing would ever
    // report. Silencing it is the whole request.
    if (get().isPlaying) {
      set({ muted: true })
      return Promise.resolve(true)
    }
    return new Promise<boolean>((resolve) => {
      // A refused start reaches the store as the player's pause(), the same
      // path every other start failure takes, so isPlaying falling is the
      // refusal.
      const unsubscribe = usePlayerStore.subscribe((s) => {
        if (!s.isPlaying) settle(false)
      })
      // Some starts never report at all: an aborted play() is swallowed by
      // the engine, an engine with no source yet is waiting, and with no
      // player mounted nobody is listening. Give up rather than hang.
      const timer = setTimeout(() => {
        set({ isPlaying: false })
        settle(false)
      }, MUTED_START_TIMEOUT_MS)
      const settle = (ok: boolean) => {
        clearTimeout(timer)
        unsubscribe()
        if (settleStart === settle) settleStart = null
        resolve(ok)
      }
      settleStart = settle
      set({ muted: true, isPlaying: true })
    })
  },
  reportStarted: () => settleStart?.(true),

  justFinished: false,
  markFinished: () => set({ justFinished: true }),
  clearFinished: () => set({ justFinished: false }),
}))
