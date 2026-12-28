import { describe, it, expect } from 'vitest'
import { audioUrl } from '@/hooks/useAudiobookPlayer'

describe('serving the public sample', () => {
  it('plays a sample straight from its path, and everything else through the guarded route', () => {
    // The sample is static files reachable without an account - that is
    // the whole point of /try. Every real rendition keeps going through
    // the route that checks who is asking, which is the thing that must
    // not regress here.
    expect(audioUrl('/sample/audio/3.mp3')).toBe('/sample/audio/3.mp3')
    expect(audioUrl('renditions/kokoro/af/x.mp3')).toBe(
      '/api/audio/renditions%2Fkokoro%2Faf%2Fx.mp3',
    )
  })
})
