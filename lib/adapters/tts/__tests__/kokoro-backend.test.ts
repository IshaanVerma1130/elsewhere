import { describe, it, expect } from 'vitest'
import { isHandheld, localGenerateBlock } from '../kokoro-backend'

describe('isHandheld', () => {
  it('counts a touch-only device as handheld, and not one with a trackpad', () => {
    // Decides whether Kokoro generation is offered at all: on a phone's
    // processor it is too slow to be usable. An iPad with a trackpad is a
    // computer here.
    const media = (fine: boolean) => (q: string) => ({ matches: q === '(pointer: coarse)' || (fine && q === '(any-pointer: fine)') })
    expect(isHandheld(media(false))).toBe(true)
    expect(isHandheld(media(true))).toBe(false)
  })
})

describe('localGenerateBlock', () => {
  it('refuses Kokoro generation everywhere and offers Piper', () => {
    // Kokoro on the processor made a reader wait ~40s for first audio, so
    // it is not generated in the browser on any device - a computer and a
    // resume included. Its audio still plays; only Generate is refused.
    expect(localGenerateBlock({ engine: 'kokoro' })).toMatch(/Premium voices/)
    expect(localGenerateBlock({ engine: 'piper' })).toBeNull()
  })
})
