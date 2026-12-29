import { describe, it, expect } from 'vitest'
import {
  buildTimeline, timeToPosition, positionToTime, nextGeneratedIndex, overlayLocal, timeMarks, bookPosition,
  MS_PER_CHAR, MAX_BARS, slotAwaitingTimings,
  type TimelineSlot,
} from '../timeline'
import type { ManifestEntry } from '../manifest'

const entry = (over: Partial<ManifestEntry> & { chunkIndex: number }): ManifestEntry => ({
  chunkId: `c${over.chunkIndex}`,
  chapterId: 'ch0',
  storageKey: null,
  durationMs: null,
  textLength: 100,
  status: 'pending',
  renditionId: null,
  sentenceOffsets: [],
  ...over,
})

const generated = (i: number, ms: number) =>
  entry({ chunkIndex: i, durationMs: ms, storageKey: `k${i}` })

describe('buildTimeline', () => {
  it('lays chunks end to end with cumulative start times', () => {
    const t = buildTimeline([generated(0, 1000), generated(1, 2000), generated(2, 500)])
    expect(t.slots.map((s) => s.startMs)).toEqual([0, 1000, 3000])
    expect(t.totalMs).toBe(3500)
  })

  it('estimates a duration for an ungenerated chunk from its character count', () => {
    // Without an estimate the scrubber would resize every time a chunk
    // finished, and every position after the first gap would shift. No
    // chunk in this book has a measured duration yet, so this falls back to
    // the seed rate rather than a rate learned from the book.
    const t = buildTimeline([entry({ chunkIndex: 0, textLength: 1452 })])
    expect(t.slots[0].durationMs).toBe(Math.round(1452 * MS_PER_CHAR))
    expect(t.slots[0].generated).toBe(false)
  })

  it('estimates an ungenerated chunk from the rate THIS BOOK has actually produced, not the fixed seed', () => {
    // Regression: the seed rate used to be applied to every ungenerated
    // chunk even once real chunks on this book had proven a completely
    // different one. The original 18ms/char seed was measured from a
    // Kokoro chunk silently truncated by its ~28.6s output cap (see
    // KOKORO_CAP_MS in lib/adapters/tts/kokoro.ts) - a full-length chunk's
    // characters divided by its shortened audio understated the true rate
    // by roughly 3.4x, so every book's estimated length - and the
    // scrubber's unplayed portion - came out about a third of the truth.
    const t = buildTimeline([
      generated(0, 6_200), // 100 chars @ 62ms/char - this book's own rate
      generated(1, 6_200),
      entry({ chunkIndex: 2, textLength: 100 }),
    ])
    // Measured rate: (6200 + 6200) / (100 + 100) = 62ms/char, not the
    // 18ms/char fixed rate and not the 58.9ms/char fallback seed either.
    expect(t.slots[2].durationMs).toBe(6_200)
  })

  it('marks generated chunks and carries their storage key', () => {
    const t = buildTimeline([generated(0, 1000), entry({ chunkIndex: 1 })])
    expect(t.slots[0].generated).toBe(true)
    expect(t.slots[0].storageKey).toBe('k0')
    expect(t.slots[1].generated).toBe(false)
    expect(t.slots[1].storageKey).toBeNull()
  })

  it('never gives a chunk zero width, even with empty text', () => {
    // A zero-width slot is unreachable by scrubbing and makes
    // timeToPosition ambiguous at its boundary.
    const t = buildTimeline([entry({ chunkIndex: 0, textLength: 0 })])
    expect(t.slots[0].durationMs).toBeGreaterThan(0)
  })

  it('handles an empty book', () => {
    const t = buildTimeline([])
    expect(t.slots).toEqual([])
    expect(t.totalMs).toBe(0)
  })
})

describe('timeToPosition', () => {
  const t = buildTimeline([generated(0, 1000), generated(1, 2000), generated(2, 500)])

  it('maps a time inside the first chunk', () => {
    expect(timeToPosition(t, 400)).toEqual({ chunkIndex: 0, offsetMs: 400 })
  })

  it('maps a time inside a later chunk to an offset within that chunk', () => {
    expect(timeToPosition(t, 1500)).toEqual({ chunkIndex: 1, offsetMs: 500 })
  })

  it('puts a boundary time at the start of the following chunk', () => {
    expect(timeToPosition(t, 1000)).toEqual({ chunkIndex: 1, offsetMs: 0 })
  })

  it('clamps below zero to the very start', () => {
    expect(timeToPosition(t, -50)).toEqual({ chunkIndex: 0, offsetMs: 0 })
  })

  it('clamps past the end to the last chunk rather than running off', () => {
    expect(timeToPosition(t, 99_999)).toEqual({ chunkIndex: 2, offsetMs: 500 })
  })

  it('returns the start for an empty timeline', () => {
    expect(timeToPosition(buildTimeline([]), 100)).toEqual({ chunkIndex: 0, offsetMs: 0 })
  })
})

describe('positionToTime', () => {
  const t = buildTimeline([generated(0, 1000), generated(1, 2000)])

  it('round-trips with timeToPosition', () => {
    const p = timeToPosition(t, 2500)
    expect(positionToTime(t, p.chunkIndex, p.offsetMs)).toBe(2500)
  })

  it('clamps an unknown chunk index to the timeline', () => {
    expect(positionToTime(t, 99, 0)).toBe(3000)
    expect(positionToTime(t, -1, 0)).toBe(0)
  })
})

describe('nextGeneratedIndex', () => {
  it('finds the next chunk that actually has audio', () => {
    const t = buildTimeline([generated(0, 100), entry({ chunkIndex: 1 }), generated(2, 100)])
    expect(nextGeneratedIndex(t, 1)).toBe(2)
  })

  it('returns the starting index when it is itself generated', () => {
    const t = buildTimeline([generated(0, 100), generated(1, 100)])
    expect(nextGeneratedIndex(t, 1)).toBe(1)
  })

  it('returns null when nothing ahead has audio', () => {
    const t = buildTimeline([generated(0, 100), entry({ chunkIndex: 1 })])
    expect(nextGeneratedIndex(t, 1)).toBeNull()
  })
})


describe('overlayLocal', () => {
  it('marks locally held chunks generated without moving anything', () => {
    const t = buildTimeline([
      entry({ chunkIndex: 0, durationMs: 1000 }),
      entry({ chunkIndex: 1, durationMs: 2000 }),
    ])
    const o = overlayLocal(t, new Set(['c0']))
    expect(o.slots.map((s) => s.generated)).toEqual([true, false])
    // Positions must not shift: the manifest already carried real durations
    // for these chunks, so the scrubber was correctly proportioned before the
    // overlay and must stay that way after it.
    expect(o.slots.map((s) => s.startMs)).toEqual(t.slots.map((s) => s.startMs))
    expect(o.slots.map((s) => s.durationMs)).toEqual(t.slots.map((s) => s.durationMs))
    expect(o.totalMs).toBe(t.totalMs)
  })

  it('never un-marks a chunk the server already serves', () => {
    const t = buildTimeline([generated(0, 1000)])
    expect(overlayLocal(t, new Set()).slots[0].generated).toBe(true)
  })

  it('clears the failed flag for a chunk this device can actually play', () => {
    // A held chunk is playable here whatever the server recorded about an
    // earlier attempt, and leaving it marked failed would report a problem
    // the listener cannot act on and does not have.
    const t = buildTimeline([entry({ chunkIndex: 0, status: 'failed', durationMs: 1000 })])
    expect(t.slots[0].failed).toBe(true)
    expect(overlayLocal(t, new Set(['c0'])).slots[0].failed).toBe(false)
  })

  it('makes a held chunk reachable by nextGeneratedIndex', () => {
    // The single boolean that playback, seeking and the scrubber all read.
    const t = overlayLocal(
      buildTimeline([
        entry({ chunkIndex: 0, durationMs: 1000 }),
        entry({ chunkIndex: 1, durationMs: 1000 }),
      ]),
      new Set(['c1']),
    )
    expect(nextGeneratedIndex(t, 0)).toBe(1)
  })

  it('ignores held ids that are not in this timeline', () => {
    const t = buildTimeline([entry({ chunkIndex: 0, durationMs: 1000 })])
    expect(overlayLocal(t, new Set(['someone-elses-chunk'])).slots[0].generated).toBe(false)
  })

  it('returns the very same timeline when nothing is held', () => {
    // Identity, not just equality: the book page memoizes on this, and a new
    // object every render would re-run the player's element effect - which is
    // the seek-storm that held playback at 0.00s through 25 chunks.
    const t = buildTimeline([entry({ chunkIndex: 0 })])
    expect(overlayLocal(t, new Set())).toBe(t)
  })
})

describe('timeMarks', () => {
  it('is one mark per chunk while they fit, weighted by its own duration', () => {
    const marks = timeMarks([
      { generated: true, durationMs: 1000 },
      { generated: false, durationMs: 2000 },
      { generated: false, failed: true, durationMs: 500 },
    ])
    expect(marks).toEqual([
      { state: 'generated', ms: 1000 },
      { state: 'pending', ms: 2000 },
      { state: 'failed', ms: 500 },
    ])
  })

  it('weights a collapsed run by its summed duration, so the lit edge meets the thumb exactly at the end of the audio', () => {
    // Regression: chunkBars used to bucket slots into MAX_BARS equal-COUNT
    // groups and call a bucket generated only if every slot inside it was -
    // which rounds the lit edge down. Even with a correct duration estimate,
    // count-based buckets can never agree with the thumb (globalMs /
    // totalMs) once a book mixes short and long passages, which this one
    // does: 14 long generated body passages up front, matching the real
    // book from the bug report (1,105 passages, 14 generated).
    const bodyMs = 30_000
    const pendingMs = 500
    const slots = [
      ...Array.from({ length: 14 }, () => ({ generated: true, durationMs: bodyMs })),
      ...Array.from({ length: 1105 - 14 }, () => ({ generated: false, durationMs: pendingMs })),
    ]
    expect(slots.length).toBeGreaterThan(MAX_BARS)

    const marks = timeMarks(slots)

    // The generated run at the start weighs exactly what the generated
    // slots' audio actually sums to - not a fraction of it, not a whole
    // extra bucket's worth.
    expect(marks[0]).toEqual({ state: 'generated', ms: 14 * bodyMs })

    // Exact, with no flooring: every millisecond of every slot is still
    // accounted for somewhere in the marks.
    const totalSlotMs = slots.reduce((sum, s) => sum + s.durationMs, 0)
    const totalMarkMs = marks.reduce((sum, m) => sum + m.ms, 0)
    expect(totalMarkMs).toBe(totalSlotMs)
  })
})

describe('bookPosition', () => {
  it('is where the listener is in the whole book, and null while nothing has audio', () => {
    // The head line reports the reader's place, not what exists. It measures
    // against the whole timeline (ungenerated slots included), and stays
    // absent for a book with no audio at all rather than sitting at zero.
    const t = buildTimeline([generated(0, 1000), entry({ chunkIndex: 1, textLength: 200 }), generated(2, 500)])
    expect(bookPosition(t, 2, 250)).toBe((t.slots[2].startMs + 250) / t.totalMs)

    const none = buildTimeline([entry({ chunkIndex: 0 }), entry({ chunkIndex: 1 })])
    expect(bookPosition(none, 1, 500)).toBeNull()
  })
})

describe('slotAwaitingTimings', () => {
  // Regression: passage 2 finished generating while passage 1 played. Its audio
  // was held locally but the manifest, refreshed at most every ten seconds,
  // still said it had no timings, so the underline vanished at the boundary
  // and came back ten seconds later.
  it('finds the next passage whose audio is here but whose timings are not, once', () => {
    const slot = (chunkIndex: number, over: Partial<TimelineSlot>): TimelineSlot => ({
      chunkIndex,
      chunkId: `c${chunkIndex}`,
      chapterId: 'ch',
      startMs: 0,
      durationMs: 1000,
      generated: true,
      failed: false,
      storageKey: null,
      renditionId: null,
      textLength: 10,
      sentenceOffsets: [],
      hasTimings: true,
      ...over,
    })
    const timeline = { totalMs: 3000, slots: [slot(0, {}), slot(1, { hasTimings: false }), slot(2, { hasTimings: false })] }
    expect(slotAwaitingTimings(timeline, 0, new Set())?.chunkId).toBe('c1')
    expect(slotAwaitingTimings(timeline, 0, new Set(['c1']))).toBeNull()
  })
})
