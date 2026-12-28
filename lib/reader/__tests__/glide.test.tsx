import { describe, it, expect, vi, afterEach } from 'vitest'
import { glideToElement } from '../glide'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('glideToElement', () => {
  it('lands on the element when the page above it changes size mid-glide', () => {
    // Chapters off screen are laid out at an estimated height
    // (content-visibility), and take their real one as the page arrives.
    // The target was worked out once, at the click, so a chapter above
    // that came in shorter than its estimate left the page hundreds of
    // pixels past the chapter that was asked for.
    let frames: FrameRequestCallback[] = []
    let now = 0
    let scrollY = 0
    vi.stubGlobal('innerHeight', 800)
    vi.stubGlobal('scrollTo', (_x: number, y: number) => {
      scrollY = y
      vi.stubGlobal('scrollY', y)
    })
    vi.stubGlobal('scrollY', 0)
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb))
    vi.stubGlobal('cancelAnimationFrame', () => {})
    vi.stubGlobal('performance', { now: () => now })
    vi.stubGlobal('matchMedia', () => ({ matches: false }))

    // Where the chapter sits in the document; 200px above it shrinks
    // once the glide is under way.
    let documentTop = 900
    const chapter = document.createElement('section')
    chapter.getBoundingClientRect = () => ({ top: documentTop - scrollY, height: 40 }) as DOMRect
    document.body.append(chapter)

    glideToElement(chapter)
    for (let i = 0; i < 120; i += 1) {
      if (i === 5) documentTop = 700
      now += 16
      const queued = frames
      frames = []
      for (const frame of queued) frame(now)
    }

    // The reading line is 36% of the 800px viewport: 700 - 288.
    expect(scrollY).toBe(412)
    chapter.remove()
  })
})
