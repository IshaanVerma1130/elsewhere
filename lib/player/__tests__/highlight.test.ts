import { describe, it, expect } from 'vitest'
import { activeSentenceIndex, elapsedMsForChar, SEEK_LEAD_MS } from '../highlight'
import type { WordTiming } from '@/lib/read-along/word-timing'

// Three sentences of 10, 20 and 30 characters across a 60-character chunk.
const offsets = [
  { start: 0, end: 10 },
  { start: 10, end: 30 },
  { start: 30, end: 60 },
]

describe('activeSentenceIndex', () => {
  it('highlights the first sentence at the very start', () => {
    expect(activeSentenceIndex(offsets, 0, 6000)).toBe(0)
  })

  it('apportions by character count, not by sentence count', () => {
    // Half the elapsed time is character 30, which begins sentence 2.
    // Apportioning by sentence count would wrongly give sentence 1.
    expect(activeSentenceIndex(offsets, 3000, 6000)).toBe(2)
  })

  it('highlights a middle sentence', () => {
    // 25% of 60 chars = char 15, inside sentence 1 (10..30).
    expect(activeSentenceIndex(offsets, 1500, 6000)).toBe(1)
  })

  it('stays on the last sentence at the end rather than running past it', () => {
    expect(activeSentenceIndex(offsets, 6000, 6000)).toBe(2)
    expect(activeSentenceIndex(offsets, 9999, 6000)).toBe(2)
  })

  it('clamps negative elapsed time to the first sentence', () => {
    expect(activeSentenceIndex(offsets, -100, 6000)).toBe(0)
  })

  it('returns -1 when there are no sentences to highlight', () => {
    expect(activeSentenceIndex([], 1000, 6000)).toBe(-1)
  })

  it('returns the first sentence rather than dividing by zero', () => {
    // A chunk can legitimately report 0ms before its audio is measured.
    expect(activeSentenceIndex(offsets, 500, 0)).toBe(0)
  })

  it('handles offsets that do not start at zero', () => {
    const shifted = [{ start: 100, end: 110 }, { start: 110, end: 120 }]
    expect(activeSentenceIndex(shifted, 0, 1000)).toBe(0)
    expect(activeSentenceIndex(shifted, 750, 1000)).toBe(1)
  })
})

describe('seeking to a passage', () => {
  // A chunk covers ~900 characters and regularly spans three paragraphs.
  // Clicking the third used to start the first, because a chunk's audio
  // only starts at its top.
  const offsets = [
    { start: 0, end: 120 },
    { start: 121, end: 505 },
    { start: 506, end: 708 },
    { start: 709, end: 900 },
  ]

  it('lands the highlight on the sentence that was clicked', () => {
    // The property that matters, and the reason this is the inverse of
    // activeSentenceIndex rather than a second estimate: seek to where a
    // sentence begins and the highlight agrees that sentence is the one
    // being spoken.
    for (let i = 0; i < offsets.length; i += 1) {
      const at = elapsedMsForChar(offsets, offsets[i].start, 60_000)
      expect(activeSentenceIndex(offsets, at, 60_000)).toBe(i)
    }
  })

  it('starts at the top for a chunk whose audio has no duration yet', () => {
    expect(elapsedMsForChar(offsets, 708, 0)).toBe(0)
  })
})

describe('with stored word timings', () => {
  it('follows the stored word timings, not the estimate, when a rendition has them', () => {
    // Sentence 0 is short in characters but slow in time (0-6000 ms);
    // sentence 1 is long in characters but quick (6000-8000 ms).
    const offsets = [
      { start: 0, end: 10 },
      { start: 11, end: 100 },
    ]
    const timings: WordTiming[] = [
      [0, 4, 0],
      [5, 10, 3000],
      [11, 40, 6000],
      [41, 60, 6800],
      [61, 100, 7400],
    ]
    // The estimate puts 5000/8000 of the way through the text at char 62,
    // which is sentence 1. The voice is still on sentence 0.
    expect(activeSentenceIndex(offsets, 5000, 8000)).toBe(1)
    expect(activeSentenceIndex(offsets, 5000, 8000, timings)).toBe(0)
    // Char 50 sits in the word that starts at 6800 ms.
    expect(elapsedMsForChar(offsets, 50, 8000, timings)).toBe(6800 - SEEK_LEAD_MS)
    // A caret just past a word's last letter (10 = the end of [5, 10]) is
    // still on that word; it must not skip ahead to the next one.
    expect(elapsedMsForChar(offsets, 10, 8000, timings)).toBe(3000 - SEEK_LEAD_MS)
    // A seek to a sentence's first word must highlight that sentence, not
    // the previous one: the seek lands SEEK_LEAD_MS early, so the highlight
    // has to read the clock with the same lead.
    offsets.forEach((o, i) => {
      const at = elapsedMsForChar(offsets, o.start, 8000, timings)
      expect(activeSentenceIndex(offsets, at, 8000, timings)).toBe(i)
    })
  })

  it('the drift bug: the estimated highlight drifted from the voice in a long passage', () => {
    // The estimate spread the chunk's time across its characters, assuming a
    // constant speaking rate. Real speech has paragraph pauses and slow
    // stretches (numbers), so across a long chunk the highlight sat a
    // sentence or more from the voice. Here sentence 3 is 20 characters
    // spoken slowly over 7.4 s: 100 ms into it the estimate is at char
    // ~158, inside sentence 4, so it would highlight the wrong sentence.
    // The stored timings put it on sentence 3.
    const offsets = [
      { start: 0, end: 40 },
      { start: 41, end: 80 },
      { start: 81, end: 120 },
      { start: 121, end: 140 },
      { start: 141, end: 400 },
    ]
    const timings: WordTiming[] = [
      [0, 10, 0], [11, 25, 800], [26, 40, 1600],
      [41, 55, 3200], [56, 80, 4000],
      [81, 100, 6200], [101, 120, 7000], // a long gap after sentence 1
      [121, 130, 8600], [131, 140, 12500], // the slow, number-heavy sentence
      [141, 250, 16000], [251, 400, 19000],
    ]
    const durationMs = 22_000
    const firstWordStart = [0, 3200, 6200, 8600, 16000]

    const estimateWrong: number[] = []
    firstWordStart.forEach((start, i) => {
      expect(activeSentenceIndex(offsets, start + 100, durationMs, timings)).toBe(i)
      if (activeSentenceIndex(offsets, start + 100, durationMs) !== i) estimateWrong.push(i)
    })
    // Only sentence 3 drifted under the estimate: that is the drift it prevents.
    expect(estimateWrong).toEqual([3])
  })
})
