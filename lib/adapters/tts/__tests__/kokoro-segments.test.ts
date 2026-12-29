import { describe, it, expect } from 'vitest'
import { planSegments, MAX_SEGMENT_CHARS, KOKORO_CAP_MS, PARAGRAPH_PAUSE_MS, trimSilence } from '../kokoro'

const sentence = (n: number) => `This is sentence number ${n} in a long passage of prose. `
const joined = (text: string, budget = 800) =>
  planSegments(text, budget)
    .map((s) => s.text)
    .join('')

describe('planSegments', () => {
  it('leaves a short single-paragraph text as one segment', () => {
    const text = 'One short sentence.'
    const segs = planSegments(text, 800)
    expect(segs).toHaveLength(1)
    expect(segs[0].text).toBe(text)
    expect(segs[0].endsParagraph).toBe(false)
  })

  it('splits a long text into multiple segments', () => {
    const text = Array.from({ length: 40 }, (_, i) => sentence(i)).join('')
    expect(planSegments(text, 800).length).toBeGreaterThan(1)
  })

  it('keeps every segment within the budget', () => {
    const text = Array.from({ length: 60 }, (_, i) => sentence(i)).join('')
    for (const seg of planSegments(text, 800)) {
      expect(seg.text.length).toBeLessThanOrEqual(800)
    }
  })

  it('LOSES NO TEXT — segments tile the original exactly', () => {
    // Kokoro silently truncated ~9,456 characters of the real book. A
    // splitter that drops a character while fixing that is the same bug
    // wearing a different hat.
    const text = Array.from({ length: 60 }, (_, i) => sentence(i)).join('')
    expect(joined(text)).toBe(text)
  })

  it('loses no text when paragraphs are present, separators included', () => {
    const text = [
      Array.from({ length: 12 }, (_, i) => sentence(i)).join(''),
      Array.from({ length: 12 }, (_, i) => sentence(i + 100)).join(''),
      Array.from({ length: 12 }, (_, i) => sentence(i + 200)).join(''),
    ].join('\n\n')
    expect(joined(text, 500)).toBe(text)
  })

  it('splits on sentence boundaries rather than mid-word', () => {
    const text = Array.from({ length: 40 }, (_, i) => sentence(i)).join('')
    for (const seg of planSegments(text, 800).slice(0, -1)) {
      expect(seg.text.trimEnd().endsWith('.')).toBe(true)
    }
  })

  it('hard-splits a single sentence longer than the budget', () => {
    const text = `${'word '.repeat(400)}.`
    const segs = planSegments(text, 800)
    expect(segs.length).toBeGreaterThan(1)
    for (const s of segs) expect(s.text.length).toBeLessThanOrEqual(800)
    expect(joined(text)).toBe(text)
  })

  it('terminates on pathological input instead of looping forever', () => {
    const text = 'x'.repeat(5000)
    const segs = planSegments(text, 100)
    expect(segs.length).toBe(50)
    expect(joined(text, 100)).toBe(text)
  })

  it('handles an empty string', () => {
    expect(planSegments('', 800)).toEqual([])
  })

  it('exposes a budget that leaves real headroom under the measured cap', () => {
    expect(MAX_SEGMENT_CHARS * 27.68).toBeLessThan(KOKORO_CAP_MS * 0.85)
  })
})

describe('planSegments — paragraph breaks', () => {
  it('ALWAYS breaks a segment at a paragraph, even when both fit the budget', () => {
    // The whole point of the feature: a deliberate blank line in the book
    // must become an audible pause. If two short paragraphs share one
    // segment, Kokoro sees the newline as ordinary whitespace and runs them
    // together, which is what the reader complained about.
    const text = 'First paragraph here.\n\nSecond paragraph here.'
    const segs = planSegments(text, 800)
    expect(segs).toHaveLength(2)
    expect(segs[0].endsParagraph).toBe(true)
    expect(segs[1].endsParagraph).toBe(false)
  })

  it('marks one paragraph break per separator, not per segment', () => {
    // A long paragraph subdivides for the cap, but only its LAST piece ends
    // a paragraph — otherwise a pause would appear mid-sentence.
    const long = Array.from({ length: 30 }, (_, i) => sentence(i)).join('')
    const text = `${long}\n\nShort tail.`
    const segs = planSegments(text, 400)
    const breaks = segs.filter((s) => s.endsParagraph)
    expect(breaks).toHaveLength(1)
    expect(segs[segs.length - 1].endsParagraph).toBe(false)
  })

  it('finds every break in text shaped like the real book', () => {
    // The real book has 1,164 separators across 448 chunks, every one
    // exactly "\n\n" — no single newlines and no runs of three.
    const text = ['Heading', 'Body one.', 'Body two.', 'Body three.'].join('\n\n')
    expect(planSegments(text, 800).filter((s) => s.endsParagraph)).toHaveLength(3)
    expect(joined(text)).toBe(text)
  })

  it('keeps the separator in the text so tiling still holds', () => {
    const text = 'Alpha.\n\nBeta.'
    const segs = planSegments(text, 800)
    expect(segs[0].text).toBe('Alpha.\n\n')
    expect(segs.map((s) => s.text).join('')).toBe(text)
  })

  it('does not mark the final segment as ending a paragraph', () => {
    // Nothing follows it, so a trailing pause would just pad the chunk.
    const text = 'One.\n\nTwo.\n\nThree.'
    const segs = planSegments(text, 800)
    expect(segs[segs.length - 1].endsParagraph).toBe(false)
  })

  it('survives a trailing separator without emitting an empty spoken segment', () => {
    const text = 'Only paragraph.\n\n'
    const segs = planSegments(text, 800)
    expect(segs.map((s) => s.text).join('')).toBe(text)
    for (const s of segs) expect(s.text.trim().length).toBeGreaterThan(0)
  })

  it('uses a pause long enough to hear but short enough not to drag', () => {
    expect(PARAGRAPH_PAUSE_MS).toBeGreaterThanOrEqual(300)
    expect(PARAGRAPH_PAUSE_MS).toBeLessThanOrEqual(1200)
  })
})

describe('splitting a run with no sentence boundary', () => {
  // Borrowed from ebook2audiobook: regress to whitespace before cutting
  // blind. A hard cut lands inside a word, and the phonemizer then reads
  // both halves as fragments, so the seam is mispronounced on both sides.
  it('cuts at a word boundary rather than mid-word', () => {
    const run = 'alpha bravo charlie delta echo foxtrot golf hotel india juliet '.repeat(4)
    const segs = planSegments(run, 100)

    expect(segs.length).toBeGreaterThan(1)
    for (const seg of segs.slice(0, -1)) {
      // Each piece ends on a completed word, not a sliced one.
      expect(seg.text).toMatch(/[\s]$|[a-z]\s$/)
    }
    expect(segs.map((s) => s.text).join('')).toBe(run)
  })

  it('still terminates on a single unbroken run with no spaces at all', () => {
    const wall = 'x'.repeat(500)
    const segs = planSegments(wall, 100)
    expect(segs.length).toBe(5)
    expect(segs.map((s) => s.text).join('')).toBe(wall)
  })

  it('keeps tiling exactly when it falls back to a space', () => {
    const run = 'onelongword anotherlongword thirdlongword fourthlongword fifth'
    expect(planSegments(run, 20).map((s) => s.text).join('')).toBe(run)
  })
})

describe('trimming the silence Kokoro leaves on every segment', () => {
  const SR = 24000
  const tone = (n: number, amp = 0.5) =>
    Float32Array.from({ length: n }, (_, i) => Math.sin(i / 4) * amp)

  function padded(leadMs: number, speechMs: number, tailMs: number) {
    const out = new Float32Array(Math.round((SR * (leadMs + speechMs + tailMs)) / 1000))
    out.set(tone(Math.round((SR * speechMs) / 1000)), Math.round((SR * leadMs) / 1000))
    return out
  }

  it('removes leading and trailing silence', () => {
    const before = padded(400, 1000, 400)
    const after = trimSilence(before, SR)
    const ms = (after.length / SR) * 1000
    // ~1000ms of speech plus the 5ms buffer either side.
    expect(ms).toBeGreaterThan(1000)
    expect(ms).toBeLessThan(1040)
  })

  it('keeps a buffer so a soft onset is not clipped', () => {
    const after = trimSilence(padded(300, 500, 300), SR)
    expect(after.length).toBeGreaterThan(Math.round((SR * 500) / 1000))
  })

  it('leaves audio that is speech all the way through alone', () => {
    const solid = tone(SR)
    expect(trimSilence(solid, SR).length).toBe(solid.length)
  })

  it('releases the untrimmed audio instead of holding a view onto it', () => {
    // subarray() returns a VIEW, and holding one keeps the ENTIRE original
    // buffer alive. Trimming 700ms off a 28s segment would still retain
    // every byte of it, for every segment of a chunk, until the join
    // released them. Not observable in the samples - only in what the result
    // is backed by.
    const before = padded(400, 1000, 400)
    const after = trimSilence(before, SR)
    expect(after.length).toBeLessThan(before.length)
    expect(after.buffer.byteLength).toBe(after.length * 4)
    expect(after.buffer).not.toBe(before.buffer)
  })

  it('returns a silent segment untouched rather than returning nothing', () => {
    // A defensive case: dropping it to zero length would silently delete
    // whatever the model thought it was saying.
    const silent = new Float32Array(SR)
    expect(trimSilence(silent, SR).length).toBe(silent.length)
  })
})
