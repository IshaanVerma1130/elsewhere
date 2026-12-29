import 'fake-indexeddb/auto'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react'
import { SynthesisPanel } from '../SynthesisPanel'
import { RENDITION_PROGRESS_EVENT } from '@/lib/player/rendition-events'
import { useSynthesisStore } from '@/stores/synthesisStore'
import { LocalAudioProvider } from '@/components/player/LocalAudio'
import { TestBook, carryBook } from '@/components/player/__tests__/TestBook'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
import type { ManifestEntry } from '@/lib/player/manifest'
import { usePlayerStore } from '@/stores/playerStore'
import { openAudioStore } from '@/lib/audio/browser-store'
import * as runController from '@/lib/synthesis/run-controller'
import { useRunStore } from '@/stores/runStore'

// The Kokoro panel dynamically imports the real adapter, which reaches
// import('kokoro-js') and tries to fetch a 92MB model - fatal inside jsdom.
// A fake with the same shape lets the UI tests exercise the download-visible
// and voice-catalogue behaviour without ever touching the real loader, which
// is covered by manual verification instead.
// How long the fake model "download" takes. Most tests want it brief; the
// stop-during-download test raises it so that a panel which failed to pass the
// abort signal through would still be waiting when the assertion runs - which
// is the only way that test can tell an instant stop from a deferred one.
const kokoroMock = vi.hoisted(() => ({ loadDelayMs: 50 }))

vi.mock('@/lib/adapters/tts/kokoro', () => {
  const aborted = () => Object.assign(new Error('aborted'), { name: 'AbortError' })
  return {
    KokoroTtsProvider: vi.fn().mockImplementation(() => ({
      id: 'kokoro',
      runsIn: 'browser',
      canPersist: true,
      limits: { maxChars: 4500, rpm: null },
      voices: async () => [],
      // Mirrors the real provider's contract: the download itself cannot be
      // cancelled, but an aborted signal stops the caller waiting on it.
      load: async (onProgress?: (fraction: number) => void, signal?: AbortSignal) => {
        onProgress?.(0.5)
        if (signal?.aborted) throw aborted()
        // A real gap (rather than a same-tick resolve) so the intermediate
        // "preparing" render has a chance to commit and be observed before
        // this promise settles and the panel clears modelProgress again.
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(resolve, kokoroMock.loadDelayMs)
          signal?.addEventListener(
            'abort',
            () => {
              clearTimeout(timer)
              reject(aborted())
            },
            { once: true },
          )
        })
        return {}
      },
      synthesize: async () => ({ pcm: new Int16Array(2400), sampleRate: 24000 }),
    })),
  }
})

// The browser deployment's voices are Piper's now, so a run builds a
// PiperTtsProvider: the same fake as Kokoro's above, with Piper's
// load(voiceId, onProgress, signal) signature.
vi.mock('@/lib/adapters/tts/piper', () => {
  const aborted = () => Object.assign(new Error('aborted'), { name: 'AbortError' })
  return {
    PiperTtsProvider: vi.fn().mockImplementation(() => ({
      id: 'piper',
      runsIn: 'browser',
      canPersist: true,
      limits: { maxChars: 4500, rpm: null },
      voices: async () => [],
      load: async (_voiceId: string, onProgress?: (fraction: number) => void, signal?: AbortSignal) => {
        onProgress?.(0.5)
        if (signal?.aborted) throw aborted()
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(resolve, kokoroMock.loadDelayMs)
          signal?.addEventListener(
            'abort',
            () => {
              clearTimeout(timer)
              reject(aborted())
            },
            { once: true },
          )
        })
        return {}
      },
      synthesize: async () => ({ pcm: new Int16Array(2205), sampleRate: 22050 }),
      dispose: () => {},
    })),
  }
})

// These tests are about the panel, so a run is one request per passage with no
// audio store behind it. A test that mounts a real store gets the real runner.
const fakeStore = vi.hoisted(() => ({ deviceId: async () => 'dev-1' }))
vi.mock('@/lib/synthesis/run-controller', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/synthesis/run-controller')>()
  return {
    ...actual,
    start: (request: import('@/lib/synthesis/run-controller').RunRequest) =>
      actual.start({ ...request, local: { ...request.local, store: request.local.store ?? (fakeStore as never) } }),
  }
})
vi.mock('@/lib/synthesis/browser-runner', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/synthesis/browser-runner')>()
  type Options = Parameters<typeof actual.synthesizeBookInBrowser>[0]
  const walk = async ({ chunkIds, voiceId, onEvent, signal }: Options) => {
    let [done, made, failures] = [0, 0, 0]
    for (const id of chunkIds) {
      if (signal?.aborted) return onEvent({ type: 'aborted' })
      const res = await fetch(`/api/chunks/${id}/prepare`, { method: 'POST', body: JSON.stringify({ voiceId }), signal }).catch(() => null)
      if (signal?.aborted && !res) return onEvent({ type: 'aborted' })
      if (res?.status === 429) return onEvent({ type: 'quota' })
      const body = await res?.json()
      if (!res?.ok) {
        onEvent({ type: 'error', message: body?.error ?? 'failed' })
        failures += 1
        if (failures >= 5) return onEvent({ type: 'stalled', failures })
        continue
      }
      failures = 0
      done += 1
      if (!body.cached) made += 1
      onEvent({ type: 'progress', done, total: chunkIds.length, made })
    }
    onEvent({ type: signal?.aborted ? 'aborted' : 'done' })
  }
  return {
    ...actual,
    synthesizeBookInBrowser: (opts: Options) => ((opts.local.store as unknown) === fakeStore ? walk(opts) : actual.synthesizeBookInBrowser(opts)),
  }
})

const progress = { total: 3, ready: 0, failed: 0, status: 'ready' }

/**
 * The chunk-work calls only.
 *
 * Choosing a voice also PUTs it to /voice, so the book is rendered in that
 * voice next time. Counting raw fetch calls sweeps that in and makes these
 * assertions about the panel's bookkeeping rather than its work.
 *
 * Also excludes the audition button's own `HEAD /voices/<provider>/<id>.mp3`
 * probe, which fires on mount independently of any chunk work - it is only
 * dropped by the `/voice` substring match by coincidence, since both URLs
 * contain "voice". Eight tests in this file assert an exact chunkCalls()
 * count or length and would misfire off-by-one if that probe leaked in.
 *
 * Task 16A adds three more fetches with the same property - real, but not
 * chunk work, and fired independently of any run: useAudioPresence's own
 * `GET .../renditions` (book-level, plural - never a chunk's own singular
 * `.../rendition`), and refreshStorage's `GET /api/storage` and the
 * reservation `POST .../reservation` beginRun issues before a cloud run.
 */
const chunkCalls = () =>
  (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls.filter((c) => {
    const url = String(c[0])
    return (
      !url.includes('/voice') &&
      !url.includes('/renditions') &&
      !url.includes('/storage') &&
      !url.includes('/reservation')
    )
  })

beforeEach(() => {
  // jsdom 25 implements neither. The studio is a Sheet, which calls them
  // from an effect, so without these it throws the moment it opens.
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open')
  }
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => ({
      ok: true,
      status: 200,
      // The book's renditions read answers "no audio anywhere yet", as the
      // server does for a new book, so the Studio settles on Set up.
      json: async () =>
        String(url).includes('/renditions')
          ? { home: null, deviceId: null, deviceLabel: null, reservation: null, renditions: [] }
          : { cached: false, durationMs: 100 },
    })),
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
  // The run belongs to the run controller, not the panel, so it outlives
  // the test that started it - let it go, or the next test finds it still
  // going (some of these fakes never answer, so it may never end).
  runController.resetForTests()
  // The voice a test picked is the player's, which outlives the panel too.
  usePlayerStore.setState(usePlayerStore.getInitialState(), true)
})

describe('SynthesisPanel', () => {
  it('shows how much of the book already has audio', () => {
    render(
      <SynthesisPanel
        bookId="b1" userId="u1"
        chunkIds={['a', 'b', 'c']}
        initialProgress={{ ...progress, ready: 1 }}
        providerId="kokoro"
      />,
    )
    expect(screen.getByText(/1 of 3/i)).toBeDefined()
  })

  it('generates audio for every chunk when started', async () => {
    render(
      <SynthesisPanel
        bookId="b1" userId="u1"
        chunkIds={['a', 'b', 'c']}
        initialProgress={progress}
        providerId="kokoro"
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /generate/i }))
    // chunkCalls(), not raw fetch calls: the audition button's own HEAD
    // probe for a clip fires on mount and is not chunk work.
    await waitFor(() => expect(chunkCalls()).toHaveLength(3))
    await waitFor(() => expect(screen.getByText(/3 of 3/i)).toBeDefined())
  })

  it('sends the selected voice', async () => {
    render(
      <SynthesisPanel bookId="b1" userId="u1" chunkIds={['a']} initialProgress={progress} providerId="kokoro" />,
    )
    act(() => useSynthesisStore.getState().handle!.openStudio())
    fireEvent.click(await screen.findByRole('button', { name: /more voices/i }))
    fireEvent.click(screen.getByRole('radio', { name: /^Alba/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Start' }))
    await waitFor(() => expect(chunkCalls().length).toBe(1))
    expect(JSON.parse(chunkCalls()[0][1].body).voiceId).toBe('en_GB-alba-medium')
  })

  it('explains a quota stop without calling it an error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, status: 429, json: async () => ({ error: 'slow down' }) })),
    )
    render(
      <SynthesisPanel bookId="b1" userId="u1" chunkIds={['a']} initialProgress={progress} providerId="kokoro" />,
    )
    fireEvent.click(screen.getByRole('button', { name: /generate/i }))
    await waitFor(() => expect(screen.getByText(/asked for a pause/i)).toBeDefined())
  })

  // Pins finding 7 of the whole-phase review: Progress.status was declared,
  // threaded through the page, and rendered nowhere - so a returning user
  // whose book was parked on quota saw no explanation at all. Verified this
  // test fails (no quota text on the page) when the quota state's initial
  // value in SynthesisPanel.tsx is reverted to a bare `false`.
  it('explains a book parked on quota by a previous run, before anything is pressed', () => {
    render(
      <SynthesisPanel
        bookId="b1" userId="u1"
        chunkIds={['a', 'b', 'c']}
        initialProgress={{ ...progress, ready: 2, status: 'quota_exhausted' }}
        providerId="kokoro"
      />,
    )
    expect(screen.getByText(/asked for a pause/i)).toBeDefined()
  })

  it('says nothing about quota for a book that is not parked', () => {
    render(
      <SynthesisPanel bookId="b1" userId="u1" chunkIds={['a']} initialProgress={progress} providerId="kokoro" />,
    )
    expect(screen.queryByText(/asked for a pause/i)).toBeNull()
  })

  it('folds the strip away once every passage has audio', () => {
    // It used to stay: "1105 of 1105 passages have audio", a Generate that
    // had nothing to do, and a voice-model download offer, with the margin
    // rail drawn over it all.
    const strip = () => screen.getByText(/passages have audio/).closest('[inert]')
    const { unmount } = render(
      <SynthesisPanel bookId="b1" userId="u1" chunkIds={['a', 'b']} initialProgress={{ ...progress, total: 2, ready: 1 }} providerId="kokoro" />,
    )
    expect(strip()).toBeNull()
    unmount()
    render(
      <SynthesisPanel bookId="b1" userId="u1" chunkIds={['a', 'b']} initialProgress={{ ...progress, total: 2, ready: 2 }} providerId="kokoro" />,
    )
    expect(strip()).not.toBeNull()
  })

  it('keeps the voice fixed while audio is being made', async () => {
    render(
      <SynthesisPanel bookId="b1" userId="u1" chunkIds={['a']} initialProgress={progress} providerId="kokoro" />,
    )
    const button = screen.getByRole('button', { name: /generate/i })
    fireEvent.click(button)
    act(() => useSynthesisStore.getState().handle!.openStudio())
    fireEvent.click(screen.getByRole('button', { name: 'More options' }))
    expect(screen.getByText('Stop making audio to change the voice.')).toBeInTheDocument()
    expect(screen.queryByRole('radiogroup', { name: /choose a voice/i })).toBeNull()
    await waitFor(() => expect(screen.getByText('1 of 1 passages have audio')).toBeDefined())
  })

  it('says nothing to generate for an empty book', () => {
    render(
      <SynthesisPanel
        bookId="b1" userId="u1"
        chunkIds={[]}
        initialProgress={{ ...progress, total: 0 }}
        providerId="kokoro"
      />,
    )
    expect(screen.getByRole('button', { name: /generate/i })).toHaveProperty(
      'disabled',
      true,
    )
  })

  it('explains an early stop after several segments fail in a row', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: false,
        status: 500,
        json: async () => ({ error: 'Synthesis failed. Please try again.' }),
      })),
    )
    render(
      <SynthesisPanel
        bookId="b1" userId="u1"
        chunkIds={['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']}
        initialProgress={{ ...progress, total: 8 }}
        providerId="kokoro"
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /generate/i }))

    await waitFor(() => expect(screen.getByText(/stopped early/i)).toBeDefined())
    // The loop gave up rather than burning the remaining segments.
    // chunkCalls(), not raw fetch calls: the audition button's own HEAD
    // probe for a clip fires on mount and is not chunk work.
    expect(chunkCalls()).toHaveLength(5)
    // Non-alarming and resumable, not a dead end.
    expect(screen.getByText(/then press continue making/i)).toBeDefined()
    expect(screen.getByRole('button', { name: /generate/i })).toHaveProperty(
      'disabled',
      false,
    )
  })

  // Regression for the "448 of 448 and climbing" bug: the runner reports
  // `done` as an absolute count over chunkIds (the same set `total` is
  // measured over), not a count of chunks touched THIS run. Adding the
  // pre-run `ready` value on top double-counted chunks that already had
  // audio before Generate was pressed.
  it('never exceeds the total when resuming a book that already has some audio', async () => {
    render(
      <SynthesisPanel
        bookId="b1" userId="u1"
        chunkIds={['a', 'b', 'c']}
        initialProgress={{ ...progress, ready: 2 }}
        providerId="kokoro"
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /generate/i }))
    // chunkCalls(), not raw fetch calls: the audition button's own HEAD
    // probe for a clip fires on mount and is not chunk work.
    await waitFor(() => expect(chunkCalls()).toHaveLength(3))
    // Exact string, not a substring match: "5 of 3" contains "3", so a loose
    // /3/ or even /of 3/ assertion would pass on the buggy overcount too.
    await waitFor(() =>
      expect(
        screen.getByText((_, element) => element?.tagName === 'P' && element?.textContent === '3 of 3 passages have audio'),
      ).toBeDefined(),
    )
  })

  // Regression for the readout DROPPING during a resumed run: both runners
  // walk chunkIds from index 0 every run, and a mostly-done book has its
  // existing audio at the front of that list - so event.done climbs 1..5
  // while re-walking cache hits before it ever reflects new work. The panel
  // must clamp the display to never go below what it already knew.
  it('never displays fewer chunks than were already known to have audio while resuming', async () => {
    const resolvers: Array<(value: unknown) => void> = []
    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      // The audition button's own HEAD probe for a clip fires on mount, and
      // Task 16A added three more fetches that are not chunk work either
      // (useAudioPresence's own renditions read, and refreshStorage's own
      // storage read) - none of them belong in `resolvers`, or every index
      // this test resolves by hand shifts off by one.
      if (init?.method === 'HEAD' || url.includes('/renditions') || url.includes('/storage')) {
        return Promise.resolve({ ok: false, status: 404, json: async () => ({}) })
      }
      return new Promise((resolve) => {
        resolvers.push(resolve)
      })
    })
    vi.stubGlobal('fetch', fetchMock)

    render(
      <SynthesisPanel
        bookId="b1" userId="u1"
        chunkIds={['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']}
        initialProgress={{ ...progress, total: 8, ready: 5 }}
        providerId="kokoro"
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /generate/i }))

    // Expected readout after each of the 8 chunks resolves in order: the
    // first 5 re-walk chunks that already had audio (event.done climbs
    // 1..5 while the true count sits at 5 throughout), then 6, 7, 8 for the
    // genuinely new chunks. The floor must hold at 5 for the first five
    // steps and never dip below it.
    const expected = [5, 5, 5, 5, 5, 6, 7, 8]

    for (let i = 0; i < expected.length; i++) {
      await waitFor(() => expect(chunkCalls().length).toBe(i + 1))
      // The five that already had audio come back from the server's cache.
      resolvers[i]({
        ok: true,
        status: 200,
        json: async () => ({ cached: i < 5, durationMs: 100 }),
      })
      await waitFor(() =>
        expect(
          screen.getByText(
            (_, element) => element?.tagName === 'P' && element?.textContent === `${expected[i]} of 8 passages have audio`,
          ),
        ),
      )
    }
  })

  // Regression for the readout STAYING dropped after an abort mid-run. The
  // existing cancel test below uses ready: 0, which cannot tell "stayed at
  // the pre-run count" apart from "fell to the partial re-walk count",
  // because both look like 0. This one starts from a non-zero ready and
  // stops after the runner has reported progress for exactly two chunks.
  it('keeps showing the pre-run count after stopping mid-run, not the partial re-walk count', async () => {
    const resolvers: Array<(value: unknown) => void> = []
    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      // The audition button's own HEAD probe for a clip fires on mount, and
      // Task 16A added three more fetches that are not chunk work either
      // (useAudioPresence's own renditions read, and refreshStorage's own
      // storage read) - none of them belong in `resolvers`, or every index
      // this test resolves by hand shifts off by one.
      if (init?.method === 'HEAD' || url.includes('/renditions') || url.includes('/storage')) {
        return Promise.resolve({ ok: false, status: 404, json: async () => ({}) })
      }
      return new Promise((resolve) => {
        resolvers.push(resolve)
      })
    })
    vi.stubGlobal('fetch', fetchMock)

    render(
      <SynthesisPanel
        bookId="b1" userId="u1"
        chunkIds={['a', 'b', 'c', 'd', 'e']}
        initialProgress={{ ...progress, total: 5, ready: 5 }}
        providerId="kokoro"
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /generate/i }))

    await waitFor(() => expect(chunkCalls().length).toBe(1))
    resolvers[0]({ ok: true, status: 200, json: async () => ({ cached: false, durationMs: 100 }) })
    await waitFor(() => expect(chunkCalls().length).toBe(2))
    resolvers[1]({ ok: true, status: 200, json: async () => ({ cached: false, durationMs: 100 }) })
    // Stop synchronously, in the same tick as resolving the second fetch -
    // before the loop's continuation (a microtask) reaches the abort check
    // ahead of chunk 3. This is what pins the run to "reported exactly two,
    // then stopped" rather than racing a third fetch.
    fireEvent.click(screen.getByRole('button', { name: /stop/i }))

    await waitFor(() => expect(screen.getByText(/stopped/i)).toBeDefined())
    // Only two chunks were ever fetched - the abort landed before a third.
    expect(chunkCalls().length).toBe(2)

    // Final state after the abort: still 5, not 2.
    expect(
      screen.getByText((_, element) => element?.tagName === 'P' && element?.textContent === '5 of 5 passages have audio'),
    ).toBeDefined()
  })

  it('returns to an idle, resumable state when the user cancels, without calling it an error or a success', async () => {
    let resolveFirst: (value: unknown) => void = () => {}
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
      // The audition button's own HEAD probe for a clip fires on mount.
      // It is not chunk work, and letting it capture `resolveFirst` would
      // mean resolving it never unblocks the actual first chunk fetch.
      if (init?.method === 'HEAD') return Promise.resolve({ ok: false })
      return new Promise((resolve) => {
        resolveFirst = resolve
      })
    })
    vi.stubGlobal('fetch', fetchMock)

    render(
      <SynthesisPanel
        bookId="b1" userId="u1"
        chunkIds={['a', 'b']}
        initialProgress={{ ...progress, total: 2 }}
        providerId="kokoro"
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /generate/i }))
    await waitFor(() => expect(chunkCalls()).toHaveLength(1))

    // Cancel while the first request is still in flight.
    fireEvent.click(screen.getByRole('button', { name: /stop/i }))
    resolveFirst({ ok: true, status: 200, json: async () => ({ cached: false, durationMs: 100 }) })

    await waitFor(() => expect(screen.getByText(/stopped/i)).toBeDefined())
    // The loop must have noticed the abort before starting chunk 'b'.
    expect(chunkCalls()).toHaveLength(1)
    // Idle and resumable: the button works again, and this isn't styled/worded
    // as a failure or as completion.
    expect(screen.getByRole('button', { name: /generate/i })).toHaveProperty(
      'disabled',
      false,
    )
    expect(screen.queryByText(/failed/i)).toBeNull()
    expect(screen.queryByText(/asked for a pause/i)).toBeNull()
  })
})

describe('SynthesisPanel with a browser provider', () => {
  it('offers the Piper voices, and not Kokoro’s', async () => {
    render(<SynthesisPanel bookId="b1" userId="u1" chunkIds={['a']} providerId="kokoro"
      initialProgress={{ total: 1, ready: 0, failed: 0, status: 'ready' }} />)
    act(() => useSynthesisStore.getState().handle!.openStudio())
    fireEvent.click(await screen.findByRole('button', { name: /more voices/i }))
    // Linda is offered in two qualities, so more than one radio matches.
    expect(screen.getAllByRole('radio', { name: /^Linda/ }).length).toBeGreaterThan(0)
    // Kokoro is not offered to a book that was never narrated in it.
    expect(screen.queryByRole('radio', { name: /^Heart/ })).toBeNull()
  })

  it('tells the user the voice model is downloading before any chunk work', async () => {
    render(<SynthesisPanel bookId="b1" userId="u1" chunkIds={['a']} providerId="kokoro"
      initialProgress={{ total: 1, ready: 0, failed: 0, status: 'ready' }} />)
    fireEvent.click(screen.getByRole('button', { name: /generate/i }))
    expect(await screen.findByText(/preparing the voice model/i)).toBeInTheDocument()
  })

  // Regression: this line was deleted outright rather than hidden once
  // cached, so a capable device started a model download from Generate
  // with no warning at all - DeviceNotice only speaks up for weak ones.
  it('warns about the first-run model download before Generate is pressed', async () => {
    render(<SynthesisPanel bookId="b1" userId="u1" chunkIds={['a']} providerId="kokoro"
      initialProgress={{ total: 1, ready: 0, failed: 0, status: 'ready' }} />)
    // Flushes the size lookup so the sentence has a number to state.
    await act(async () => {})
    expect(screen.getByText(/first run downloads the 63MB voice model/i)).toBeInTheDocument()
  })

  it('states the cost before anyone commits to it', async () => {
    // The size, the time, and where to do it. Finding out about a download
    // and twenty minutes of inference AFTER pressing generate is the thing
    // this copy exists to prevent.
    render(<SynthesisPanel bookId="b1" userId="u1" chunkIds={['a']} providerId="kokoro"
      initialProgress={{ total: 1, ready: 0, failed: 0, status: 'ready' }} />)
    // Flushes the panel's modelCached() lookup before the test ends, so its
    // resulting setState lands inside act() rather than warning after.
    await act(async () => {})
    act(() => useSynthesisStore.getState().handle!.openStudio())
    // Scoped to the dialog: the ribbon states the same figure in its own
    // first-run warning, so an unscoped query matches both.
    const dialog = within(screen.getByRole('dialog'))
    expect(await dialog.findByText(/63MB/)).toBeInTheDocument()
  })

  it('does not generate more in a book’s Kokoro voice, and says why', async () => {
    // Kokoro is no longer generated in the browser (it made readers wait
    // ~40s for first audio). A book already narrated in it keeps the voice so
    // its audio plays, but Generate is off, with the reason in words.
    render(<SynthesisPanel bookId="b1" userId="u1" chunkIds={['a']} providerId="kokoro" initialVoiceId="af_heart"
      initialProgress={{ total: 1, ready: 0, failed: 0, status: 'ready' }} />)
    await act(async () => {})
    expect(screen.getByRole('button', { name: 'Generate audio' })).toBeDisabled()
    expect(screen.getAllByText(/premium voices are not available yet/i).length).toBeGreaterThan(0)
  })

  it('refuses a graphics-card voice on every iPad, and still offers it on a Mac', async () => {
    // An iPad that asks for desktop sites calls itself a Mac; its touch
    // screen is the only tell. One with a trackpad is not handheld, which
    // is how it slipped through before: the refusal must not rest on that.
    const MAC_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15'
    Object.defineProperty(navigator, 'gpu', { configurable: true, value: {} })
    const userAgent = vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(MAC_UA)
    const generateDisabledOn = async (touchPoints: number, coarse: boolean) => {
      vi.stubGlobal('matchMedia', (query: string) => ({
        matches: coarse && query === '(pointer: coarse)',
        addEventListener: () => {},
        removeEventListener: () => {},
      }))
      Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, value: touchPoints })
      const view = render(<SynthesisPanel bookId="b1" userId="u1" chunkIds={['a']} providerId="kokoro" initialVoiceId="supertonic-f2"
        initialProgress={{ total: 1, ready: 0, failed: 0, status: 'ready' }} />)
      await act(async () => {})
      const disabled = screen.getByRole<HTMLButtonElement>('button', { name: 'Generate audio' }).disabled
      view.unmount()
      return disabled
    }
    try {
      expect(await generateDisabledOn(5, true)).toBe(true) // touch-only iPad
      expect(await generateDisabledOn(5, false)).toBe(true) // iPad with a trackpad
      expect(await generateDisabledOn(0, false)).toBe(false) // a Mac
    } finally {
      userAgent.mockRestore()
      delete (navigator as { gpu?: unknown }).gpu
      delete (navigator as { maxTouchPoints?: unknown }).maxTouchPoints
    }
  })

})

describe('SynthesisPanel progress bars', () => {
  const base = {
    bookId: 'b1',
    userId: 'u1',
    chunkIds: ['a', 'b', 'c', 'd'],
    providerId: 'kokoro',
  }

  it('shows a separate bar while the voice model downloads', async () => {
    render(
      <SynthesisPanel
        {...base}
        providerId="kokoro"
        initialProgress={{ total: 4, ready: 0, failed: 0, status: 'ready' }}
      />,
    )
    expect(screen.queryByRole('progressbar', { name: /voice model/i })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /generate/i }))
    const bar = await screen.findByRole('progressbar', { name: /voice model/i })
    // The mocked loader reports a fraction; the bar must express it as a
    // percentage, not echo the raw 0-1 value.
    expect(Number(bar.getAttribute('aria-valuenow'))).toBeGreaterThan(0)
    expect(bar).toHaveAttribute('aria-valuemax', '100')
  })
})

describe('SynthesisPanel stop during the model download', () => {
  it('stops without waiting for the download to finish', async () => {
    render(
      <SynthesisPanel
        bookId="b1" userId="u1"
        chunkIds={['a', 'b']}
        providerId="kokoro"
        initialProgress={{ total: 2, ready: 0, failed: 0, status: 'ready' }}
      />,
    )
    // Long enough that a panel which never passed the signal would still be
    // downloading when we assert - so this test fails if the fix is removed.
    kokoroMock.loadDelayMs = 5_000
    try {
      fireEvent.click(screen.getByRole('button', { name: /generate/i }))
      // Stop must be reachable while the model is still downloading - that
      // phase is minutes long, and it is precisely when a user reaches for it.
      // Waiting for the download bar first guarantees we are inside it.
      await screen.findByRole('progressbar', { name: /voice model/i })
      const stop = await screen.findByRole('button', { name: /stop/i })
      fireEvent.click(stop)
      expect(await screen.findByText(/everything made so far is kept/i)).toBeInTheDocument()
      expect(screen.queryByText(/failed/i)).toBeNull()
    } finally {
      kokoroMock.loadDelayMs = 50
    }
  })
})

describe('SynthesisPanel stopped before any work on a cloud book', () => {
  it('releases the reservation it just made', async () => {
    // Regression: Stop during the model download returned before the runner
    // reached cloud mode, so nothing settled or released the reservation
    // beginRun had just made. It stayed live, and reserve() refused every
    // other device a reservation for this book until this page reloaded.
    const calls: { url: string; method: string }[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: unknown, init?: { method?: string }) => {
        const url = String(input)
        const method = init?.method ?? 'GET'
        calls.push({ url, method })
        if (url === '/api/storage') {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              usage: { quotaBytes: 1e9, storedBytes: 0, reservedBytes: 0, freeBytes: 1e9 },
              books: [{ id: 'rs-b', title: 'T', home: 'cloud', reservation: null }],
            }),
          }
        }
        if (url.endsWith('/reservation') && method === 'POST') {
          return { ok: true, status: 201, json: async () => ({ id: 'r1', bytes: 1, expiresAt: '' }) }
        }
        return { ok: true, status: 200, json: async () => ({}) }
      }),
    )
    render(
      <LocalAudioProvider enabled bookId="rs-b" providerId="kokoro" fallbackVoiceId="af_heart">
        <SynthesisPanel
          bookId="rs-b" userId="u1"
          chunkIds={['rs-a']}
          providerId="kokoro"
          initialProgress={{ total: 1, ready: 0, failed: 0, status: 'ready' }}
        />
      </LocalAudioProvider>,
    )
    kokoroMock.loadDelayMs = 5_000
    try {
      // The cloud home and this browser's store both arrive asynchronously.
      await waitFor(() => expect(calls.some((c) => c.url === '/api/storage')).toBe(true))
      await act(() => new Promise((r) => setTimeout(r, 100)))
      act(() => useSynthesisStore.getState().handle!.start())
      await screen.findByRole('progressbar', { name: /voice model/i })
      expect(calls.some((c) => c.url === '/api/books/rs-b/reservation' && c.method === 'POST')).toBe(true)

      act(() => useSynthesisStore.getState().handle!.stop())

      await waitFor(() =>
        expect(calls.some((c) => c.url === '/api/books/rs-b/reservation' && c.method === 'DELETE')).toBe(true),
      )
    } finally {
      kokoroMock.loadDelayMs = 50
    }
  })
})

describe('SynthesisPanel telling the player about new audio', () => {
  // PlayerBar is a sibling under a server component, so there is no shared
  // client parent to hold this. Without the announcement its timeline stays
  // frozen at page load and the listener hears one chunk and then silence
  // while the rest of the book is written behind it.
  const progress = { total: 1, ready: 0, failed: 0, status: 'ready' }

  it('announces progress for its own book as each chunk lands', async () => {
    const seen: string[] = []
    const onAnnounce = (e: Event) => {
      seen.push((e as CustomEvent<{ bookId: string }>).detail.bookId)
    }
    window.addEventListener(RENDITION_PROGRESS_EVENT, onAnnounce)
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ cached: true, renditionId: 'r1', durationMs: 1000 }),
      })),
    )
    try {
      render(
        <SynthesisPanel
          bookId="book-42" userId="u1"
          chunkIds={['a']}
          initialProgress={progress}
          providerId="kokoro"
        />,
      )
      fireEvent.click(screen.getByRole('button', { name: /generate/i }))
      // Asserts presence, not exclusivity. The listener is on the shared
      // jsdom window, and generation runs started by earlier tests in this
      // file keep emitting after those tests end, so a "only this book"
      // assertion here fails on their leakage rather than on a defect. That
      // other book ids are ignored is pinned where it is actually
      // enforceable: PlayerBar's "ignores progress announced for a different
      // book".
      await waitFor(() => expect(seen).toContain('book-42'))
    } finally {
      window.removeEventListener(RENDITION_PROGRESS_EVENT, onAnnounce)
      vi.unstubAllGlobals()
    }
  })
})

describe('picking up a run the page died under', () => {
  // ~4 hours of browser-side inference is long enough that the tab will
  // sometimes go away mid-run. Everything generated is already safe; what
  // was missing was any way for the next load to know it should carry on.
  const partial = { total: 10, ready: 4, failed: 0, status: 'ready' }
  const KEY = 'audiobook:run:b1'

  function memoryStorage() {
    const map = new Map<string, string>()
    return {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v),
      removeItem: (k: string) => void map.delete(k),
      clear: () => map.clear(),
      key: (i: number) => [...map.keys()][i] ?? null,
      get length() {
        return map.size
      },
    } as Storage
  }

  let store: Storage
  beforeEach(() => {
    store = memoryStorage()
    vi.stubGlobal('localStorage', store)
  })

  const renderPanel = (progress = partial) =>
    render(
      <SynthesisPanel
        bookId="b1" userId="u1"
        chunkIds={Array.from({ length: progress.total }, (_, i) => `c${i}`)}
        initialProgress={progress}
        providerId="kokoro"
      />,
    )

  it('offers to resume when a marker survived', () => {
    store.setItem(KEY, JSON.stringify({ voiceId: 'en_GB-alba-medium', startedAt: 1 }))
    renderPanel()
    expect(screen.getByText(/stopped partway, 40% made/i)).toBeDefined()
    expect(screen.getByRole('button', { name: 'Continue making' })).toBeDefined()
  })

  it('says the browser closed the page when it did, and not when the reader left', () => {
    // On an iPhone the tab is killed for memory while the model loads, and
    // the page simply reloads - the reader saw nothing but that. A marker
    // the reader was still in front of is that crash; one they had left
    // (switched apps, reloaded) is an ordinary interruption.
    store.setItem(KEY, JSON.stringify({ voiceId: 'en_GB-alba-medium', startedAt: 1, inBrowser: true, phase: 'loading', away: false }))
    const { unmount } = renderPanel()
    expect(screen.getByText(/this browser closed the page/i)).toBeDefined()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeDefined()
    expect(screen.queryByText(/stopped partway/i)).toBeNull()
    unmount()

    store.setItem(KEY, JSON.stringify({ voiceId: 'en_GB-alba-medium', startedAt: 1, inBrowser: true, phase: 'loading', away: true }))
    renderPanel()
    expect(screen.queryByText(/this browser closed the page/i)).toBeNull()
    expect(screen.getByText(/paused while you were away, 40% made/i)).toBeDefined()
  })

  // Regression for a reader who switched apps on a phone and came back to
  // "A run was interrupted" - which reads as a fault. The browser had simply
  // paused the page. The marker already records that the reader left
  // (`away`), so the offer says what happened, and once Resume is pressed
  // the pause is acknowledged rather than silently forgotten.
  it('says a run paused while the reader was away, and that it resumed', async () => {
    // Never answers, so the run is still going when the notice is checked.
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})))
    store.setItem(KEY, JSON.stringify({ voiceId: 'en_GB-alba-medium', startedAt: 1, away: true }))
    renderPanel()
    expect(screen.queryByText(/stopped partway/i)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Continue making' }))
    await waitFor(() => expect(screen.getByText(/paused while you were away · resumed/i)).toBeDefined())
  })

  // Regression for "Paused while you were away · resumed" staying on screen for
  // the whole run, and coming back on the next one: the acknowledgement is
  // news for the moment of resuming, and a run that has made a new passage has
  // plainly resumed.
  it('puts the "paused while you were away · resumed" note away once a new passage is made', async () => {
    const resolvers: Array<(value: unknown) => void> = []
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init?: RequestInit) => {
        if (init?.method === 'HEAD' || url.includes('/renditions') || url.includes('/storage')) {
          return Promise.resolve({ ok: false, status: 404, json: async () => ({}) })
        }
        return new Promise((resolve) => resolvers.push(resolve))
      }),
    )
    store.setItem(KEY, JSON.stringify({ voiceId: 'en_GB-alba-medium', startedAt: 1, away: true }))
    renderPanel()
    fireEvent.click(screen.getByRole('button', { name: 'Continue making' }))
    await waitFor(() => expect(screen.getByText(/paused while you were away · resumed/i)).toBeDefined())
    // The four passages that already had audio come back cached: nothing new yet.
    for (let i = 0; i < 4; i++) {
      await waitFor(() => expect(resolvers.length).toBe(i + 1))
      resolvers[i]({ ok: true, status: 200, json: async () => ({ cached: true, durationMs: 100 }) })
    }
    await waitFor(() => expect(resolvers.length).toBe(5))
    expect(screen.getByText(/paused while you were away · resumed/i)).toBeDefined()
    // The fifth is new.
    resolvers[4]({ ok: true, status: 200, json: async () => ({ cached: false, durationMs: 100 }) })
    await waitFor(() => expect(screen.queryByText(/paused while you were away · resumed/i)).toBeNull())
  })

  it('offers nothing when no run was interrupted', () => {
    renderPanel()
    expect(screen.queryByRole('button', { name: 'Continue making' })).toBeNull()
  })

  it('offers nothing once the book is fully generated', () => {
    // A stale marker on a finished book is not worth an affordance.
    store.setItem(KEY, JSON.stringify({ voiceId: 'en_GB-alba-medium', startedAt: 1 }))
    renderPanel({ total: 10, ready: 10, failed: 0, status: 'ready' })
    expect(screen.queryByRole('button', { name: 'Continue making' })).toBeNull()
  })

  it('does not start anything by itself', () => {
    // The whole point of offering rather than resuming: opening a book to
    // read must not fire up the GPU unasked. chunkCalls(), not raw fetch
    // calls: Task 16A's presence and storage reads fire on every mount
    // regardless (they are not "starting" anything), the same way the
    // audition probe already did before this test existed.
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}) }))
    vi.stubGlobal('fetch', fetchMock)
    store.setItem(KEY, JSON.stringify({ voiceId: 'en_GB-alba-medium', startedAt: 1 }))
    renderPanel()
    expect(chunkCalls()).toHaveLength(0)
  })

  it('resumes with the voice that was running, not the one on screen', async () => {
    // The selector shows the default; the interrupted run was on another
    // voice. Resuming under the wrong one builds a second parallel set of
    // renditions and leaves the book half in each.
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ cached: true, renditionId: 'r', durationMs: 1 }),
    }))
    vi.stubGlobal('fetch', fetchMock)
    store.setItem(KEY, JSON.stringify({ voiceId: 'en_GB-alba-medium', startedAt: 1 }))
    renderPanel()

    fireEvent.click(screen.getByRole('button', { name: 'Continue making' }))
    // chunkCalls()[0], not fetchMock.mock.calls[0]: Task 16A's presence and
    // storage reads fire on mount and land in the mock's call list first,
    // ahead of the chunk work Resume actually starts.
    await waitFor(() => expect(chunkCalls().length).toBeGreaterThan(0))
    const body = JSON.parse((chunkCalls()[0] as unknown as [string, { body: string }])[1].body)
    expect(body.voiceId).toBe('en_GB-alba-medium')
  })

  it('clears the marker when a run reaches an ending', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ cached: true, renditionId: 'r', durationMs: 1 }),
      })),
    )
    renderPanel()
    fireEvent.click(screen.getByRole('button', { name: /generate/i }))
    await waitFor(() => expect(store.getItem(KEY)).toBeNull())
  })

  it('writes a marker while a run is in flight', async () => {
    // Never observed directly by the user - it exists purely so the NEXT
    // page load can tell that nobody reached an ending.
    let release: (v: unknown) => void = () => {}
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise((resolve) => { release = resolve })),
    )
    renderPanel()
    fireEvent.click(screen.getByRole('button', { name: /generate/i }))
    await waitFor(() => expect(store.getItem(KEY)).toBeTruthy())
    release({ ok: true, status: 200, json: async () => ({}) })
  })

  // Regression for "A run was interrupted at 0 of 1105 passages" next to a
  // status line reading "34 of 1105 passages have audio" on the same page.
  // The notice rendered `ready`, which is seeded from initialProgress.ready -
  // the SERVER's count, which is always 0 for audio kept in the browser (the
  // server only counts a passage once it holds a stored file). The status
  // line above it already used `shownReady` (= max(ready, liveReady), the
  // local timeline folded in); the notice has to say the same true thing, not
  // a different and false one. Verified this fails (asserts "0 of 10") when
  // the notice's `{shownReady}` and `shownReady < total` are reverted to
  // `{ready}` and `ready < total`.
  it('states the count the page shows in its interrupted-run notice, not the server-only count', () => {
    store.setItem(KEY, JSON.stringify({ voiceId: 'en_GB-alba-medium', startedAt: 1 }))
    const entries: ManifestEntry[] = Array.from({ length: 10 }, (_, i) => ({
      chunkId: `c${i}`,
      chunkIndex: i,
      chapterId: 'ch1',
      // First 4 chunks have audio only THIS browser holds - buildTimeline
      // counts a slot generated once it has a storageKey and a duration,
      // which is exactly what the local overlay adds back for browser-kept
      // audio the server's own manifest reports as null.
      storageKey: i < 4 ? `s${i}` : null,
      renditionId: i < 4 ? `r${i}` : null,
      durationMs: i < 4 ? 90_000 : null,
      textLength: 900,
      sentenceOffsets: [],
      status: i < 4 ? 'ready' : 'pending',
    }))
    render(
      <TestBook initial={entries}>
        <SynthesisPanel
          bookId="b1" userId="u1"
          chunkIds={entries.map((e) => e.chunkId)}
          initialProgress={{ total: 10, ready: 0, failed: 0, status: 'ready' }}
          providerId="kokoro"
        />
      </TestBook>,
    )
    expect(screen.getByText(/stopped partway, 40% made/i)).toBeDefined()
    expect(screen.queryByText(/stopped partway, 0% made/i)).toBeNull()
  })
})

// Regression: leaving the book page stopped generation. The panel aborted
// its run on unmount, and the Library link is a next/link, so going back
// to the Library (client-side, no reload) killed a four-hour render
// mid-passage. The run now belongs to the run controller and outlives the
// panel; the generation dock in the layout shows it, and Stop ends it.
// (A run with no UI attached was the reason for that abort; the dock is
// the UI now, and nothing in the run calls back into the panel.)
describe('unmounting a running panel', () => {
  it('leaves the run going, so leaving the book page does not stop generation', async () => {
    const signals: Array<AbortSignal | undefined> = []
    const resolvers: Array<(value: unknown) => void> = []
    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      // The audition button's own HEAD probe fires on mount, and so do
      // Task 16A's presence/storage reads - none is chunk work (see the
      // comment on chunkCalls() above).
      if (init?.method === 'HEAD' || url.includes('/renditions') || url.includes('/storage')) {
        return Promise.resolve({ ok: false, status: 404, json: async () => ({}) })
      }
      signals.push(init?.signal ?? undefined)
      return new Promise((resolve) => {
        resolvers.push(resolve)
      })
    })
    vi.stubGlobal('fetch', fetchMock)

    const { unmount } = render(
      <SynthesisPanel
        bookId="b1" userId="u1"
        bookTitle="Book One"
        chunkIds={['a', 'b', 'c']}
        initialProgress={{ ...progress, total: 3 }}
        providerId="kokoro"
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /generate/i }))
    await waitFor(() => expect(chunkCalls().length).toBe(1))

    unmount()
    expect(signals[0]?.aborted).toBe(false)

    // Not just un-aborted: the work goes on. The first passage landing
    // drives the second, with no panel on screen, and the count reaches
    // the run store the dock reads.
    resolvers[0]({ ok: true, status: 200, json: async () => ({ cached: false, durationMs: 100 }) })
    await waitFor(() => expect(chunkCalls().length).toBe(2))
    expect(useRunStore.getState()).toMatchObject({ bookId: 'b1', phase: 'generating', ready: 1 })
  })
})

describe('the handle published to the running head', () => {
  it('runs with what is on screen now, not what was on screen at mount', async () => {
    // The head is a handle into this panel, not a copy of it. That handle
    // used to be re-registered only when running/ready/total changed, so it
    // kept calling a `start` closed over the FIRST render - and `start`
    // closes over far more than those three numbers.
    //
    // Chosen as the symptom because it is the most legible: pick a voice,
    // press generate in the head, and the book is narrated in the voice you
    // just replaced. The same staleness is what made a browser-storage run
    // post its bytes to the server and take a 400 on every chunk - the audio
    // store opens asynchronously after mount, and its arrival moves none of
    // running, ready or total.
    render(
      <SynthesisPanel bookId="b1" userId="u1" chunkIds={['a']} initialProgress={progress} providerId="kokoro" />,
    )
    act(() => useSynthesisStore.getState().handle!.openStudio())
    fireEvent.click(await screen.findByRole('button', { name: /more voices/i }))
    fireEvent.click(screen.getByRole('radio', { name: /^Alba/ }))

    const handle = useSynthesisStore.getState().handle
    expect(handle).not.toBeNull()
    handle!.start()

    await waitFor(() => expect(chunkCalls().length).toBe(1))
    expect(JSON.parse(chunkCalls()[0][1].body).voiceId).toBe('en_GB-alba-medium')
  })
})

describe('a browser-storage deployment with nowhere to store', () => {
  it('refuses the run instead of paying for audio the server will reject', async () => {
    // Stubbed rather than relying on jsdom having no IndexedDB: another test
    // file imports fake-indexeddb/auto, which installs it on globalThis for
    // the whole process, so "no IndexedDB here" has to be stated outright.
    // This is the state a private window or blocked site data produces.
    vi.stubGlobal('indexedDB', undefined)
    render(
      <LocalAudioProvider enabled bookId="b1" providerId="kokoro" fallbackVoiceId="af_heart">
        <SynthesisPanel
          bookId="b1" userId="u1"
          // Distinct ids: earlier tests in this file start runs that are
          // never awaited, and those loops go on calling whatever fetch mock
          // is installed by the time they get there - including this one's.
          // Scoping the assertion to ids only this test uses is what makes
          // it about this panel rather than about the file's history.
          chunkIds={['fm-a', 'fm-b', 'fm-c']}
          initialProgress={progress}
          providerId="kokoro"
        />
      </LocalAudioProvider>,
    )

    // Wait for the store's async open to have FAILED before pressing
    // anything. Press too early and the guard still refuses, but with its
    // "still preparing" message - correct behaviour, different sentence.
    await waitFor(() => expect(screen.getByText(/generation is unavailable here/i)).toBeDefined())
    expect(useSynthesisStore.getState().handle).not.toBeNull()
    useSynthesisStore.getState().handle!.start()

    // The refusal this guard raises, not the panel's standing banner - both
    // say "cannot store audio", and matching the banner would let the test
    // pass while the run went ahead anyway.
    await waitFor(() => expect(screen.getByText(/nowhere to put the recording/i)).toBeDefined())

    // Chunk work specifically. Plain fetch counting also catches the
    // client's own telemetry posts, which have nothing to do with this.
    const urls = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls.map((c) => String(c[0]))
    expect(urls.filter((u) => u.includes('fm-'))).toEqual([])
  })
})

describe('which chapters the panel says can be heard', () => {
  const entry = (chunkIndex: number, chapterId: string, generated: boolean): ManifestEntry => ({
    chunkId: `k${chunkIndex}`,
    chunkIndex,
    chapterId,
    storageKey: generated ? `s${chunkIndex}` : null,
    renditionId: generated ? `r${chunkIndex}` : null,
    durationMs: generated ? 90_000 : null,
    textLength: 900,
    sentenceOffsets: [],
    status: generated ? 'ready' : 'pending',
  })

  it('names a whole chapter as voiced and not one with a passage missing', () => {
    render(
      <TestBook
        initial={[entry(0, 'c1', true), entry(1, 'c1', true), entry(2, 'c2', true), entry(3, 'c2', false)]}
      >
        <SynthesisPanel
          bookId="b1" userId="u1"
          chunkIds={['k0', 'k1', 'k2', 'k3']}
          initialProgress={{ ...progress, total: 4, ready: 3 }}
          providerId="kokoro"
          chapterStarts={[
            { startIndex: 0, chapterId: 'c1', title: 'Letter 1' },
            { startIndex: 2, chapterId: 'c2', title: 'Letter 2' },
          ]}
        />
      </TestBook>,
    )
    // Letter 2 has three quarters of its audio, so it is not "voiced" - but
    // its generated passage can be played, so the minutes count it: 3 x 90s.
    expect(screen.getByText('5 min ready to listen · Letter 1')).toBeInTheDocument()
    expect(screen.queryByText(/Letter 2/)).toBeNull()
  })
})

describe('the Audio Studio', () => {
  it('opens from the handle, which is how the head and the finish panel reach it', async () => {
    render(
      <SynthesisPanel
        bookId="b1" userId="u1"
        chunkIds={['a', 'b', 'c']}
        initialProgress={{ total: 3, ready: 0, failed: 0, status: 'ready' }}
        providerId="kokoro"
      />,
    )
    expect(screen.queryByRole('dialog', { name: /audio/i })).toBeNull()
    act(() => useSynthesisStore.getState().handle?.openStudio())
    expect(screen.getByRole('dialog', { name: /audio/i })).toBeInTheDocument()
    await act(async () => {})
  })

  // The reader no longer carries a status strip above the text: the panel
  // stays mounted for the Studio and its handle, and draws nothing else.
  it('with the strip off, shows no status line or Generate button but still opens the Studio', async () => {
    render(
      <SynthesisPanel
        bookId="b1" userId="u1"
        chunkIds={['a', 'b', 'c']}
        initialProgress={{ total: 3, ready: 1, failed: 0, status: 'ready' }}
        providerId="kokoro"
        strip={false}
      />,
    )
    await act(async () => {})
    expect(screen.queryByText(/passages have audio/)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Generate audio' })).toBeNull()
    act(() => useSynthesisStore.getState().handle!.openStudio())
    expect(screen.getByRole('dialog', { name: /audio/i })).toBeInTheDocument()
  })

  it('holds the export and delete controls the page hands it', async () => {
    render(
      <SynthesisPanel
        bookId="b1" userId="u1"
        chunkIds={['a']}
        initialProgress={progress}
        providerId="kokoro"
        exportNode={<button type="button">Export as MP3</button>}
        deleteBookNode={<button type="button">Delete this book</button>}
      />,
    )
    act(() => useSynthesisStore.getState().handle!.openStudio())
    // Delete book is at the foot, never folded away; export is in More options.
    expect(screen.getByRole('button', { name: 'Delete this book' })).toBeInTheDocument()
    fireEvent.click(await screen.findByRole('button', { name: 'More options' }))
    expect(screen.getByRole('button', { name: 'Export as MP3' })).toBeInTheDocument()
  })

  it('starts a run from Start', async () => {
    render(
      <SynthesisPanel bookId="b1" userId="u1" chunkIds={['a']} initialProgress={progress} providerId="kokoro" />,
    )
    act(() => useSynthesisStore.getState().handle!.openStudio())
    fireEvent.click(await screen.findByRole('button', { name: 'Start' }))
    await waitFor(() => expect(chunkCalls().length).toBe(1))
  })
})

describe('making audio in reading order', () => {
  // Indices from 27, as a real book's are: front matter is numbered but
  // never narrated, so no chunk index is a position in chunkIds.
  const entry = (i: number, chapterId: string, generated: boolean): ManifestEntry => ({
    chunkId: `cp${i}`,
    chunkIndex: 27 + i,
    chapterId,
    storageKey: generated ? `s${i}` : null,
    renditionId: generated ? `r${i}` : null,
    durationMs: generated ? 1000 : null,
    textLength: 100,
    sentenceOffsets: [],
    status: generated ? 'ready' : 'pending',
  })

  afterEach(() => usePlayerStore.setState({ chunkIndex: 0, book: null }))

  // Regression: a run used to start at the chapter on screen and wrap
  // round, which left a book with audio from the middle and a hole at the
  // start. It walks the book from the first passage wherever the reader
  // is. What is already made costs nothing: the server answers it from
  // cache. And the count afterwards is the whole book's.
  it('walks the book from its first passage, not from the reader’s chapter', async () => {
    // "One" is missing its last passage; "Two" has one of three.
    const entries = [
      ...[0, 1, 2, 3].map((i) => entry(i, 'one', true)),
      entry(4, 'one', false),
      entry(5, 'two', true),
      entry(6, 'two', false),
      entry(7, 'two', false),
    ]
    carryBook('b1', entries)
    usePlayerStore.setState({ chunkIndex: 27 + 6 })
    render(
      <TestBook initial={entries}>
        <SynthesisPanel
          bookId="b1" userId="u1"
          chunkIds={entries.map((e) => e.chunkId)}
          initialProgress={{ total: 8, ready: 5, failed: 0, status: 'ready' }}
          providerId="kokoro"
          chapterStarts={[
            { startIndex: 27, chapterId: 'one', title: 'One' },
            { startIndex: 32, chapterId: 'two', title: 'Two' },
          ]}
        />
      </TestBook>,
    )
    act(() => useSynthesisStore.getState().handle!.openStudio())
    fireEvent.click(await screen.findByRole('button', { name: 'Continue making' }))

    await waitFor(() =>
      expect(
        screen.getByText((_, element) => element?.tagName === 'P' && element?.textContent === '8 of 8 passages have audio'),
      ).toBeInTheDocument(),
    )
    // Scoped to this test's ids: runs other tests started and never
    // awaited go on calling whatever fetch mock is installed.
    const walked = chunkCalls()
      .map((c) => String(c[0]))
      .filter((u) => u.includes('/cp'))
    expect(walked).toEqual(['cp0', 'cp1', 'cp2', 'cp3', 'cp4', 'cp5', 'cp6', 'cp7'].map((id) => `/api/chunks/${id}/prepare`))
  })
})

describe('deleting this book\u2019s audio from the studio', () => {
  const unheld = (i: number): ManifestEntry => ({
    chunkId: `cl${i}`,
    chunkIndex: i,
    chapterId: 'ch',
    storageKey: null,
    renditionId: null,
    durationMs: 1000,
    textLength: 100,
    sentenceOffsets: [],
    status: 'ready',
  })

  afterEach(() => usePlayerStore.setState({ isPlaying: false, voiceId: '', book: null }))

  it('drops the count the page shows, and stops the player', async () => {
    const store = await openAudioStore()
    for (const chunkId of ['cl0', 'cl1', 'cl2']) {
      await store!.put({
        chunkId,
        bookId: 'clr',
        providerId: 'kokoro',
        voiceId: 'af_heart',
        durationMs: 1000,
        bytes: new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/mpeg' }),
      })
    }
    carryBook('clr', [0, 1, 2, 3].map(unheld))
    usePlayerStore.setState({ voiceId: 'af_heart', isPlaying: true })
    render(
      <TestBook bookId="clr" initial={[0, 1, 2, 3].map(unheld)}>
        <LocalAudioProvider enabled bookId="clr" providerId="kokoro" fallbackVoiceId="af_heart">
          <SynthesisPanel
            bookId="clr" userId="u1"
            chunkIds={['cl0', 'cl1', 'cl2', 'cl3']}
            // 3 stands for the count a run in this tab raises `ready` to.
            // The server's snapshot never counts browser-held audio, so it
            // cannot be what puts it there - but a finished run can, and
            // nothing but the clear brings it back down.
            initialProgress={{ total: 4, ready: 3, failed: 0, status: 'ready' }}
            providerId="kokoro"
          />
        </LocalAudioProvider>
      </TestBook>,
    )
    act(() => useSynthesisStore.getState().handle!.openStudio())
    fireEvent.click(await screen.findByRole('button', { name: 'More options' }))
    // One voice holds everything, so "Delete audio" offers only "all".
    fireEvent.click(await screen.findByRole('button', { name: /delete all audio/i }))
    // The real number, not an unnamed quantity.
    expect(screen.getByRole('alert')).toHaveTextContent('Delete all of this book’s audio?')
    fireEvent.click(screen.getByRole('button', { name: /delete permanently/i }))

    await waitFor(() =>
      expect(
        screen.getByText((_, element) => element?.tagName === 'P' && element?.textContent === '0 of 4 passages have audio'),
      ).toBeInTheDocument(),
    )
    // What was playing was this voice's audio, and it is gone.
    expect(usePlayerStore.getState().isPlaying).toBe(false)
  })
})

// Task 16A removed the Studio's old origin-wide "Storage" row (the browser's
// navigator.storage.estimate(), which BrowserAudioStore.usage() read) - the
// cloud StorageBand in "Where it lives" replaces it, and that section is
// verified in the owner's Chrome, not by a DOM assertion here (Part 5
// controller ruling: no UI-glue tests). AudioStudioDrawer.test.tsx's "no
// longer shows the old origin-wide storage row" covers the removal itself.
