import { describe, it, expect } from 'vitest'
import { MockTtsProvider } from '../mock'

describe('MockTtsProvider', () => {
  const provider = new MockTtsProvider()

  it('identifies itself and its capabilities', () => {
    expect(provider.id).toBe('mock')
    expect(provider.canPersist).toBe(true)
    expect(provider.runsIn).toBe('both')
    expect(provider.limits.maxChars).toBeGreaterThan(0)
  })

  it('offers at least one voice', async () => {
    const voices = await provider.voices()
    expect(voices.length).toBeGreaterThan(0)
    expect(voices[0]).toHaveProperty('id')
    expect(voices[0]).toHaveProperty('description')
  })

  it('returns PCM at a declared sample rate', async () => {
    const { pcm, sampleRate } = await provider.synthesize('Hello there.', 'test')
    expect(pcm).toBeInstanceOf(Int16Array)
    expect(pcm.length).toBeGreaterThan(0)
    expect(sampleRate).toBe(24000)
  })

  it('is deterministic for the same input', async () => {
    const a = await provider.synthesize('Same text.', 'test')
    const b = await provider.synthesize('Same text.', 'test')
    expect(Array.from(a.pcm)).toEqual(Array.from(b.pcm))
  })

  it('varies with the text', async () => {
    const a = await provider.synthesize('One.', 'test')
    const b = await provider.synthesize('Two.', 'test')
    expect(Array.from(a.pcm)).not.toEqual(Array.from(b.pcm))
  })

  it('produces longer audio for longer text', async () => {
    const short = await provider.synthesize('Hi.', 'test')
    const long = await provider.synthesize('Hi. '.repeat(50), 'test')
    expect(long.pcm.length).toBeGreaterThan(short.pcm.length)
  })

  it('rejects text beyond its declared limit', async () => {
    const tooLong = 'x'.repeat(provider.limits.maxChars + 1)
    await expect(provider.synthesize(tooLong, 'test')).rejects.toThrow(/too long/i)
  })

  it('rejects empty text', async () => {
    await expect(provider.synthesize('   ', 'test')).rejects.toThrow(/empty/i)
  })
})
