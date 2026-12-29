import { describe, expect, it } from 'vitest'
import { estimateAudioBytes } from '../estimate-constants'

describe('estimateAudioBytes', () => {
  it('reserves enough for a Piper chapter, which speaks slower than Kokoro', () => {
    // Regression: the estimate was Kokoro's 506 bytes a character for every
    // voice. Piper's ljspeech measured 622 on The Waste Land (12.9
    // characters a second at 64 kbps), past Kokoro's 506 x 1.15 margin, so
    // a Piper run outgrew its own cloud reservation and its last passage
    // was refused with 409 reservation-exceeded.
    const chars = 4000
    expect(estimateAudioBytes(chars, 'piper')).toBeGreaterThanOrEqual(chars * 622)
    expect(estimateAudioBytes(chars, 'kokoro')).toBeGreaterThanOrEqual(chars * 519)
  })
})
