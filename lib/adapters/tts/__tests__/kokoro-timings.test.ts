import { describe, it, expect } from 'vitest'
import { phonemeSpans } from '../kokoro-timings'

describe('phonemeSpans', () => {
  it('times each word from rounded frames, skipping the pad at each end', () => {
    // "hˈɛ ju.\"" -> tokens: pad, h,ˈ,ɛ, space, j,u, ., ", pad
    // Raw floats as the model emits them; each rounds to the frames noted.
    const phonemes = 'hˈɛ ju."'
    const durations = [4.4 /*4*/, 2.6 /*3*/, 0.2 /*1 (floor of 1)*/, 3.5 /*4*/, 1.1 /*1*/, 2.5 /*2: exact half rounds to even, Math.round would give 3*/, 5.0 /*5*/, 3.0 /*3*/, 3.0 /*3*/, 7.7 /*8*/]
    const spans = phonemeSpans(phonemes, durations, 24_000)
    // 25 ms per frame at 24 kHz. Leading pad: 4 frames = 100 ms.
    expect(spans).toEqual([
      { kind: 'word', text: 'hˈɛ', startMs: 100, endMs: 300 }, // 3+1+4 = 8 frames
      // space: 1 frame -> 325
      { kind: 'word', text: 'ju', startMs: 325, endMs: 500 }, // 2+5 = 7 frames
      { kind: 'punct', text: '."', startMs: 500, endMs: 650 }, // 3+3 = 6 frames (consecutive punctuation merges)
    ])
  })

  it('refuses to align when the token count does not match the phonemes', () => {
    // The tokenizer truncates past 510 phonemes; a durations array that is
    // not phonemes + 2 long cannot be attributed to characters at all.
    expect(phonemeSpans('abc', [1, 1, 1, 1], 24_000)).toBeNull()
  })
})
