import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { springStep, useFollowScroll } from '../useFollowScroll'
import { useReaderStore } from '@/stores/readerStore'
import { useReaderView } from '@/stores/readerViewStore'
import { setPager } from '@/lib/reader/glide'
import { NARRATED_MOVED } from '@/lib/reader/html-chapters'

let scrollPositions: number[] = []
let frames: FrameRequestCallback[] = []
let now = 0

/** Runs every queued animation frame at `now + ms`, as a real clock would. */
function advance(ms: number) {
  now += ms
  const queued = frames
  frames = []
  act(() => {
    for (const frame of queued) frame(now)
  })
}

function target({ top = 1000, height = 24 } = {}) {
  const el = document.createElement('p')
  el.setAttribute('data-testid', 'sentence')
  el.setAttribute('data-active', 'true')
  el.getBoundingClientRect = () =>
    ({ top, height, bottom: top + height, left: 0, right: 0, width: 0, x: 0, y: top }) as DOMRect
  document.body.append(el)
  return el
}

beforeEach(() => {
  scrollPositions = []
  frames = []
  now = 0
  document.body.innerHTML = ''
  useReaderStore.setState({ following: true })

  vi.stubGlobal('scrollY', 0)
  vi.stubGlobal('innerHeight', 800)
  vi.stubGlobal('scrollTo', (_x: number, y: number) => {
    scrollPositions.push(y)
    vi.stubGlobal('scrollY', y)
  })
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    frames.push(cb)
    return frames.length
  })
  vi.stubGlobal('cancelAnimationFrame', () => {
    frames = []
  })
  vi.stubGlobal('performance', { now: () => now })
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
})

afterEach(() => {
  vi.unstubAllGlobals()
  setPager(null)
  useReaderView.setState({ view: 'scroll' })
})

// Geometry used throughout: no running head and no transport in jsdom, so
// the reading area is the whole 800px viewport. The reading line sits at
// 36% of it (288px) and the page holds still while the narrated line is
// between 12% and 66% (96px-528px).
describe('useFollowScroll', () => {
  it('holds the page still while the narrated line is inside the reading zone', () => {
    // Regression: the page used to re-centre on every sentence - a move
    // every few seconds, each from rest - so the text never held still long
    // enough to read and every move read as a stutter.
    target({ top: 300 })
    renderHook(() => useFollowScroll('0:0'))
    advance(1000)
    expect(scrollPositions).toHaveLength(0)
  })

  it('does not move the page for a line left over from a narration that is not playing', () => {
    // Regression: the last narrated line stays in the store after playback
    // stops, so following it glided the page on a click with no voice at
    // all. Nothing playing means nothing to follow - past the arrival.
    target({ top: 1000 })
    const { result } = renderHook(({ playing }: { playing: boolean }) => useFollowScroll('0:0', playing), {
      initialProps: { playing: false },
    })
    scrollPositions = []
    act(() => {
      result.current.resume()
    })
    advance(1000)
    expect(scrollPositions).toHaveLength(0)
  })

  it('opens at the reader’s place without animating, though nothing is playing', () => {
    // Arriving on the page should find the narration where it is, not
    // open somewhere else and then slide there. 1000 - 288 = 712.
    // Regression: a book opens paused, and gating follow on playing made
    // every book open at its first page.
    target({ top: 1000 })
    renderHook(() => useFollowScroll('0:0', false))
    expect(scrollPositions).toEqual([712])
    expect(frames).toHaveLength(0)
  })

  it('turns to the narrated line even when Pages is ready before the line is painted', () => {
    // Regression: coming back to a book whose audio was still playing has no
    // saved word to place, only the narrated sentence, which a chapter in the
    // book's markup paints after Pages is ready. The one first placement was
    // spent on the pager alone, found nothing, and the book stayed on its
    // first page.
    useReaderView.setState({ view: 'pages' })
    const reveal = vi.fn()
    renderHook(() => useFollowScroll('4:2', true))
    act(() => setPager({ reveal, shows: () => false }))
    expect(reveal).not.toHaveBeenCalled()
    const el = target({ top: 1000 })
    act(() => {
      window.dispatchEvent(new Event(NARRATED_MOVED))
    })
    expect(reveal).toHaveBeenCalledWith(el, true)
  })

  it('glides a line that has left the zone back to the reading line, and settles exactly', () => {
    const first = target({ top: 300 })
    const { rerender } = renderHook(({ k }: { k: string }) => useFollowScroll(k), {
      initialProps: { k: '0:0' },
    })
    first.remove()
    target({ top: 1000 })
    rerender({ k: '0:1' })
    for (let i = 0; i < 120; i += 1) advance(16)
    expect(scrollPositions.at(-1)).toBe(712)
    expect(scrollPositions.length).toBeGreaterThan(2)
    const before = scrollPositions.length
    advance(1000)
    // And stops: no frames left running once it has arrived.
    expect(scrollPositions.length).toBe(before)
  })

  it('carries its speed into a new target rather than starting from rest', () => {
    // The other half of the old stutter: every retarget restarted an eased
    // tween at zero velocity. A spring already moving covers more ground in
    // its next frame than one starting still.
    const [fromRest] = springStep(0, 400, 0, 0.016)
    const [moving] = springStep(0, 400, 900, 0.016)
    expect(moving).toBeGreaterThan(fromRest)
  })

  it('does not scroll again when nothing moved', () => {
    target()
    const { rerender } = renderHook(({ k }: { k: string }) => useFollowScroll(k), {
      initialProps: { k: '0:0' },
    })
    for (let i = 0; i < 120; i += 1) advance(16)
    scrollPositions = []
    rerender({ k: '0:0' })
    advance(1000)
    expect(scrollPositions).toHaveLength(0)
  })

  it('stops following when the reader scrolls by hand', () => {
    // A wheel event, not a scroll event: our own scrolling fires `scroll`
    // too, so listening for that could not tell the two apart. A wheel or a
    // touchmove only ever comes from a person.
    target()
    const { result } = renderHook(() => useFollowScroll('0:0'))
    expect(result.current.following).toBe(true)
    act(() => {
      window.dispatchEvent(new Event('wheel'))
    })
    expect(result.current.following).toBe(false)
  })

  it('abandons an animation already in flight when the reader takes over', () => {
    // Otherwise the remaining frames drag them back through the very scroll
    // they just made.
    const first = target({ top: 300 })
    const { rerender } = renderHook(({ k }: { k: string }) => useFollowScroll(k), {
      initialProps: { k: '0:0' },
    })
    first.remove()
    target({ top: 1000 })
    rerender({ k: '0:1' })
    advance(16)
    advance(16)
    expect(scrollPositions.length).toBeGreaterThan(0)
    act(() => {
      window.dispatchEvent(new Event('wheel'))
    })
    const afterCancel = scrollPositions.length
    advance(1000)
    expect(scrollPositions.length).toBe(afterCancel)
  })

  it('keeps following while the reader scrolls a list of its own, like the voice picker', () => {
    // Regression: every wheel counted as scrolling away, so scrolling the
    // voice list raised "Back to the narration" over a page that had not
    // moved.
    target()
    const list = document.createElement('div')
    list.style.overflowY = 'auto'
    Object.defineProperty(list, 'scrollHeight', { value: 500 })
    Object.defineProperty(list, 'clientHeight', { value: 100 })
    const option = document.createElement('div')
    list.append(option)
    document.body.append(list)
    const { result } = renderHook(() => useFollowScroll('0:0'))
    act(() => {
      option.dispatchEvent(new Event('wheel', { bubbles: true }))
    })
    expect(result.current.following).toBe(true)
  })

  it('stops following on a touch drag', () => {
    target()
    const { result } = renderHook(() => useFollowScroll('0:0'))
    act(() => {
      window.dispatchEvent(new Event('touchmove'))
    })
    expect(result.current.following).toBe(false)
  })

  it('stops following on the keys that scroll a page', () => {
    target()
    const { result } = renderHook(() => useFollowScroll('0:0'))
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown' }))
    })
    expect(result.current.following).toBe(false)
  })

  it('ignores typing, which is not a scroll', () => {
    // Otherwise any form on the page would silently drop follow mode.
    target()
    const input = document.createElement('input')
    document.body.append(input)
    const { result } = renderHook(() => useFollowScroll('0:0'))
    act(() => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    })
    expect(result.current.following).toBe(true)
  })

  it('does not scroll while the reader is looking elsewhere', () => {
    target()
    const { result, rerender } = renderHook(({ k }: { k: string }) => useFollowScroll(k), {
      initialProps: { k: '0:0' },
    })
    act(() => {
      window.dispatchEvent(new Event('wheel'))
    })
    scrollPositions = []
    rerender({ k: '0:1' })
    advance(1000)
    expect(scrollPositions).toHaveLength(0)
    expect(result.current.following).toBe(false)
  })

  it('resume brings the line back even when it is inside the zone', () => {
    // The reader asked to go back; "it is technically on screen" is not an
    // answer to that. 300 - 288 = 12.
    target({ top: 300 })
    const { result } = renderHook(() => useFollowScroll('0:0'))
    act(() => {
      window.dispatchEvent(new Event('wheel'))
    })
    scrollPositions = []
    act(() => {
      result.current.resume()
    })
    for (let i = 0; i < 120; i += 1) advance(16)
    expect(result.current.following).toBe(true)
    expect(scrollPositions.at(-1)).toBe(12)
  })

  it('falls back to the narrated paragraph when no sentence is marked', () => {
    // A chunk ingested without sentence offsets renders as one unmarked span,
    // so there is no active sentence to aim at - but the paragraph is still
    // the right place to be looking.
    const p = document.createElement('p')
    p.setAttribute('data-chunk-index', '3')
    p.setAttribute('data-active', 'true')
    p.getBoundingClientRect = () =>
      ({ top: 700, height: 40, bottom: 740, left: 0, right: 0, width: 0, x: 0, y: 700 }) as DOMRect
    document.body.append(p)
    renderHook(() => useFollowScroll('3:-1'))
    for (let i = 0; i < 120; i += 1) advance(16)
    expect(scrollPositions.at(-1)).toBe(412)
  })

  it('jumps without animating when motion is reduced', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: true,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }))
    target()
    renderHook(() => useFollowScroll('0:0'))
    // One position, arrived at immediately - no frames queued at all.
    expect(scrollPositions).toEqual([712])
    expect(frames).toHaveLength(0)
  })

  it('reflects following turned off from elsewhere, such as the contents list', () => {
    target()
    const { result } = renderHook(() => useFollowScroll('0:0'))
    act(() => {
      useReaderStore.getState().setFollowing(false)
    })
    expect(result.current.following).toBe(false)
  })
})
