import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react'
import { PlayerBar } from '../PlayerBar'
import { VoiceSelector } from '../VoiceSelector'
import { usePlayerStore } from '@/stores/playerStore'
import type { ManifestEntry } from '@/lib/player/manifest'
import { RENDITION_PROGRESS_EVENT, announceRenditionProgress } from '@/lib/player/rendition-events'
import { REFRESH_THROTTLE_MS } from '../PlayerBar'
import { PLAYER_BAR_HEIGHT_VAR } from '@/hooks/usePublishedBarHeight'

/**
 * Chooses a voice the way the Audio Studio does: by writing the store. The
 * player has no voice picker of its own any more; it follows the store.
 */
function chooseVoice(value: string) {
  act(() => {
    usePlayerStore.getState().setVoice(value)
  })
}
async function chooseVoiceLater(value: string) {
  await act(async () => {
    usePlayerStore.getState().setVoice(value)
  })
}

/** Opens the player's card, where the scrubber and the skips live. */
const expand = () => fireEvent.click(screen.getByRole('button', { name: 'Show player controls' }))

const voices = [{ id: 'en_US-ljspeech-medium', name: 'Heart', description: 'warm' }]

const entry = (i: number, ms: number | null): ManifestEntry => ({
  chunkId: `c${i}`, chunkIndex: i, chapterId: 'ch',
  storageKey: ms === null ? null : `k${i}`, durationMs: ms, hasTimings: ms !== null,
  textLength: 100, sentenceOffsets: [], status: ms === null ? 'pending' : 'ready', renditionId: ms === null ? null : `r${i}`,
})

beforeEach(() => {
  HTMLMediaElement.prototype.play = vi.fn().mockResolvedValue(undefined)
  HTMLMediaElement.prototype.pause = vi.fn()
  HTMLMediaElement.prototype.load = vi.fn()
  usePlayerStore.setState({ chunkIndex: 0, offsetMs: 0, isPlaying: false, speed: 1, voiceId: 'en_US-ljspeech-medium' })
})

const entries = [entry(0, 1000), entry(1, 2000)]

describe('PlayerBar', () => {
  it('starts paused and offers Play', () => {
    render(<PlayerBar entries={entries} providerId="kokoro" initialVoiceId="en_US-ljspeech-medium" bookId="b1" initialPosition={{ chunkIndex: 0, offsetMs: 0 }} />)
    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument()
  })

  it('toggles to Pause when playing', () => {
    render(<PlayerBar entries={entries} providerId="kokoro" initialVoiceId="en_US-ljspeech-medium" bookId="b1" initialPosition={{ chunkIndex: 0, offsetMs: 0 }} />)
    fireEvent.click(screen.getByRole('button', { name: 'Play' }))
    expect(screen.getByRole('button', { name: 'Pause' })).toBeInTheDocument()
  })

  it('skips by sentence, across a passage boundary', () => {
    // No sentence offsets: each passage reads as one sentence.
    render(<PlayerBar entries={entries} providerId="kokoro" initialVoiceId="en_US-ljspeech-medium" bookId="b1" initialPosition={{ chunkIndex: 0, offsetMs: 0 }} />)
    expand()
    fireEvent.click(screen.getByRole('button', { name: 'Next sentence' }))
    expect(usePlayerStore.getState().chunkIndex).toBe(1)
    fireEvent.click(screen.getByRole('button', { name: 'Previous sentence' }))
    expect(usePlayerStore.getState().chunkIndex).toBe(0)
  })

  it('offers the scrubber and the speed control', () => {
    render(<PlayerBar entries={entries} providerId="kokoro" initialVoiceId="en_US-ljspeech-medium" bookId="b1" initialPosition={{ chunkIndex: 0, offsetMs: 0 }} />)
    expand()
    expect(screen.getByRole('slider', { name: 'Seek' })).toBeInTheDocument()
    expect(screen.getByLabelText('Playback speed')).toBeInTheDocument()
  })

  it('tells the user when no audio exists yet instead of offering dead controls', () => {
    render(
      <PlayerBar entries={[entry(0, null)]} providerId="kokoro" initialVoiceId="en_US-ljspeech-medium" bookId="b1" initialPosition={{ chunkIndex: 0, offsetMs: 0 }} />,
    )
    expect(screen.getByText(/no audio yet/i)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Play' })).toBeNull()
  })

  it('genuinely associates the label with the select under the default id (SynthesisPanel compatibility)', () => {
    const { container } = render(
      <VoiceSelector voices={voices} value="en_US-ljspeech-medium" onChange={() => {}} providerId="kokoro" />,
    )
    const labelled = screen.getByLabelText('Voice')
    const byId = container.querySelector('#voice')
    expect(byId).not.toBeNull()
    expect(labelled).toBe(byId)
  })
})

describe('PlayerBar voice switching', () => {
  // Renditions are keyed (chunkId, providerId, voiceId): a different voice
  // is a different set of files that may not exist yet, so picking one must
  // refetch the manifest rather than silently keep playing the old voice's
  // audio under the new voice's name.
  // The player's own voice picker is gone: a voice chosen in the Studio must
  // still move the audio, not just the label.
  it('follows a voice chosen in the Studio, refetching that voice’s audio', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ entries: [entry(0, 1000), entry(1, 2000)] }),
    })
    vi.stubGlobal('fetch', fetchMock)
    try {
      render(
        <PlayerBar
          entries={entries} providerId="kokoro" initialVoiceId="en_US-ljspeech-medium"
          bookId="b1" initialPosition={{ chunkIndex: 0, offsetMs: 0 }}
        />,
      )
      await chooseVoiceLater('en_US-kristin-medium')
      const manifestCalls = fetchMock.mock.calls.filter((c) =>
        String(c[0]).startsWith('/api/books/b1/manifest'),
      )
      expect(manifestCalls).toHaveLength(1)
      expect(String(manifestCalls[0][0])).toBe('/api/books/b1/manifest?voice=en_US-kristin-medium')
      expect(usePlayerStore.getState().voiceId).toBe('en_US-kristin-medium')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('degrades to the "no audio yet" state when the chosen voice has nothing generated', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ entries: [entry(0, null), entry(1, null)] }),
    })
    vi.stubGlobal('fetch', fetchMock)
    try {
      render(
        <PlayerBar
          entries={entries} providerId="kokoro" initialVoiceId="en_US-ljspeech-medium"
          bookId="b1" initialPosition={{ chunkIndex: 0, offsetMs: 0 }}
        />,
      )
      expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument()
      await chooseVoiceLater('en_US-kristin-medium')
      expect(screen.getByText(/no audio yet/i)).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Play' })).toBeNull()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('reverts the store when the voice refetch fails, so the UI never claims a voice it is not playing', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 500, json: async () => ({}) })
    vi.stubGlobal('fetch', fetchMock)
    try {
      render(
        <PlayerBar
          entries={entries} providerId="kokoro" initialVoiceId="en_US-ljspeech-medium"
          bookId="b1" initialPosition={{ chunkIndex: 0, offsetMs: 0 }}
        />,
      )
      chooseVoice('en_US-kristin-medium')
      // Optimistic: the store reflects the pick immediately, before the
      // refetch has had a chance to fail.
      expect(usePlayerStore.getState().voiceId).toBe('en_US-kristin-medium')

      await waitFor(() => {
        expect(usePlayerStore.getState().voiceId).toBe('en_US-ljspeech-medium')
      })
      // Still playable: the failed switch left the original voice's audio
      // in place rather than tearing the player down.
      expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('plays again when the voice is switched back to one with audio', async () => {
    // FINDING 2: a successful refetch for a voice with nothing generated
    // used to early-return the whole "no audio yet" panel in place of the
    // normal controls - which removed the voice selector along with the
    // play button, leaving no way back to a voice that does have audio
    // short of a page reload. The selector must survive that state and
    // stay usable.
    // Dispatched on URL, not on call order. Changing the voice also PUTs it
    // to /voice so the server renders this book in it next time, and an
    // order-based mock hands that PUT the manifest the refetch was waiting
    // for - which silently inverts what this test is asserting.
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).includes('/voice')) return { ok: true, json: async () => ({ ok: true }) }
      const voice = new URL(String(url), 'http://x').searchParams.get('voice')
      return {
        ok: true,
        json: async () => ({
          entries: voice === 'en_US-ljspeech-medium' ? [entry(0, 1000), entry(1, 2000)] : [entry(0, null), entry(1, null)],
        }),
      }
    })
    vi.stubGlobal('fetch', fetchMock)
    try {
      render(
        <PlayerBar
          entries={entries} providerId="kokoro" initialVoiceId="en_US-ljspeech-medium"
          bookId="b1" initialPosition={{ chunkIndex: 0, offsetMs: 0 }}
        />,
      )
      await chooseVoiceLater('en_US-kristin-medium')
      expect(screen.getByText(/no audio yet/i)).toBeInTheDocument()

      // The whole point: the selector is still there, still labelled, and
      // still lets the listener pick a voice that does have audio.
      await chooseVoiceLater('en_US-ljspeech-medium')
      expect(screen.queryByText(/no audio yet/i)).toBeNull()
      expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('rejects a network error the same way as a non-ok response', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error('network down'))
    vi.stubGlobal('fetch', fetchMock)
    try {
      render(
        <PlayerBar
          entries={entries} providerId="kokoro" initialVoiceId="en_US-ljspeech-medium"
          bookId="b1" initialPosition={{ chunkIndex: 0, offsetMs: 0 }}
        />,
      )
      chooseVoice('en_US-kristin-medium')
      await waitFor(() => {
        expect(usePlayerStore.getState().voiceId).toBe('en_US-ljspeech-medium')
      })
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('PlayerBar following the store’s voice', () => {
  // Every bar reads one store. Opening /try with book A loaded mounted the
  // sample's bar beside A's, each followed the other's voice, and A ended
  // up saved on the server under the sample's voice - its audio "gone".
  // A bar follows a voice change only for the book the store is carrying,
  // and the sample's (ephemeral) bar never does.
  it('ignores a voice change that belongs to another book, and the sample never follows', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 404, json: async () => ({}) })
    vi.stubGlobal('fetch', fetchMock)
    try {
      usePlayerStore.setState({ book: { bookId: 'a' } as never })
      render(
        <>
          <PlayerBar entries={entries} providerId="kokoro" initialVoiceId="en_US-ljspeech-medium" bookId="b1" initialPosition={{ chunkIndex: 0, offsetMs: 0 }} />
          <PlayerBar entries={entries} providerId="kokoro" initialVoiceId="sample" bookId="sample" ephemeral initialPosition={{ chunkIndex: 0, offsetMs: 0 }} />
        </>,
      )
      await chooseVoiceLater('en_US-kristin-medium')
      expect(fetchMock.mock.calls.filter((c) => String(c[0]).includes('/manifest'))).toHaveLength(0)
      expect(fetchMock.mock.calls.filter((c) => String(c[0]).includes('/voice'))).toHaveLength(0)
      expect(usePlayerStore.getState().voiceId).toBe('en_US-kristin-medium')
    } finally {
      usePlayerStore.setState({ book: null })
      vi.unstubAllGlobals()
    }
  })
})

describe('PlayerBar voice switching while playing', () => {
  // BUG REPRO. setVoice zeroes offsetMs at click time for a documented
  // reason: a different voice is a different recording of a different
  // length, so the old offset points somewhere meaningless in it. But
  // liveEntries - and therefore the timeline, the slot and the element - only
  // change hundreds of milliseconds later, when the manifest fetch resolves.
  // In that window the still-playing OLD element goes on firing timeupdate
  // and puts the old offset straight back, so when the new voice's entries
  // finally land the chunk-pointing effect seeks the NEW recording to the
  // OLD one's position - clamped to the new chunk's end if it is shorter,
  // which makes the chunk fire `ended` immediately and skip. Paused this
  // works correctly, which is why every existing test passes.

  // The old voice's element has to be reachable to fire a real `timeupdate`
  // at it: the hook creates both elements with `new Audio()` and never
  // renders them, so there is no other handle on them. A direct setOffset
  // call would stand in for the same thing, but only a real event proves
  // that the hook's own stale-timeupdate guard does NOT already cover this
  // case (it cannot: during this window the store's chunk and the element's
  // src still agree - it is the VOICE that has changed, not the chunk).
  const withCapturedAudio = <T,>(run: (created: HTMLAudioElement[]) => T): T => {
    const created: HTMLAudioElement[] = []
    const RealAudio = globalThis.Audio
    class CapturingAudio extends RealAudio {
      constructor(src?: string) {
        super(src)
        created.push(this as unknown as HTMLAudioElement)
      }
    }
    vi.stubGlobal('Audio', CapturingAudio)
    return run(created)
  }

  it('re-zeroes the offset when the new voice’s entries land, not only at click time', async () => {
    let resolveManifest: (value: unknown) => void = () => {}
    const fetchMock = vi.fn((url: unknown) =>
      String(url).startsWith('/api/books/b1/manifest')
        ? new Promise((resolve) => { resolveManifest = resolve })
        : Promise.resolve({ ok: true, json: async () => ({}) }),
    )
    vi.stubGlobal('fetch', fetchMock)
    try {
      await withCapturedAudio(async (created) => {
        // Chunk 1 is 26.2s under the old voice and only 21s under the new one.
        render(
          <PlayerBar
            entries={[entry(0, 27000), entry(1, 26200)]} providerId="kokoro"
            initialVoiceId="en_US-ljspeech-medium" bookId="b1"
            initialPosition={{ chunkIndex: 1, offsetMs: 24000 }}
          />,
        )
        act(() => { usePlayerStore.getState().play() })
        // Found by what it is playing, not by creation order: resuming at
        // chunk 1 promotes the element that already preloaded chunk 1 rather
        // than re-pointing the first one, so the pair may be either way round.
        const playing = created.find((el) => el.getAttribute('src') === '/api/audio/k1?v=r1')!
        expect(playing).toBeDefined()

        chooseVoice('en_US-kristin-medium')
        // setVoice did its job at click time...
        expect(usePlayerStore.getState().offsetMs).toBe(0)

        // ...and then the old voice's element, still loaded and still
        // playing, reports where IT is and puts the offset back.
        Object.defineProperty(playing, 'currentTime', {
          value: 24, configurable: true, writable: true,
        })
        act(() => { playing.dispatchEvent(new Event('timeupdate')) })
        expect(usePlayerStore.getState().offsetMs).toBe(24000)

        await act(async () => {
          resolveManifest({
            ok: true,
            json: async () => ({
              entries: [
                { ...entry(0, 22000), storageKey: 'v0', renditionId: 'rv0' },
                { ...entry(1, 21000), storageKey: 'v1', renditionId: 'rv1' },
              ],
            }),
          })
        })

        // Same chunk, start of it - not 24s into a 21s recording.
        expect(usePlayerStore.getState().chunkIndex).toBe(1)
        expect(usePlayerStore.getState().offsetMs).toBe(0)
        expect(playing.getAttribute('src')).toBe('/api/audio/v1?v=rv1')
        expect(playing.currentTime).toBe(0)
      })
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('PlayerBar position persistence', () => {
  it('resumes from the saved position instead of the start', () => {
    render(
      <PlayerBar
        entries={entries} providerId="kokoro" initialVoiceId="en_US-ljspeech-medium"
        bookId="b1" initialPosition={{ chunkIndex: 1, offsetMs: 500 }}
      />,
    )
    expect(usePlayerStore.getState().chunkIndex).toBe(1)
    expect(usePlayerStore.getState().offsetMs).toBe(500)
  })

  it('saves the position, but not once per timeupdate', async () => {
    // Two failure modes, both pinned here: saving on every offset change
    // would be ~4 writes a second per listener, and saving never at all
    // would lose the resume point entirely. Removing the throttle fails the
    // upper bound; removing the save fails the lower one.
    //
    // Real time has to actually advance between the 20 updates for that to
    // mean anything - firing all 20 back-to-back with the clock frozen
    // would legitimately produce zero saves under a correct throttle (every
    // update is "too soon"), which used to pass anyway only because seeding
    // the position on mount raced the throttle and produced a stray save of
    // its own (see "does not wipe a saved position..." below). Fake timers
    // simulate the ~4/second real cadence of `timeupdate` (250ms apart) so
    // the throttle has 5 real seconds to actually let one through.
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) })
    vi.stubGlobal('fetch', fetchMock)
    vi.useFakeTimers()
    try {
      render(
        <PlayerBar
          entries={entries} providerId="kokoro" initialVoiceId="en_US-ljspeech-medium"
          bookId="b1" initialPosition={{ chunkIndex: 0, offsetMs: 0 }}
        />,
      )
      for (let i = 0; i < 20; i += 1) {
        act(() => { vi.advanceTimersByTime(250) })
        act(() => { usePlayerStore.getState().setOffset(i * 250) })
      }
      const puts = fetchMock.mock.calls.filter(
        (c) => (c[1] as RequestInit)?.method === 'PUT',
      )
      expect(puts.length).toBeGreaterThanOrEqual(1)
      expect(puts.length).toBeLessThan(20)
      expect(String(puts[0][0])).toBe('/api/books/b1/position')
    } finally {
      vi.unstubAllGlobals()
      vi.useRealTimers()
    }
  })

  it('does not wipe a saved position with a mount-time PUT of {chunkIndex:0, offsetMs:0}', () => {
    // FINDING 1 (critical, data loss): lastSaved used to start at 0, so the
    // periodic save effect's first-ever run treated "any amount of time
    // since 1970" as past the throttle and saved immediately - and it could
    // do so before the useLayoutEffect seed a few lines up had applied
    // initialPosition, closing over the pre-seed store values instead.
    // Every other persistence test in this file happens to pass
    // initialPosition {0,0}, which is indistinguishable from that bug's
    // output - this is the one non-zero fixture that actually catches it.
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) })
    vi.stubGlobal('fetch', fetchMock)
    try {
      render(
        <PlayerBar
          entries={entries} providerId="kokoro" initialVoiceId="en_US-ljspeech-medium"
          bookId="b1" initialPosition={{ chunkIndex: 1, offsetMs: 1500 }}
        />,
      )
      const puts = fetchMock.mock.calls.filter(
        (c) => (c[1] as RequestInit)?.method === 'PUT',
      )
      const wipedPosition = puts.some((c) => {
        const body = JSON.parse(String((c[1] as RequestInit).body))
        return body.chunkIndex === 0 && body.offsetMs === 0
      })
      expect(wipedPosition).toBe(false)
      // The seed itself must have taken - the bug is specifically that a
      // premature save can fire with the *pre-seed* values, not that
      // seeding fails outright.
      expect(usePlayerStore.getState().chunkIndex).toBe(1)
      expect(usePlayerStore.getState().offsetMs).toBe(1500)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('flushes the position immediately on pause, even inside the throttle window', () => {
    // The periodic save only fires on a timer; offsetMs stops changing the
    // instant playback pauses, so without an explicit flush the last few
    // seconds before a plain pause (no tab-hide, so no sendBeacon either)
    // would never reach the server.
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) })
    vi.stubGlobal('fetch', fetchMock)
    try {
      render(
        <PlayerBar
          entries={entries} providerId="kokoro" initialVoiceId="en_US-ljspeech-medium"
          bookId="b1" initialPosition={{ chunkIndex: 0, offsetMs: 0 }}
        />,
      )
      act(() => { usePlayerStore.getState().play() })
      act(() => { usePlayerStore.getState().setOffset(1234) })
      act(() => { usePlayerStore.getState().pause() })

      const puts = fetchMock.mock.calls.filter(
        (c) => (c[1] as RequestInit)?.method === 'PUT',
      )
      expect(puts.length).toBeGreaterThanOrEqual(1)
      const lastBody = JSON.parse(String((puts[puts.length - 1][1] as RequestInit).body))
      // The position. The body also carries the shelf hint, which is not
      // what this test is about.
      expect(lastBody).toMatchObject({ chunkIndex: 0, offsetMs: 1234 })
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('PlayerBar picking up audio generated while the page is open', () => {
  // The user's real starting state: a freshly ingested book has one chunk
  // generated and the rest not. Before this, pressing Generate and pressing
  // Play meant hearing chunk 0 and then silence, because the timeline was
  // seeded once at page load and never looked again.
  const partial = [entry(0, 1000), entry(1, null), entry(2, null)]

  function renderPartial() {
    return render(
      <PlayerBar
        entries={partial}
        providerId="kokoro"
        initialVoiceId="en_US-ljspeech-medium"
        bookId="b1"
        initialPosition={{ chunkIndex: 0, offsetMs: 0 }}
      />,
    )
  }

  function announce(bookId = 'b1') {
    act(() => {
      window.dispatchEvent(
        new CustomEvent(RENDITION_PROGRESS_EVENT, { detail: { bookId } }),
      )
    })
  }

  it('refetches the manifest and reveals chunks generated after page load', async () => {
    const generated = [entry(0, 1000), entry(1, 2000), entry(2, 3000)]
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ entries: generated }),
    })
    vi.stubGlobal('fetch', fetchMock)
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      renderPartial()
      expand()
      // Chunks 1 and 2 have no audio, so Next sentence has nowhere to go and
      // the listener is stuck on chunk 0 - the exact dead end this fixes.
      // (The scrubber's `max` is no help here: buildTimeline gives an
      // ungenerated slot an ESTIMATED width from its text length rather than
      // zero, so the bar is already full-length before any audio exists.)
      fireEvent.click(screen.getByRole('button', { name: /^Next sentence/ }))
      expect(usePlayerStore.getState().chunkIndex).toBe(0)

      announce()
      await act(async () => {
        await vi.advanceTimersByTimeAsync(REFRESH_THROTTLE_MS + 1)
      })

      // Now that the manifest has caught up, the audio generated behind the
      // player is reachable.
      await waitFor(() => {
        fireEvent.click(screen.getByRole('button', { name: /^Next sentence/ }))
        expect(usePlayerStore.getState().chunkIndex).toBe(1)
      })
      const manifestCalls = fetchMock.mock.calls.filter((c) =>
        String(c[0]).includes('/manifest'),
      )
      expect(manifestCalls).toHaveLength(1)
      expect(String(manifestCalls[0][0])).toContain('voice=en_US-ljspeech-medium')
    } finally {
      vi.useRealTimers()
      vi.unstubAllGlobals()
    }
  })

  it('coalesces a burst of progress events into a leading refetch and one trailing', async () => {
    // 448 chunks emit 448 events. Refetching a 448-entry manifest on each is
    // hundreds of round trips against the same Pi that is serving the audio.
    // The first runs at once (see createRefreshThrottle); the other 49 share
    // one at the end of the window.
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ entries: partial }),
    })
    vi.stubGlobal('fetch', fetchMock)
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      renderPartial()
      for (let i = 0; i < 50; i += 1) announce()
      await act(async () => {
        await vi.advanceTimersByTimeAsync(REFRESH_THROTTLE_MS + 1)
      })
      expect(
        fetchMock.mock.calls.filter((c) => String(c[0]).includes('/manifest')),
      ).toHaveLength(2)
    } finally {
      vi.useRealTimers()
      vi.unstubAllGlobals()
    }
  })

  it('ignores progress announced for a different book', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ entries: partial }),
    })
    vi.stubGlobal('fetch', fetchMock)
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      renderPartial()
      announce('some-other-book')
      await act(async () => {
        await vi.advanceTimersByTimeAsync(REFRESH_THROTTLE_MS + 1)
      })
      expect(
        fetchMock.mock.calls.filter((c) => String(c[0]).includes('/manifest')),
      ).toHaveLength(0)
    } finally {
      vi.useRealTimers()
      vi.unstubAllGlobals()
    }
  })

  it('drops deleted audio at once, even when every chunk had audio', async () => {
    // Regression: "Delete all audio" on a fully generated book left the
    // player, the progress strip and the studio counts showing the deleted
    // audio until a reload. The only refresh path skipped a complete
    // timeline, and otherwise waited out the 10 s throttle.
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ entries: [entry(0, null), entry(1, null)] }),
    })
    vi.stubGlobal('fetch', fetchMock)
    try {
      render(
        <PlayerBar
          entries={entries}
          providerId="kokoro"
          initialVoiceId="en_US-ljspeech-medium"
          bookId="b1"
          initialPosition={{ chunkIndex: 0, offsetMs: 0 }}
        />,
      )
      act(() => announceRenditionProgress('b1', { removed: true }))
      // No timers advanced: it must not wait for the throttle.
      expect(await screen.findByText(/no audio yet/i)).toBeInTheDocument()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('stops refetching once every chunk has audio', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ entries }),
    })
    vi.stubGlobal('fetch', fetchMock)
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      // `entries` is fully generated, so there is nothing a refetch could add.
      render(
        <PlayerBar
          entries={entries}
          providerId="kokoro"
          initialVoiceId="en_US-ljspeech-medium"
          bookId="b1"
          initialPosition={{ chunkIndex: 0, offsetMs: 0 }}
        />,
      )
      announce()
      await act(async () => {
        await vi.advanceTimersByTimeAsync(REFRESH_THROTTLE_MS + 1)
      })
      expect(
        fetchMock.mock.calls.filter((c) => String(c[0]).includes('/manifest')),
      ).toHaveLength(0)
    } finally {
      vi.useRealTimers()
      vi.unstubAllGlobals()
    }
  })

  it('does not move the listener when new audio appears', async () => {
    // A refresh mid-chapter must not become a seek: the listener is somewhere
    // specific and the manifest has nothing to say about that.
    const generated = [entry(0, 1000), entry(1, 2000), entry(2, 3000)]
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ entries: generated }),
    })
    vi.stubGlobal('fetch', fetchMock)
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      renderPartial()
      expand()
      act(() => {
        usePlayerStore.getState().setPosition(0, 640)
      })
      announce()
      await act(async () => {
        await vi.advanceTimersByTimeAsync(REFRESH_THROTTLE_MS + 1)
      })
      await waitFor(() => {
        // 1000 + 2000 + 3000 real durations, replacing the text-length
        // estimates the ungenerated slots carried.
        expect(screen.getByRole('slider', { name: 'Seek' })).toHaveAttribute('max', '6000')
      })
      expect(usePlayerStore.getState().chunkIndex).toBe(0)
      expect(usePlayerStore.getState().offsetMs).toBe(640)
    } finally {
      vi.useRealTimers()
      vi.unstubAllGlobals()
    }
  })
})

describe('PlayerBar position beacon and the shared store', () => {
  // visibilitychange fires in BOTH directions. Saving on the way back in is
  // at best redundant, and at worst races the seeding effect on a slow route
  // change - carrying the previous book's position under this book's id.
  function renderBar(initial = { chunkIndex: 0, offsetMs: 0 }) {
    return render(
      <PlayerBar
        entries={entries}
        providerId="kokoro"
        initialVoiceId="en_US-ljspeech-medium"
        bookId="b1"
        initialPosition={initial}
      />,
    )
  }

  function setVisibility(state: 'hidden' | 'visible') {
    Object.defineProperty(document, 'visibilityState', {
      value: state,
      configurable: true,
    })
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
  }

  // lib/log/client.ts flushes its own queue on visibilitychange through the
  // same sendBeacon, so the position save has to be picked out by URL rather
  // than by counting every beacon the page sends.
  const positionBeacons = (beacon: { mock: { calls: unknown[][] } }) =>
    beacon.mock.calls.filter((c) => String(c[0]).includes('/position'))

  it('does not beacon the position when the tab becomes visible', () => {
    const beacon = vi.fn(() => true)
    vi.stubGlobal('navigator', { ...navigator, sendBeacon: beacon })
    try {
      renderBar()
      setVisibility('visible')
      expect(positionBeacons(beacon)).toHaveLength(0)
    } finally {
      vi.unstubAllGlobals()
      setVisibility('visible')
    }
  })

  // Regression: a second browser (or a window behind another) holds the place
  // it opened at. Beaconing it when the window was hidden wrote that old
  // place over whatever the other device had saved since.
  it('does not beacon a place it only opened at', () => {
    const beacon = vi.fn(() => true)
    vi.stubGlobal('navigator', { ...navigator, sendBeacon: beacon })
    try {
      renderBar()
      setVisibility('hidden')
      expect(positionBeacons(beacon)).toHaveLength(0)
    } finally {
      vi.unstubAllGlobals()
      setVisibility('visible')
    }
  })

  it('beacons the position when the tab is hidden', () => {
    const beacon = vi.fn(() => true)
    vi.stubGlobal('navigator', { ...navigator, sendBeacon: beacon })
    try {
      renderBar()
      act(() => {
        usePlayerStore.setState({ chunkIndex: 5, offsetMs: 1200 })
      })
      setVisibility('hidden')
      const saves = positionBeacons(beacon)
      expect(saves).toHaveLength(1)
      expect(String(saves[0][0])).toContain('/api/books/b1/position')
    } finally {
      vi.unstubAllGlobals()
      setVisibility('visible')
    }
  })

  it('does not inherit isPlaying from the book you just left', () => {
    // usePlayerStore is a module singleton that is never torn down, so
    // client-navigating away from a playing book used to leave isPlaying
    // true - and the next book started narrating by itself the moment its
    // seed landed.
    act(() => {
      usePlayerStore.setState({ isPlaying: true, chunkIndex: 300, offsetMs: 90_000 })
    })
    renderBar({ chunkIndex: 0, offsetMs: 0 })
    expect(usePlayerStore.getState().isPlaying).toBe(false)
    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument()
  })

  // Regression (moved here from SampleReader's test when its deferred
  // transport went): the revealed bar published a height of 0px, so the
  // page kept zero bottom padding and its footer sat under the floating
  // bar. usePublishedBarHeight ran once while the bar was held back, found
  // no element, published 0px and returned - and a ref changing does not
  // re-run an effect. GlobalPlayer still hides and reveals the bar.
  it('republishes its height when it is revealed', () => {
    const props = { entries, providerId: 'kokoro', initialVoiceId: 'en_US-ljspeech-medium', bookId: 'b1', initialPosition: { chunkIndex: 0, offsetMs: 0 } }
    const { rerender } = render(<PlayerBar {...props} revealed={false} />)
    const published = () => document.documentElement.style.getPropertyValue(PLAYER_BAR_HEIGHT_VAR)
    expect(published()).toBe('0px')

    rerender(<PlayerBar {...props} revealed />)
    expect(published()).not.toBe('0px')
  })
})
