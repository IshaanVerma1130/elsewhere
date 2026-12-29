import { describe, expect, it, vi } from 'vitest'
import { SUPERTONIC_RECYCLE_AFTER, SupertonicTtsProvider } from '../supertonic'
import type { SupertonicLoader } from '../supertonic-worker-loader'

// ONNX Runtime's WebGPU never returns a buffer for a tensor shape it has seen,
// so a worker that serves passages forever grows without bound (Kokoro's GPU
// process went from 3 GB to 8 GB in five minutes). The worker must be ended and
// replaced between passages after a set number.
describe('SupertonicTtsProvider', () => {
  it('replaces its worker after a set number of passages, not before', async () => {
    const speak = vi.fn(async () => ({ audio: new Float32Array(441), sampleRate: 44100 }))
    const loader = Object.assign(vi.fn(async () => ({ speak })), { terminate: vi.fn() }) as unknown as SupertonicLoader & {
      terminate: ReturnType<typeof vi.fn>
    }
    const provider = new SupertonicTtsProvider({ loader })
    for (let i = 0; i < SUPERTONIC_RECYCLE_AFTER; i++) await provider.synthesize('One short sentence.', 'supertonic-m1')
    expect(loader).toHaveBeenCalledTimes(1)
    expect(loader.terminate).not.toHaveBeenCalled()
    await provider.synthesize('One short sentence.', 'supertonic-m1')
    expect(loader.terminate).toHaveBeenCalledTimes(1)
    expect(loader).toHaveBeenCalledTimes(2)
  })

  // Measured on the real model: every clip carries about 0.45 s of
  // near-silence in front and 0.6 s behind. Joined as they came, two sentences
  // sat a second apart plus the provider's own pause, three times what the
  // model leaves between sentences inside one call. Each clip must be cut to
  // its speech (plus 60 ms either side) so the pause is the only gap.
  it('trims the model\'s own silence from each sentence before adding its pause', async () => {
    const RATE = 44100
    const clip = new Float32Array(RATE * 2.1) // 0.5 s quiet, 1 s speech, 0.6 s quiet
    for (let i = RATE * 0.5; i < RATE * 1.5; i++) clip[i] = 0.3 * Math.sin(i / 8)
    const speak = vi.fn(async () => ({ audio: clip, sampleRate: RATE }))
    const loader = Object.assign(vi.fn(async () => ({ speak })), { terminate: vi.fn() }) as unknown as SupertonicLoader
    const provider = new SupertonicTtsProvider({ loader })

    const { pcm } = await provider.synthesize('First one. Second one.', 'supertonic-m1')

    // 2 x (1 s speech + 2 x 60 ms edges) + 250 ms between sentences.
    expect(pcm.length / RATE).toBeCloseTo(2 * 1.12 + 0.25, 1)
  })
})
