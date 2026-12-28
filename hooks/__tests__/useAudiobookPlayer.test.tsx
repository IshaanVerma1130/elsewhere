import { describe, it, expect, beforeEach, vi } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useAudiobookPlayer, audioUrl } from '../useAudiobookPlayer'
import { buildTimeline } from '@/lib/player/timeline'
import { usePlayerStore } from '@/stores/playerStore'
import type { ManifestEntry } from '@/lib/player/manifest'
import { clientLog } from '@/lib/log/client'
import { narrationNowMs } from '@/lib/player/clock'

// Mocked rather than spied on: clientLog owns a module-level queue, a
// setInterval and a visibilitychange listener, none of which these tests want
// to stand up just to assert that an event was emitted.
vi.mock('@/lib/log/client', () => ({ clientLog: vi.fn() }))

const entry = (i: number, ms: number | null): ManifestEntry => ({
  chunkId: `c${i}`, chunkIndex: i, chapterId: 'ch',
  storageKey: ms === null ? null : `key-${i}`,
  durationMs: ms, textLength: 100, sentenceOffsets: [],
  status: ms === null ? 'pending' : 'ready',
  renditionId: ms === null ? null : `r${i}`,
})

beforeEach(() => {
  // jsdom has no media pipeline at all; these are the minimum stubs that let
  // the hook drive an <audio> element without throwing.
  HTMLMediaElement.prototype.play = vi.fn().mockResolvedValue(undefined)
  HTMLMediaElement.prototype.pause = vi.fn()
  HTMLMediaElement.prototype.load = vi.fn()
  usePlayerStore.setState({ chunkIndex: 0, offsetMs: 0, isPlaying: false, speed: 1 })
  vi.mocked(clientLog).mockClear()
})

describe('audioUrl', () => {
  it('encodes the storage key so slashes survive the path segment', () => {
    expect(audioUrl('renditions/kokoro/af/x.mp3')).toBe(
      '/api/audio/renditions%2Fkokoro%2Faf%2Fx.mp3',
    )
  })
})

describe('useAudiobookPlayer', () => {
  const timeline = buildTimeline([entry(0, 1000), entry(1, 2000), entry(2, 1000)])

  it('reports a global position built from the chunk and its offset', () => {
    const { result } = renderHook(() => useAudiobookPlayer(timeline))
    act(() => { usePlayerStore.getState().setPosition(1, 500) })
    expect(result.current.globalMs).toBe(1500)
  })

  it('seeks to the chunk containing a global time', () => {
    const { result } = renderHook(() => useAudiobookPlayer(timeline))
    act(() => { result.current.seekTo(2500) })
    expect(usePlayerStore.getState().chunkIndex).toBe(1)
    expect(usePlayerStore.getState().offsetMs).toBe(1500)
  })

  it('moves the element itself when seeking within the current chunk', () => {
    // A same-chunk seek leaves `slot` identical (it's memoized on
    // chunkIndex), so the effect that points the element at a chunk never
    // re-runs. seekTo must move currentTime imperatively or the scrubber
    // snaps back on the next native timeupdate.
    const { result } = renderHook(() => useAudiobookPlayer(timeline))
    act(() => { usePlayerStore.getState().setPosition(1, 200) })
    const el = result.current.currentRef.current!
    act(() => { result.current.seekTo(1800) }) // chunk 1 spans [1000, 3000)
    expect(usePlayerStore.getState().chunkIndex).toBe(1)
    expect(usePlayerStore.getState().offsetMs).toBe(800)
    expect(el.currentTime).toBe(0.8)
  })

  it('applies preservesPitch so speed changes do not raise the voice', () => {
    // Web Audio was rejected precisely because its playbackRate is naive
    // resampling. If this is ever dropped, narration goes chipmunk at 1.5x.
    const { result } = renderHook(() => useAudiobookPlayer(timeline))
    act(() => { usePlayerStore.getState().setSpeed(1.5) })
    const el = result.current.currentRef.current!
    expect(el.preservesPitch).toBe(true)
    expect(el.playbackRate).toBe(1.5)
  })

  it('advances to the next chunk when the current one ends', () => {
    const { result } = renderHook(() => useAudiobookPlayer(timeline))
    act(() => { usePlayerStore.getState().setPosition(0, 0) })
    act(() => { result.current.currentRef.current!.dispatchEvent(new Event('ended')) })
    expect(usePlayerStore.getState().chunkIndex).toBe(1)
    expect(usePlayerStore.getState().offsetMs).toBe(0)
  })

  it('steps over a chunk that has no audio instead of stalling on it', () => {
    // Spec section 10: "Player steps over it". A gap must not end playback.
    const gapped = buildTimeline([entry(0, 1000), entry(1, null), entry(2, 1000)])
    const { result } = renderHook(() => useAudiobookPlayer(gapped))
    act(() => { usePlayerStore.getState().setPosition(0, 0) })
    act(() => { result.current.currentRef.current!.dispatchEvent(new Event('ended')) })
    expect(usePlayerStore.getState().chunkIndex).toBe(2)
  })

  it('stops playing at the end of the book', () => {
    const { result } = renderHook(() => useAudiobookPlayer(timeline))
    act(() => { usePlayerStore.getState().setPosition(2, 0); usePlayerStore.getState().play() })
    act(() => { result.current.currentRef.current!.dispatchEvent(new Event('ended')) })
    expect(usePlayerStore.getState().isPlaying).toBe(false)
  })

  it('keeps the store offset in step with real playback', () => {
    // If the offset only moved on seeks, the scrubber would freeze during
    // playback and the saved resume position would never advance.
    const { result } = renderHook(() => useAudiobookPlayer(timeline))
    act(() => { usePlayerStore.getState().setPosition(1, 0) })
    const el = result.current.currentRef.current!
    Object.defineProperty(el, 'currentTime', { value: 0.75, configurable: true })
    act(() => { el.dispatchEvent(new Event('timeupdate')) })
    expect(usePlayerStore.getState().offsetMs).toBe(750)
    expect(result.current.globalMs).toBe(1750)
  })

  it('resolves a seek into an ungenerated region to the next chunk with audio', () => {
    // FINDING 3: seekTo used to `setPosition` at face value regardless of
    // whether the target slot had audio. The chunk-pointing effect then did
    // `if (!url) return` for an ungenerated slot - neither pausing nor
    // advancing - so the scrubber reported the new (ungenerated) chunk while
    // the old chunk's <audio> kept right on playing, only self-correcting
    // once that stale element happened to fire `ended`.
    const gapped = buildTimeline([entry(0, 1000), entry(1, null), entry(2, 1000)])
    const { result } = renderHook(() => useAudiobookPlayer(gapped))
    act(() => { usePlayerStore.getState().setPosition(0, 0) })
    // chunk 0 spans [0, 1000); chunk 1 (no audio, textLength 100) is
    // estimated at max(500, 100*18)=1800ms, so it spans [1000, 2800) -
    // 1500ms lands inside it.
    act(() => { result.current.seekTo(1500) })
    expect(usePlayerStore.getState().chunkIndex).toBe(2)
    expect(usePlayerStore.getState().offsetMs).toBe(0)
    // Not just the store - the element actually driving playback has to
    // follow, or the scrubber and the audio disagree exactly as reported.
    expect(result.current.currentRef.current!.getAttribute('src')).toBe(audioUrl('key-2', 'r2'))
  })

  it('pauses, without leaving stale audio running, when a seek lands past the last generated chunk', () => {
    // Chosen behavior for "nothing ahead is generated": pause rather than
    // silently continuing whatever was already playing under a scrubber
    // position that has no audio of its own, and rather than snapping the
    // scrubber back to somewhere the listener didn't ask for.
    const gapped = buildTimeline([entry(0, 1000), entry(1, null)])
    const { result } = renderHook(() => useAudiobookPlayer(gapped))
    act(() => { usePlayerStore.getState().setPosition(0, 0); usePlayerStore.getState().play() })
    act(() => { result.current.seekTo(1500) }) // inside chunk 1; nothing generated at or after it
    expect(usePlayerStore.getState().isPlaying).toBe(false)
    expect(usePlayerStore.getState().chunkIndex).toBe(1)
  })

  it('fetches the next passage ahead while the current one plays', () => {
    const fetched = vi.fn().mockResolvedValue(new Response())
    vi.stubGlobal('fetch', fetched)
    renderHook(() => useAudiobookPlayer(timeline))
    act(() => { usePlayerStore.getState().setPosition(0, 0) })
    expect(fetched).toHaveBeenCalledWith(audioUrl('key-1', 'r1'))
    vi.unstubAllGlobals()
  })

  it('plays the next passage on the same element', () => {
    // Regression: two elements swapped at every boundary, and on iPhone,
    // after a short passage, iOS parked the second one's start - its audio
    // loaded, no error, no sound - until something retried it. One element
    // never meets that: iOS lets an element it has seen played keep going.
    const { result } = renderHook(() => useAudiobookPlayer(timeline))
    act(() => { usePlayerStore.getState().setPosition(0, 0); usePlayerStore.getState().play() })
    const el = result.current.currentRef.current!
    act(() => { el.dispatchEvent(new Event('ended')) })
    expect(result.current.currentRef.current).toBe(el)
    expect(el.getAttribute('src')).toBe(audioUrl('key-1', 'r1'))
    expect(usePlayerStore.getState().isPlaying).toBe(true)
  })

  it('keeps the speed and pitch across passages, though each one is a load()', () => {
    // A real load() puts playbackRate back to defaultPlaybackRate, and every
    // passage is now a load() into the same element, so the speed effect
    // must re-run per passage - and preservesPitch is the reason this player
    // uses an <audio> element at all (spec section 9).
    const { result } = renderHook(() => useAudiobookPlayer(timeline))
    act(() => { usePlayerStore.getState().setPosition(0, 0) })
    const el = result.current.currentRef.current!
    el.load = function (this: HTMLMediaElement) { this.playbackRate = this.defaultPlaybackRate }
    act(() => { usePlayerStore.getState().setSpeed(1.5) })
    el.preservesPitch = false
    act(() => { el.dispatchEvent(new Event('ended')) })
    expect(el.getAttribute('src')).toBe(audioUrl('key-1', 'r1'))
    expect(el.playbackRate).toBe(1.5)
    expect(el.preservesPitch).toBe(true)
  })

  it('ignores a late timeupdate from the finished passage after ended', () => {
    // BUG REPRO. Chunk 0 (27s) is longer than chunk 1 (21s). onEnded moves
    // the store to chunk 1, offset 0, SYNCHRONOUSLY - before React re-runs
    // the effect that loads chunk 1's file. In a real browser the element
    // can still have a queued `timeupdate` for chunk 0 in flight at that
    // moment; here that race is reproduced by dispatching `timeupdate`
    // immediately after `ended` within one synchronous block, so React has
    // not re-rendered in between. If `onTime` still wrote the finished
    // file's currentTime (27s), that offset would be attached to chunk 1
    // (only 21s long), and the seek would push the new passage past its
    // own end - chunk 1 skipped or truncated before its text finishes.
    const asymmetric = buildTimeline([entry(0, 27000), entry(1, 21000)])
    const { result } = renderHook(() => useAudiobookPlayer(asymmetric))
    act(() => { usePlayerStore.getState().setPosition(0, 0) })

    const outgoing = result.current.currentRef.current!
    Object.defineProperty(outgoing, 'currentTime', { value: 27, configurable: true, writable: true })

    act(() => {
      outgoing.dispatchEvent(new Event('ended'))
      outgoing.dispatchEvent(new Event('timeupdate'))
    })

    expect(usePlayerStore.getState().chunkIndex).toBe(1)
    // The late timeupdate must not have overwritten the fresh offset with
    // the outgoing element's own end-of-chunk position.
    expect(usePlayerStore.getState().offsetMs).toBe(0)

    // Chunk 1 is 21s long; the element must never be seeked past that.
    expect(outgoing.currentTime).toBeLessThanOrEqual(21)
  })

  it('ignores a timeupdate queued against the pre-seek chunk after a cross-chunk seek', () => {
    // BUG REPRO, seek path. The guard above only catches the `ended`
    // promotion, because `onEnded` swaps currentRef/nextRef and the identity
    // check then fires. A SEEK never swaps refs - seekTo, the skip buttons
    // and the Scrubber all just call setPosition - so the very same element
    // stays `currentRef.current` while the store already describes a
    // different chunk. zustand's setState is synchronous and React's commit
    // is not, so there is a real window (a whole frame during a Scrubber
    // drag) in which the element is still loaded with the PRE-seek src while
    // the store says the listener is somewhere else entirely. A timeupdate
    // arriving in that window attributes the old chunk's playback position
    // to the new chunk: the scrubber thumb jumps away from where it was
    // dragged, ReaderWithHighlight highlights the wrong sentence, and the 5s
    // throttled PUT can persist that pairing as the resume point.
    const asymmetric = buildTimeline([entry(0, 27000), entry(1, 21000)])
    const { result } = renderHook(() => useAudiobookPlayer(asymmetric))
    act(() => { usePlayerStore.getState().setPosition(0, 0) })

    const el = result.current.currentRef.current!
    expect(el.getAttribute('src')).toBe(audioUrl('key-0', 'r0'))
    // writable, not just configurable: the chunk-pointing effect assigns
    // currentTime after this, and a non-writable data property would throw
    // in strict mode rather than exercising the behaviour under test.
    Object.defineProperty(el, 'currentTime', { value: 20, configurable: true, writable: true })

    act(() => {
      usePlayerStore.getState().setPosition(1, 5000)
      // Same synchronous block: React has not re-rendered, so the element is
      // still on chunk 0's src and is still currentRef.current.
      el.dispatchEvent(new Event('timeupdate'))
    })

    expect(usePlayerStore.getState().chunkIndex).toBe(1)
    // 20000 here means the pre-seek element's own position was written in as
    // chunk 1's offset.
    expect(usePlayerStore.getState().offsetMs).toBe(5000)
    // Not just the store: the element actually has to be sitting where the
    // listener dragged to, not 20s into a 21s chunk about to fire `ended`.
    expect(result.current.currentRef.current!.currentTime).toBe(5)
  })

  it('clamps the seek so an out-of-range stored offset can never push the element past the chunk end', () => {
    // Defence in depth for the same bug class, independent of the guard
    // above: even if some other path ever leaves the store with an offset
    // larger than the chunk it's now paired with, the "point the element at
    // the chunk" effect must clamp before seeking rather than trusting the
    // stored value outright.
    const asymmetric = buildTimeline([entry(0, 27000), entry(1, 21000)])
    const { result } = renderHook(() => useAudiobookPlayer(asymmetric))
    act(() => { usePlayerStore.getState().setPosition(1, 27000) })
    const el = result.current.currentRef.current!
    expect(el.currentTime).toBeLessThanOrEqual(21)
  })

  it('knows the book is finished when its last passage ends', () => {
    usePlayerStore.setState({ justFinished: false })
    const { result } = renderHook(() => useAudiobookPlayer(timeline))
    act(() => { usePlayerStore.getState().setPosition(2, 0); usePlayerStore.getState().play() })
    act(() => { result.current.currentRef.current!.dispatchEvent(new Event('ended')) })
    expect(usePlayerStore.getState().justFinished).toBe(true)
  })

  it('does not call a gap at the end of a partly made book finished', () => {
    // next === null is also true here - which is why it is not the test.
    // Congratulating someone 12% through is the bug this guards.
    usePlayerStore.setState({ justFinished: false })
    const partial = buildTimeline([entry(0, 1000), entry(1, 1000), entry(2, null)])
    const { result } = renderHook(() => useAudiobookPlayer(partial))
    act(() => { usePlayerStore.getState().setPosition(1, 0); usePlayerStore.getState().play() })
    act(() => { result.current.currentRef.current!.dispatchEvent(new Event('ended')) })
    expect(usePlayerStore.getState().justFinished).toBe(false)
  })
})

describe('a chunk whose audio fails to load', () => {
  // BUG REPRO. Both elements were created with only `timeupdate` and `ended`
  // wired, so a failed MP3 fetch - the realistic failure across 448
  // sequential requests to a self-hosted box - fired `error` at nobody.
  // Depending on networkState the session then either stalled silently with
  // nothing in /logs to debug from, or wedged: play() rejects with
  // NotSupportedError, the catch pauses, and pressing Play again calls
  // play() on an element still at NETWORK_NO_SOURCE with no intervening
  // load(), so it rejects again, forever. One bad file must cost one chunk.
  const timeline = buildTimeline([entry(0, 1000), entry(1, 2000), entry(2, 1000)])

  const failCurrent = (el: HTMLAudioElement, code = 4) => {
    Object.defineProperty(el, 'error', { value: { code }, configurable: true })
    el.dispatchEvent(new Event('error'))
  }

  it('advances to the next generated chunk instead of stalling on the failure', () => {
    const { result } = renderHook(() => useAudiobookPlayer(timeline))
    act(() => { usePlayerStore.getState().setPosition(0, 0); usePlayerStore.getState().play() })
    act(() => { failCurrent(result.current.currentRef.current!) })
    expect(usePlayerStore.getState().chunkIndex).toBe(1)
    expect(usePlayerStore.getState().offsetMs).toBe(0)
    // Still playing: a single bad file is not a reason to stop the session.
    expect(usePlayerStore.getState().isPlaying).toBe(true)
  })

  it('steps over an ungenerated chunk on the way, like `ended` does', () => {
    const gapped = buildTimeline([entry(0, 1000), entry(1, null), entry(2, 1000)])
    const { result } = renderHook(() => useAudiobookPlayer(gapped))
    act(() => { usePlayerStore.getState().setPosition(0, 0) })
    act(() => { failCurrent(result.current.currentRef.current!) })
    expect(usePlayerStore.getState().chunkIndex).toBe(2)
  })

  it('logs the failure with the media error code, so /logs shows the stall', () => {
    const { result } = renderHook(() => useAudiobookPlayer(timeline))
    act(() => { usePlayerStore.getState().setPosition(0, 0) })
    act(() => { failCurrent(result.current.currentRef.current!, 2) })
    expect(vi.mocked(clientLog)).toHaveBeenCalledWith(
      expect.objectContaining({
        level: 'error',
        event: 'player.chunk.load.failed',
        chunkIndex: 0,
        mediaErrorCode: 2,
      }),
    )
  })

  it('loads the next passage into the element that failed, so play() is not asked of the failure again', () => {
    // Play on an element still holding the failed file, with no load() in
    // between, rejects again - the wedge described above.
    const { result } = renderHook(() => useAudiobookPlayer(timeline))
    act(() => { usePlayerStore.getState().setPosition(0, 0) })
    const el = result.current.currentRef.current!
    vi.mocked(HTMLMediaElement.prototype.load).mockClear()
    act(() => { failCurrent(el) })
    expect(el.getAttribute('src')).toBe(audioUrl('key-1', 'r1'))
    expect(vi.mocked(HTMLMediaElement.prototype.load)).toHaveBeenCalled()
  })

  it('pauses rather than looping when the failing chunk is the last one with audio', () => {
    const { result } = renderHook(() => useAudiobookPlayer(timeline))
    act(() => { usePlayerStore.getState().setPosition(2, 0); usePlayerStore.getState().play() })
    act(() => { failCurrent(result.current.currentRef.current!) })
    expect(usePlayerStore.getState().isPlaying).toBe(false)
  })
})

describe('play() rejection handling', () => {
  const timeline = buildTimeline([entry(0, 1000), entry(1, 2000), entry(2, 1000)])

  it('swallows an AbortError from a superseded play() without surfacing it as an error', async () => {
    // A cross-chunk scrub calls load()/changes src while a previous play()
    // is still pending, which makes that play() promise reject with
    // AbortError - this is expected and benign, not a real failure.
    const abortError = new DOMException('interrupted by a new load request', 'AbortError')
    HTMLMediaElement.prototype.play = vi.fn().mockRejectedValue(abortError)
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    renderHook(() => useAudiobookPlayer(timeline))
    act(() => { usePlayerStore.getState().play() })
    // Let the rejected play() promise's .catch handler run.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    expect(errorSpy).not.toHaveBeenCalled()
    errorSpy.mockRestore()
  })

  it('does not silently swallow a non-AbortError play() rejection', async () => {
    // e.g. NotAllowedError from the browser's autoplay policy - a real
    // failure the listener needs to know about, unlike a superseded play().
    const notAllowedError = new DOMException('play() not allowed', 'NotAllowedError')
    HTMLMediaElement.prototype.play = vi.fn().mockRejectedValue(notAllowedError)
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    renderHook(() => useAudiobookPlayer(timeline))
    act(() => { usePlayerStore.getState().play() })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    expect(errorSpy).toHaveBeenCalledWith(expect.anything(), notAllowedError)
    // And the button tells the truth: playback did not start, so the store
    // must not go on saying it did.
    expect(usePlayerStore.getState().isPlaying).toBe(false)
    errorSpy.mockRestore()
  })
})

describe('not seeking an element that is already in the right place', () => {
  // This effect keys on `slot`, and `slot` gets a NEW IDENTITY every time the
  // manifest refresh replaces the entries - about every ten seconds while a
  // book generates - though its contents are unchanged. Re-assigning
  // currentTime is a real seek each time, and measured against a 92s chunk
  // over a server without range support, repeated seeking held playback at
  // 0.00s through 25 of them.
  const entries2 = [entry(0, 10_000), entry(1, 10_000)]

  it('does not re-seek when only the timeline identity changed', () => {
    const { result, rerender } = renderHook(
      ({ timeline }) => useAudiobookPlayer(timeline),
      { initialProps: { timeline: buildTimeline(entries2) } },
    )
    const el = result.current.currentRef.current!
    // The element is slightly AHEAD of the store's last recorded offset -
    // normal, since timeupdate fires about four times a second. The gap has
    // to be non-zero or this test passes whether the seek is suppressed or
    // not: re-seeking to the value it already holds is invisible.
    Object.defineProperty(el, 'currentTime', { value: 4, writable: true, configurable: true })
    act(() => {
      usePlayerStore.setState({ offsetMs: 3900 })
    })

    // A fresh timeline object with identical contents - exactly what the
    // manifest refresh produces.
    rerender({ timeline: buildTimeline(entries2) })

    // Untouched. Re-assigning currentTime here is a real seek, and during
    // generation this fires every ten seconds.
    expect(el.currentTime).toBe(4)
  })

  it('still seeks when the position really has moved', () => {
    const { result } = renderHook(() => useAudiobookPlayer(buildTimeline(entries2)))
    act(() => {
      usePlayerStore.getState().setPosition(1, 3000)
    })
    // Read the ref AFTER the move: changing chunk promotes the element that
    // already had chunk 1 buffered, so the one playing is not the one that
    // was playing before.
    expect(result.current.currentRef.current!.currentTime).toBe(3)
  })

  it('still seeks after the src changes, even to the same offset', () => {
    // A fresh src starts at 0 regardless of what the store says, so the
    // resume has to be applied - the tolerance must not swallow it.
    const { result } = renderHook(() => useAudiobookPlayer(buildTimeline(entries2)))
    act(() => {
      usePlayerStore.getState().setPosition(1, 6000)
    })
    expect(result.current.currentRef.current!.currentTime).toBe(6)
  })
})

describe('versioning the audio URL', () => {
  // renditionKey() is derived from (chunk, provider, voice), so regenerating
  // a book writes new bytes to the SAME path - while the route serves it
  // `immutable` for a year. The browser then never asks again and plays the
  // old audio indefinitely. A regenerated book kept stopping exactly where
  // the truncated one used to, with no request reaching the server at all.
  it('changes when the rendition changes, though the key does not', () => {
    const before = audioUrl('renditions/kokoro/af/x.mp3', 'rendition-1')
    const after = audioUrl('renditions/kokoro/af/x.mp3', 'rendition-2')
    expect(before).not.toBe(after)
  })

  it('still points at the same route path', () => {
    expect(audioUrl('k', 'v1').startsWith('/api/audio/k')).toBe(true)
  })

  it('omits the version when there is none, rather than inventing one', () => {
    expect(audioUrl('k')).toBe('/api/audio/k')
    expect(audioUrl('k', null)).toBe('/api/audio/k')
  })
})

describe('useAudiobookPlayer with an injected resolver', () => {
  const timeline = () => buildTimeline([entry(0, 5000), entry(1, 5000)])

  it('loads the element from the resolver rather than the audio route', () => {
    const resolveSrc = vi.fn((i: number) => `blob:chunk-${i}`)
    const { result } = renderHook(() => useAudiobookPlayer(timeline(), resolveSrc))
    expect(result.current.currentRef.current?.getAttribute('src')).toBe('blob:chunk-0')
  })

  it('falls back to the audio route when no resolver is given', () => {
    // The Pi and every existing test keep today's behaviour untouched.
    const { result } = renderHook(() => useAudiobookPlayer(timeline()))
    expect(result.current.currentRef.current?.getAttribute('src')).toContain('/api/audio/')
  })

  it('fetches nothing ahead for audio already in memory', () => {
    const fetched = vi.fn().mockResolvedValue(new Response())
    vi.stubGlobal('fetch', fetched)
    renderHook(() => useAudiobookPlayer(timeline(), (i: number) => `blob:chunk-${i}`))
    expect(fetched).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })

  it('keeps accepting timeupdate while the resolver is stable', () => {
    // The regression this exists to catch: createObjectURL returns a
    // different string every call, so a resolver that minted one per call
    // would make the staleness comparison permanently unequal - every
    // timeupdate discarded, and the scrubber frozen while audio plays.
    const { result } = renderHook(() =>
      useAudiobookPlayer(timeline(), (i: number) => `blob:chunk-${i}`),
    )
    const el = result.current.currentRef.current!
    Object.defineProperty(el, 'currentTime', { value: 2, configurable: true })
    act(() => {
      el.dispatchEvent(new Event('timeupdate'))
    })
    expect(usePlayerStore.getState().offsetMs).toBe(2000)
  })

  it('discards timeupdate from an element loaded with something else', () => {
    // The guard still has to work - this is the same comparison, and a
    // resolver that is stable must not make it permissive.
    const { result } = renderHook(() =>
      useAudiobookPlayer(timeline(), (i: number) => `blob:chunk-${i}`),
    )
    const el = result.current.currentRef.current!
    el.setAttribute('src', 'blob:something-else')
    Object.defineProperty(el, 'currentTime', { value: 9, configurable: true })
    act(() => {
      el.dispatchEvent(new Event('timeupdate'))
    })
    expect(usePlayerStore.getState().offsetMs).toBe(0)
  })

  it('loads nothing when the resolver has no source for this chunk yet', () => {
    // A blob still being read from IndexedDB. The element keeps whatever it
    // had rather than being cleared.
    const { result } = renderHook(() => useAudiobookPlayer(timeline(), () => null))
    expect(result.current.currentRef.current?.getAttribute('src')).toBeNull()
  })
})

describe('a timeline that changes while the book is playing', () => {
  it('does not drag the element back to a stale offset', async () => {
    // The reported symptom: generating in the background while listening,
    // and the narrator repeating a few words each time a chunk lands.
    //
    // Every chunk stored by a run gives the timeline a new identity, which
    // re-runs the effect that points the element at its chunk. Generation
    // is also exactly when the store lags furthest behind the element - the
    // CPU is busy synthesizing, timeupdate fires less often and renders
    // queue - so that effect would find the element ahead of the store and
    // "correct" it BACKWARDS onto the stale offset, replaying it.
    const entries = [entry(0, 10000), entry(1, 10000)]
    const { result, rerender } = renderHook(({ t }) => useAudiobookPlayer(t), {
      initialProps: { t: buildTimeline(entries) },
    })

    const el = result.current.currentRef.current!
    let now = 0
    Object.defineProperty(el, 'currentTime', {
      get: () => now,
      set: (v: number) => {
        now = v
      },
      configurable: true,
    })

    // Playing, and the element has reported 2.0s to the store.
    now = 2
    act(() => {
      el.dispatchEvent(new Event('timeupdate'))
    })
    expect(usePlayerStore.getState().offsetMs).toBe(2000)

    // It plays on to 2.9s without the store hearing about it yet - which is
    // ordinary under load, and further than the 250ms seek tolerance.
    now = 2.9

    // A chunk finishes generating: same contents, brand-new timeline object.
    rerender({ t: buildTimeline([...entries]) })

    expect(el.currentTime).toBeCloseTo(2.9, 5)
  })

  it('still honours a seek the listener actually asked for', () => {
    // The other half of the same decision. If the guard swallowed real
    // seeks, the scrubber would stop working during generation.
    const entries = [entry(0, 10000), entry(1, 10000)]
    const { result } = renderHook(() => useAudiobookPlayer(buildTimeline(entries)))
    const el = result.current.currentRef.current!
    let now = 0
    Object.defineProperty(el, 'currentTime', {
      get: () => now,
      set: (v: number) => {
        now = v
      },
      configurable: true,
    })

    now = 2
    act(() => {
      el.dispatchEvent(new Event('timeupdate'))
    })

    act(() => {
      usePlayerStore.getState().setPosition(0, 7000)
    })
    expect(el.currentTime).toBeCloseTo(7, 5)
  })
})

describe('pressing play where there is nothing to play', () => {
  // Chunk indices are numbered across the whole book; the timeline holds
  // only the narrated part. This book's body starts at 27 because the
  // twenty-seven before it are the cover, the copyright page and the
  // contents - so index 0, which is both a real saved position and the
  // default for a book never opened, names no slot at all.
  const apparatusOffset = (i: number, ms: number | null) => entry(27 + i, ms)

  it('goes to the audio when the position names no slot at all', () => {
    const timeline = buildTimeline([apparatusOffset(0, 1000), apparatusOffset(1, 1000)])
    usePlayerStore.setState({ chunkIndex: 0, offsetMs: 0 })
    renderHook(() => useAudiobookPlayer(timeline))

    act(() => {
      usePlayerStore.getState().play()
    })

    // Not silently nothing, which is what it did: the element was never
    // given a src, Play stayed pressed, and no sound came out.
    expect(usePlayerStore.getState().chunkIndex).toBe(27)
    expect(usePlayerStore.getState().isPlaying).toBe(true)
  })

  it('steps over a chunk that has no audio yet', () => {
    const timeline = buildTimeline([
      apparatusOffset(0, null),
      apparatusOffset(1, null),
      apparatusOffset(2, 1000),
    ])
    usePlayerStore.setState({ chunkIndex: 27, offsetMs: 0 })
    renderHook(() => useAudiobookPlayer(timeline))

    act(() => {
      usePlayerStore.getState().play()
    })

    expect(usePlayerStore.getState().chunkIndex).toBe(29)
  })

  it('stops rather than claiming to play a book with no audio', () => {
    const timeline = buildTimeline([apparatusOffset(0, null), apparatusOffset(1, null)])
    usePlayerStore.setState({ chunkIndex: 0, offsetMs: 0 })
    renderHook(() => useAudiobookPlayer(timeline))

    act(() => {
      usePlayerStore.getState().play()
    })

    // A Pause button over silence is worse than a Play button that refused.
    expect(usePlayerStore.getState().isPlaying).toBe(false)
  })

  it('leaves a playable position alone', () => {
    const timeline = buildTimeline([apparatusOffset(0, 1000), apparatusOffset(1, 1000)])
    usePlayerStore.setState({ chunkIndex: 28, offsetMs: 0 })
    renderHook(() => useAudiobookPlayer(timeline))

    act(() => {
      usePlayerStore.getState().play()
    })

    expect(usePlayerStore.getState().chunkIndex).toBe(28)
    expect(usePlayerStore.getState().isPlaying).toBe(true)
  })
})

describe('pressing play before this device has read the audio', () => {
  // Regression: on a new book, Play did nothing until it was paused and
  // pressed again. Audio kept in the browser gets its object URL from an
  // async IndexedDB read, so the resolver has no source for a moment after
  // the position moves to the first passage with audio. play() was called
  // on an element with nothing loaded; when the URL arrived, load() set the
  // src and - in a real browser - aborted that pending play, leaving the
  // element paused while the store still said playing. Nothing called
  // play() again, because the play effect did not watch the resolver.
  it('starts playing once the source arrives, without a second press', () => {
    const timeline = buildTimeline([entry(0, 5000), entry(1, 5000)])
    const calls: string[] = []
    HTMLMediaElement.prototype.play = vi.fn(function (this: HTMLMediaElement) {
      calls.push(`play:${this.getAttribute('src')}`)
      return Promise.resolve()
    })
    HTMLMediaElement.prototype.load = vi.fn(function (this: HTMLMediaElement) {
      calls.push(`load:${this.getAttribute('src')}`)
    })

    let ready = false
    const { rerender } = renderHook(
      ({ resolve }) => useAudiobookPlayer(timeline, resolve),
      { initialProps: { resolve: (i: number) => (ready ? `blob:chunk-${i}` : null) } },
    )
    act(() => { usePlayerStore.getState().play() })

    // The blob has been read: a new resolver, as useBlobUrls hands back.
    ready = true
    rerender({ resolve: (i: number) => (ready ? `blob:chunk-${i}` : null) })

    const loaded = calls.lastIndexOf('load:blob:chunk-0')
    expect(loaded).toBeGreaterThanOrEqual(0)
    // A play() AFTER the load that would have aborted any earlier one.
    expect(calls.slice(loaded + 1)).toContain('play:blob:chunk-0')
  })
  it('switches when a line is clicked while audio is already playing', () => {
    // The same bug from the reader: with generation paused, clicking a line
    // in another passage while one plays left it silent until Pause/Play.
    // The clicked passage's blob is not read yet, so the element still held
    // the old one - which kept talking, then went quiet when the new src
    // loaded, and nothing played it.
    const timeline = buildTimeline([entry(0, 5000), entry(1, 5000), entry(2, 5000)])
    const calls: string[] = []
    HTMLMediaElement.prototype.play = vi.fn(function (this: HTMLMediaElement) {
      calls.push(`play:${this.getAttribute('src')}`)
      return Promise.resolve()
    })
    HTMLMediaElement.prototype.pause = vi.fn(function (this: HTMLMediaElement) {
      calls.push(`pause:${this.getAttribute('src')}`)
    })
    HTMLMediaElement.prototype.load = vi.fn(function (this: HTMLMediaElement) {
      calls.push(`load:${this.getAttribute('src')}`)
    })

    // Only the passage being played, and the one after it, have been read.
    const held = new Set([0, 1])
    const resolver = () => (i: number) => (held.has(i) ? `blob:chunk-${i}` : null)
    const { rerender } = renderHook(({ resolve }) => useAudiobookPlayer(timeline, resolve), {
      initialProps: { resolve: resolver() },
    })
    act(() => { usePlayerStore.getState().play() })
    calls.length = 0

    // Listen from a line in passage 2, as useListenFrom does.
    act(() => {
      usePlayerStore.getState().setPosition(2, 1200)
      usePlayerStore.getState().play()
    })
    // The old passage does not keep talking under the new position.
    expect(calls).toContain('pause:blob:chunk-0')

    held.add(2)
    rerender({ resolve: resolver() })

    const loaded = calls.lastIndexOf('load:blob:chunk-2')
    expect(loaded).toBeGreaterThanOrEqual(0)
    expect(calls.slice(loaded + 1)).toContain('play:blob:chunk-2')
  })
})

describe('the play effect at a passage boundary', () => {
  // BUG REPRO: the click-and-replayed-first-syllable at every boundary. A
  // real trace showed play() called on the element that had JUST reported
  // `ended === true`, which seeks an ended media element back to 0 and
  // starts it over - audibly, the first syllable of the finished passage -
  // until the preload effect's load() cut the replay off ~100ms later.
  //
  // `resolve` is a dependency of this effect, and on a blob-storage
  // deployment it legitimately gets a new identity whenever the IndexedDB
  // window shifts (see PlayerBar's chunkIdAt memoisation, added alongside
  // this fix, for why it otherwise churned on every render). That is an
  // async read, so the new identity can land in the gap between a passage's
  // final `timeupdate` and its `ended` event - re-running this effect while
  // `el` is already ended but the `ended` handler (which owns advancing to
  // the next passage) has not run yet. Reproduced here without ever
  // dispatching `ended`: just flip the element's `ended` getter and hand the
  // hook a resolver of a new identity, exactly what a timeupdate-driven
  // re-render does in the app.
  it('does not call play() on an element that has already ended', () => {
    const timeline = buildTimeline([entry(0, 5000), entry(1, 5000)])
    const calls: string[] = []
    HTMLMediaElement.prototype.play = vi.fn(function (this: HTMLMediaElement) {
      calls.push(`play:${this.getAttribute('src')}`)
      return Promise.resolve()
    })

    const resolver = () => (i: number) => `blob:chunk-${i}`
    const { result, rerender } = renderHook(
      ({ resolve }) => useAudiobookPlayer(timeline, resolve),
      { initialProps: { resolve: resolver() } },
    )
    act(() => { usePlayerStore.getState().play() })

    const el = result.current.currentRef.current!
    const endedSrc = el.getAttribute('src')
    calls.length = 0
    // Chrome fires a final timeupdate before `ended`; this is that instant.
    Object.defineProperty(el, 'ended', { value: true, configurable: true })

    // A new resolver identity - what every timeupdate produced before the
    // memoisation fix, and what an async IndexedDB-window shift still
    // produces legitimately even after it.
    act(() => { rerender({ resolve: resolver() }) })

    expect(calls).not.toContain(`play:${endedSrc}`)
  })
})

describe('listening from a later line of the passage already playing', () => {
  it('moves the element, not only the store (click-to-listen snapped back)', () => {
    // A paragraph and the list after it are often ONE passage. Clicking a
    // list item while that passage played moved the highlight there, but
    // nothing seeked the element: the chunk-pointing effect keys on `slot`,
    // which a same-chunk position does not change, so the next timeupdate
    // wrote the real position back and the highlight snapped home.
    //
    // The timeline is built ONCE, outside the render callback. Built inside
    // it, every rerender makes a new `slot` and re-runs the effect anyway,
    // which hides exactly this bug.
    const stable = buildTimeline([entry(0, 10_000), entry(1, 10_000)])
    const { result } = renderHook(() => useAudiobookPlayer(stable))
    const el = result.current.currentRef.current!
    let now = 0
    Object.defineProperty(el, 'currentTime', {
      get: () => now,
      set: (v: number) => {
        now = v
      },
      configurable: true,
    })
    now = 1
    act(() => {
      el.dispatchEvent(new Event('timeupdate'))
    })

    // What useListenFrom does for a click inside the playing passage.
    act(() => {
      usePlayerStore.getState().setPosition(0, 6000)
    })

    expect(el.currentTime).toBeCloseTo(6, 5)
  })
})

describe('pausing, the clock, and leaving', () => {
  const timeline = buildTimeline([entry(0, 1000), entry(1, 1000)])
  const pausedEls = () => vi.mocked(HTMLMediaElement.prototype.pause).mock.contexts

  it('pauses the element when the store pauses', () => {
    const { result } = renderHook(() => useAudiobookPlayer(timeline))
    act(() => { usePlayerStore.getState().play() })
    const el = result.current.currentRef.current!
    vi.mocked(HTMLMediaElement.prototype.pause).mockClear()
    act(() => { usePlayerStore.getState().pause() })
    expect(pausedEls()).toContain(el)
  })

  it('logs play once per press, not once per passage', () => {
    // The play effect re-runs on every passage boundary to start the
    // passage just loaded. Logging each run would multiply player.play by the
    // number of passages in the book.
    const { result } = renderHook(() => useAudiobookPlayer(timeline))
    act(() => { usePlayerStore.getState().play() })
    act(() => { result.current.currentRef.current!.dispatchEvent(new Event('ended')) })
    expect(usePlayerStore.getState().chunkIndex).toBe(1)
    const plays = vi.mocked(clientLog).mock.calls.filter(([e]) => e.event === 'player.play')
    expect(plays).toHaveLength(1)
  })

  it('silences the element and stops the clock when it unmounts', () => {
    // The bar is keyed on its book: opening another one unmounts this
    // player, and anything left playing would talk under the new book.
    const { result, unmount } = renderHook(() => useAudiobookPlayer(timeline))
    act(() => { usePlayerStore.getState().play() })
    const el = result.current.currentRef.current!
    vi.mocked(HTMLMediaElement.prototype.pause).mockClear()
    unmount()
    expect(pausedEls()).toContain(el)
    expect(narrationNowMs()).toBeNull()
  })
})
