import type { ManifestEntry } from './manifest'
import type { SentenceOffset } from '@/lib/db/schema'

/**
 * Fallback milliseconds of speech per character, used to size an
 * ungenerated chunk only until THIS BOOK has produced any measured audio of
 * its own (see `buildTimeline` below, which prefers a rate learned from the
 * book over this constant the moment one exists).
 *
 * The original figure here was 18.03 ms/char, from a 1452-character chunk
 * that measured 26.184s of Kokoro audio. That measurement predates Kokoro's
 * undocumented ~28.6s output cap being accounted for (see KOKORO_CAP_MS in
 * lib/adapters/tts/kokoro.ts, and the "stop losing a third of the book to
 * Kokoro's output cap" fix) - the chunk was longer than 26.184s of speech,
 * Kokoro just stopped generating and handed back a truncated clip, so
 * dividing the FULL character count by the SHORTENED audio understated the
 * rate by roughly 3.4x. Every book estimated with it showed as a third of
 * its real length, and the unplayed part of the scrubber undersized to
 * match.
 *
 * The corrected seed is 58.9 ms/char - kokoro.ts's own SEED_MS_PER_CHAR,
 * re-measured after the cap was handled (463 characters spoken in 27.28s).
 * It is duplicated here rather than imported: the timeline has to estimate
 * Gemini chunks as well as Kokoro ones, kokoro.ts pulls in browser-only
 * worker-loading code that has no business in a module used for server-side
 * math, and this value is only ever a seed - real books settle on their own
 * measured rate within the first few generated chunks.
 */
export const MS_PER_CHAR = 58.9

/** A slot is never narrower than this, so every chunk stays scrubbable. */
const MIN_SLOT_MS = 500

export type TimelineSlot = {
  chunkIndex: number
  chunkId: string
  chapterId: string
  startMs: number
  durationMs: number
  /** False when this chunk has no audio yet; the scrubber shades these. */
  generated: boolean
  /**
   * The chunk was attempted and did not produce audio. Distinct from
   * `!generated`, which also covers "not tried yet" - a failure the reader
   * cannot tell from a gap is a failure they will never go back and fix.
   */
  failed: boolean
  storageKey: string | null
  /** Versions the audio URL; see ManifestEntry.renditionId. */
  renditionId: string | null
  textLength: number
  sentenceOffsets: SentenceOffset[]
  /** This chunk's audio has stored word timings to fetch (see useChunkTimings). */
  hasTimings: boolean
}

export type Timeline = { slots: TimelineSlot[]; totalMs: number }

/**
 * Lays every chunk end to end on one global timeline.
 *
 * Ungenerated chunks get an estimated width rather than zero. If they were
 * zero-width the scrubber would grow each time a chunk finished and every
 * saved position past the first gap would silently point somewhere else.
 */
export function buildTimeline(entries: ManifestEntry[]): Timeline {
  // A rate learned from THIS book beats any constant: it's the same
  // provider, the same voice, and the same author's sentence lengths as the
  // chunks still waiting. Sum measured ms and characters across every entry
  // that carries a durationMs - including one whose storageKey is null,
  // which happens on a browser-storage deployment where the bytes live only
  // in the browser that generated them (see overlayLocal below). The
  // duration itself was still measured from real encoded audio; it doesn't
  // stop being a measurement because this device doesn't hold the file.
  let measuredMs = 0
  let measuredChars = 0
  for (const e of entries) {
    if (e.durationMs !== null) {
      measuredMs += e.durationMs
      measuredChars += e.textLength
    }
  }
  const msPerChar = measuredChars > 0 ? measuredMs / measuredChars : MS_PER_CHAR

  let cursor = 0
  const slots = entries.map((e) => {
    const durationMs =
      e.durationMs ?? Math.max(MIN_SLOT_MS, Math.round(e.textLength * msPerChar))
    const slot: TimelineSlot = {
      chunkIndex: e.chunkIndex,
      chunkId: e.chunkId,
      chapterId: e.chapterId,
      startMs: cursor,
      durationMs,
      generated: e.storageKey !== null && e.durationMs !== null,
      failed: e.status === 'failed' && e.storageKey === null,
      storageKey: e.storageKey,
      renditionId: e.renditionId ?? null,
      textLength: e.textLength,
      sentenceOffsets: e.sentenceOffsets,
      hasTimings: e.hasTimings ?? false,
    }
    cursor += durationMs
    return slot
  })
  return { slots, totalMs: cursor }
}

/**
 * Marks slots whose audio THIS device holds locally as generated.
 *
 * On a browser-storage deployment the manifest reports every rendition with a
 * null storageKey, so buildTimeline calls them all ungenerated - which is
 * exactly right for a device that does not hold them, and is why a second
 * device sees the book as a row of gaps. This adds back what this one has.
 *
 * Note what does NOT change: startMs and durationMs. The rendition rows still
 * carry real durations, so the scrubber was already correctly proportioned
 * before the overlay rather than falling back to the MS_PER_CHAR estimate.
 *
 * `generated` is the single boolean that nextGeneratedIndex, seekTo's
 * skip-over-gaps branch, the ended handler and the Scrubber all read, so
 * flipping it here corrects every one of them at once - and no component
 * below the book page needs to know browser storage exists.
 *
 * Returns the SAME timeline object when nothing is held. The book page
 * memoizes on it, and handing back a fresh object every render would re-run
 * the player's element effect, which is the repeated-seek storm that once
 * held playback at 0.00s across 25 chunks.
 */
export function overlayLocal(timeline: Timeline, heldChunkIds: Set<string>): Timeline {
  if (heldChunkIds.size === 0) return timeline
  return {
    totalMs: timeline.totalMs,
    slots: timeline.slots.map((s) =>
      s.generated || !heldChunkIds.has(s.chunkId)
        ? s
        : // Not failed either: a chunk this device can play is not a failure
          // the listener can act on, whatever an earlier attempt recorded.
          { ...s, generated: true, failed: false },
    ),
  }
}

/**
 * Maps a global time to the chunk playing at that moment.
 *
 * A time exactly on a boundary belongs to the FOLLOWING chunk, so that
 * scrubbing to the end of chunk N starts chunk N+1 instead of replaying the
 * last millisecond of N.
 */
export function timeToPosition(
  timeline: Timeline,
  ms: number,
): { chunkIndex: number; offsetMs: number } {
  const { slots } = timeline
  if (slots.length === 0) return { chunkIndex: 0, offsetMs: 0 }
  if (ms <= 0) return { chunkIndex: slots[0].chunkIndex, offsetMs: 0 }

  const last = slots[slots.length - 1]
  if (ms >= timeline.totalMs) {
    return { chunkIndex: last.chunkIndex, offsetMs: last.durationMs }
  }

  for (const slot of slots) {
    if (ms < slot.startMs + slot.durationMs) {
      return { chunkIndex: slot.chunkIndex, offsetMs: ms - slot.startMs }
    }
  }
  return { chunkIndex: last.chunkIndex, offsetMs: last.durationMs }
}

/** The inverse of timeToPosition, clamped to the timeline. */
export function positionToTime(
  timeline: Timeline,
  chunkIndex: number,
  offsetMs: number,
): number {
  const { slots } = timeline
  if (slots.length === 0) return 0
  const slot = slots.find((s) => s.chunkIndex === chunkIndex)
  if (!slot) return chunkIndex < slots[0].chunkIndex ? 0 : timeline.totalMs
  const clamped = Math.max(0, Math.min(offsetMs, slot.durationMs))
  return slot.startMs + clamped
}

/**
 * The first chunk at or after `from` that has audio, or null if none does.
 * Playback uses this to step over chunks that failed or are not generated
 * yet rather than stalling on them (spec section 10).
 */
export function nextGeneratedIndex(timeline: Timeline, from: number): number | null {
  for (const slot of timeline.slots) {
    if (slot.chunkIndex >= from && slot.generated) return slot.chunkIndex
  }
  return null
}

/** What one mark in the chunk row is saying. */
export type BarState = 'generated' | 'failed' | 'pending'

/** One mark in the chunk row: its state and how much of the timeline it spans. */
export type TimeMark = { state: BarState; ms: number }

/**
 * Past how many chunks the chunk row stops drawing one mark per chunk.
 *
 * One mark per chunk is the right picture for a 448-chunk book and an
 * impossible one for an 1105-chunk book: with a 1px floor per mark alone,
 * that row demands 1,105px and simply runs off the end of the page. Past
 * this many, marks stand for runs of chunks instead of single ones.
 */
export const MAX_BARS = 240

/**
 * The chunk row's marks, weighted by the real timeline time they span
 * rather than by how many chunks they are - so a row of marks always
 * registers exactly against a thumb whose position is `globalMs /
 * timeline.totalMs`. Count-based marks (equal `flex-1` spans, or the old
 * chunkBars' equal-COUNT buckets) agree with a time-based thumb only when
 * every chunk takes the same time to speak, which a book that mixes a
 * one-second heading with a sixty-second body passage never does - the
 * generated marks would end nowhere near where the generated audio does.
 *
 * At or below `max`, this is one mark per chunk - still weighted by its own
 * `durationMs`, so even at full resolution a short chunk reads as short
 * rather than getting the same width as its neighbors.
 *
 * Above `max`, CONSECUTIVE slots of the same state are merged into a single
 * mark weighted by their SUMMED duration. This is exact - a run's boundary
 * falls exactly where its total audio does, with no flooring and no count
 * threshold to tune - unlike the old equal-count bucketing, which rounded a
 * bucket down to `pending` unless every slot inside it was `generated`.
 */
export function timeMarks(
  slots: { durationMs: number; generated: boolean; failed?: boolean }[],
  max: number = MAX_BARS,
): TimeMark[] {
  const state = (s: { generated: boolean; failed?: boolean }): BarState =>
    s.failed ? 'failed' : s.generated ? 'generated' : 'pending'

  if (slots.length <= max) {
    return slots.map((s) => ({ state: state(s), ms: s.durationMs }))
  }

  const marks: TimeMark[] = []
  for (const s of slots) {
    const st = state(s)
    const run = marks[marks.length - 1]
    if (run && run.state === st) run.ms += s.durationMs
    else marks.push({ state: st, ms: s.durationMs })
  }
  return marks
}

/**
 * Where the listener is in the whole book, 0..1, or null when nothing in it
 * has audio.
 *
 * Measured against the whole timeline, ungenerated slots included, so the
 * same place reads the same whether or not the rest of the book has been
 * voiced yet. Null rather than 0 for a book with no audio: "nowhere" and
 * "at the start" are different answers, and the running head draws nothing
 * for the first.
 */
export function bookPosition(
  timeline: Timeline,
  chunkIndex: number,
  offsetMs: number,
): number | null {
  if (timeline.totalMs <= 0 || !timeline.slots.some((s) => s.generated)) return null
  const slot = timeline.slots.find((s) => s.chunkIndex === chunkIndex)
  if (!slot) return 0
  const at = slot.startMs + Math.max(0, Math.min(offsetMs, slot.durationMs))
  return Math.max(0, Math.min(1, at / timeline.totalMs))
}

/**
 * How much of the current chapter is left to hear.
 *
 * Exact, because every generated slot carries a duration measured from
 * its own encoded frames rather than estimated from its text. Ungenerated
 * slots carry an estimate, which is the honest best available and is why
 * this can still answer for a book only part-way through generating.
 *
 * `starts` is the chapter boundary list the running head already uses.
 * Returns null when the position is outside the timeline, rather than
 * zero - "no answer" and "none left" are different, and a reader seeing
 * "0 min left" for a chapter they have not started would rightly distrust
 * every other number on the page.
 */
export function chapterRemainingMs(
  timeline: Timeline,
  starts: { startIndex: number }[],
  chunkIndex: number,
  offsetMs: number,
): number | null {
  if (timeline.slots.length === 0) return null
  if (!timeline.slots.some((s) => s.chunkIndex === chunkIndex)) return null

  // The last boundary at or below the position, and the next one after it.
  let from = timeline.slots[0].chunkIndex
  let to = Infinity
  for (const s of starts) {
    if (s.startIndex <= chunkIndex) from = s.startIndex
    else {
      to = s.startIndex
      break
    }
  }

  let left = 0
  for (const slot of timeline.slots) {
    if (slot.chunkIndex < from || slot.chunkIndex >= to) continue
    if (slot.chunkIndex < chunkIndex) continue
    left += slot.chunkIndex === chunkIndex ? Math.max(0, slot.durationMs - offsetMs) : slot.durationMs
  }
  return left
}

/**
 * The nearest passage, from the one playing to the one after it, whose audio
 * this device holds but whose word timings the manifest does not yet know
 * about, skipping any already chased once.
 *
 * Audio becomes playable from the browser's own storage the moment it is
 * written, but `hasTimings` only arrives with the next manifest refresh, which
 * is throttled. Reaching such a passage meant no underline until that refresh,
 * up to ten seconds in. Chasing each passage once keeps a book whose voice
 * never produces timings from refetching the manifest on every passage.
 */
export function slotAwaitingTimings(
  timeline: Timeline,
  chunkIndex: number,
  chased: ReadonlySet<string>,
): TimelineSlot | null {
  return (
    timeline.slots.find(
      (s) =>
        s.chunkIndex >= chunkIndex &&
        s.chunkIndex <= chunkIndex + 1 &&
        s.generated &&
        !s.hasTimings &&
        !chased.has(s.chunkId),
    ) ?? null
  )
}
