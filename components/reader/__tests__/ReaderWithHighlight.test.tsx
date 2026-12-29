import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest'
import { render, screen, act, fireEvent, within } from '@testing-library/react'
import { renderToString } from 'react-dom/server'
import { ReaderWithHighlight } from '../ReaderWithHighlight'
import { usePlayerStore } from '@/stores/playerStore'
import { useReaderStore } from '@/stores/readerStore'
import type { ManifestEntry } from '@/lib/player/manifest'

// ReaderWithHighlight carries the marks layer, which refreshes the server
// component after a mark changes. No app router is mounted under test.
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))

// The store→highlight wiring seam: ReaderWithHighlight's entire job is to
// read position off the shared store (not a prop - useAudiobookPlayer owns
// the actual <audio> elements and keeps the store's offsetMs in step with
// them) and turn it into the activeChunkIndex/activeSentence ReaderPane
// needs. Nothing exercised this before; everything here goes through the
// real ReaderPane so the assertions are on rendered DOM, not a mocked prop.

const chapters = [{ id: 'ch0', index: 0, title: 'Chapter One' }]

const chunk = (i: number, sentenceOffsets: { start: number; end: number }[] = []) => ({
  id: `k${i}`,
  chapterId: 'ch0',
  index: i,
  rawText: 'First sentence. Second sentence.',
  sentenceOffsets,
})

const entry = (
  i: number,
  ms: number | null,
  sentenceOffsets: { start: number; end: number }[] = [],
): ManifestEntry => ({
  chunkId: `k${i}`,
  chunkIndex: i,
  chapterId: 'ch0',
  storageKey: ms === null ? null : `key-${i}`,
  durationMs: ms,
  textLength: 33, // length of 'First sentence. Second sentence.'
  sentenceOffsets,
  status: ms === null ? 'pending' : 'ready',
  renditionId: ms === null ? null : `r${i}`,
})

const sentenceOffsets = [
  { start: 0, end: 15 }, // "First sentence."
  { start: 16, end: 33 }, // "Second sentence."
]

beforeEach(() => {
  usePlayerStore.setState({ chunkIndex: 0, offsetMs: 0, isPlaying: false, speed: 1, voiceId: 'af_heart' })
  useReaderStore.setState({ following: true })
  Element.prototype.scrollIntoView = () => {}
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: false, media: q, addEventListener: () => {}, removeEventListener: () => {},
  }))
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/**
 * Puts the narrated line on or off screen, so visibility is a decision, not
 * a guess: jsdom lays nothing out, and every rect it reports is empty.
 */
function placeNarration() {
  // The rail and the way back exist only while narration is playing.
  usePlayerStore.setState({ isPlaying: true })
  let onScreen = true
  // Following the line off screen scrolls; jsdom has no scrolling.
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => {
    const top = onScreen ? 100 : 5000
    return { top, bottom: top + 20, left: 0, right: 100, width: 100, height: 20, x: 0, y: top, toJSON: () => ({}) } as DOMRect
  })
  return {
    report: (visible: boolean) =>
      act(() => {
        onScreen = visible
        window.dispatchEvent(new Event('scroll'))
      }),
  }
}

describe('ReaderWithHighlight', () => {
  it('reads the active chunk from the store, not from a static prop', () => {
    usePlayerStore.setState({ chunkIndex: 1, offsetMs: 0 })
    const chunks = [chunk(0, sentenceOffsets), chunk(1, sentenceOffsets)]
    const entries = [entry(0, 6000, sentenceOffsets), entry(1, 6000, sentenceOffsets)]

    const { container } = render(
      <ReaderWithHighlight chapters={chapters} chunks={chunks} entries={entries} />,
    )

    // ReaderPane marks the narrated passage with data-active - the store's
    // chunkIndex (1), not chunks[0], has to be what drives that. Asserted on
    // the data attribute rather than a colour class so a restyle cannot fail
    // a test about where the reader is.
    const p0 = container.querySelector('#chunk-0')!
    const p1 = container.querySelector('#chunk-1')!
    expect(p0.getAttribute('data-active')).toBeNull()
    expect(p1.getAttribute('data-active')).toBe('true')
  })

  it('re-renders the active chunk when the store position changes after mount', () => {
    const chunks = [chunk(0, sentenceOffsets), chunk(1, sentenceOffsets)]
    const entries = [entry(0, 6000, sentenceOffsets), entry(1, 6000, sentenceOffsets)]
    const { container, rerender } = render(
      <ReaderWithHighlight chapters={chapters} chunks={chunks} entries={entries} />,
    )
    expect(container.querySelector('#chunk-0')!.getAttribute('data-active')).toBe('true')

    act(() => {
      usePlayerStore.setState({ chunkIndex: 1, offsetMs: 0 })
    })
    rerender(<ReaderWithHighlight chapters={chapters} chunks={chunks} entries={entries} />)

    expect(container.querySelector('#chunk-0')!.getAttribute('data-active')).toBeNull()
    expect(container.querySelector('#chunk-1')!.getAttribute('data-active')).toBe('true')
  })

  it('dims the passages around the narration only while it is playing', () => {
    // Regression: the store's chunkIndex is the saved place when nothing is
    // playing, and the halo dimmed around it regardless - so opening a book
    // greyed a block of the page that nobody was reading aloud.
    usePlayerStore.setState({ chunkIndex: 1, offsetMs: 0, isPlaying: false })
    const chunks = [0, 1, 2].map((i) => chunk(i, sentenceOffsets))
    const entries = [0, 1, 2].map((i) => entry(i, 6000, sentenceOffsets))
    const { container } = render(
      <ReaderWithHighlight chapters={chapters} chunks={chunks} entries={entries} />,
    )
    const dimmed = () => container.querySelectorAll('.text-ink-dim').length

    expect(dimmed()).toBe(0)
    act(() => {
      usePlayerStore.setState({ isPlaying: true })
    })
    expect(dimmed()).toBeGreaterThan(0)
  })

  it('passes the sentence computed from the active slot\'s offset and duration', () => {
    // Slot 0 has a 6000ms duration; 3100ms elapsed is just past the
    // halfway mark (character 16.5 of 33), which falls inside the second
    // sentence (offsets 16..33) - matching activeSentenceIndex directly.
    usePlayerStore.setState({ chunkIndex: 0, offsetMs: 3100 })
    const chunks = [chunk(0, sentenceOffsets)]
    const entries = [entry(0, 6000, sentenceOffsets)]

    render(<ReaderWithHighlight chapters={chapters} chunks={chunks} entries={entries} />)

    // Only the narrated run carries the marker now, so the sentence is
    // identified by what it says rather than by its position among spans.
    const active = screen.getAllByTestId('sentence')
    expect(active).toHaveLength(1)
    expect(active[0].textContent).toBe('Second sentence.')
  })

  it('degrades to no highlight, without crashing, for a chunk with no sentence offsets', () => {
    // A chunk that has audio but was never sentence-segmented (or wasn't at
    // ingest time) - activeSentenceIndex returns -1 for an empty offsets
    // array, and ReaderPane's ChunkSentences already renders a chunk with no
    // offsets as one plain, unmarked span, so there is nothing to mark active
    // and nothing should throw either.
    usePlayerStore.setState({ chunkIndex: 0, offsetMs: 1000 })
    const chunks = [chunk(0, [])]
    const entries = [entry(0, 6000, [])]

    render(<ReaderWithHighlight chapters={chapters} chunks={chunks} entries={entries} />)

    // With no offsets there is no sentence to mark, so nothing carries the
    // marker at all - and the text is still rendered in full.
    expect(screen.queryByTestId('sentence')).toBeNull()
    expect(screen.getByText('First sentence. Second sentence.')).toBeInTheDocument()
  })

  it('degrades sanely for a chunk with no generated audio (durationMs is null)', () => {
    // Ungenerated chunks still occupy a slot - buildTimeline gives them an
    // estimated duration from textLength rather than a null/zero one, so
    // there is always something positive for activeSentenceIndex to
    // apportion against, and the reader must not blow up pointed at one.
    usePlayerStore.setState({ chunkIndex: 0, offsetMs: 500 })
    const chunks = [chunk(0, sentenceOffsets)]
    const entries = [entry(0, null, sentenceOffsets)]

    render(<ReaderWithHighlight chapters={chapters} chunks={chunks} entries={entries} />)

    // Some sentence is marked active (index 0, at the very start of an
    // estimated ~600ms slot) rather than nothing being highlighted or the
    // render throwing.
    const sentences = screen.getAllByTestId('sentence')
    expect(sentences.some((n) => n.getAttribute('data-active') === 'true')).toBe(true)
  })

  it('degrades sanely when the store points at a chunk index absent from the manifest', () => {
    // The store's chunkIndex can momentarily point past what `entries`
    // covers (e.g. right after a voice switch swaps in a shorter live
    // manifest before the store catches up). No matching slot must mean no
    // highlight, not a crash.
    usePlayerStore.setState({ chunkIndex: 99, offsetMs: 0 })
    const chunks = [chunk(0, sentenceOffsets)]
    const entries = [entry(0, 6000, sentenceOffsets)]

    render(<ReaderWithHighlight chapters={chapters} chunks={chunks} entries={entries} />)

    expect(screen.queryByTestId('sentence')?.getAttribute('data-active')).not.toBe('true')
  })
})


describe('ReaderWithHighlight follow mode', () => {
  const chunks = [chunk(0, sentenceOffsets), chunk(1, sentenceOffsets)]
  const entries = [entry(0, 6000, sentenceOffsets), entry(1, 6000, sentenceOffsets)]
  const renderReader = () =>
    render(<ReaderWithHighlight chapters={chapters} chunks={chunks} entries={entries} />)

  it('offers no jump control while the narration is being followed', () => {
    // A permanent button that does nothing almost all of the time is worse
    // than no button.
    renderReader()
    expect(screen.queryByRole('button', { name: /back to the narration/i })).toBeNull()
  })

  it('offers one once the reader scrolls away, and takes them back', () => {
    // Off screen: the pill is the way back only when there is somewhere to go.
    const { report } = placeNarration()
    renderReader()
    act(() => {
      window.dispatchEvent(new Event('wheel'))
    })
    report(false)
    const jump = screen.getByRole('button', { name: /back to the narration/i })
    fireEvent.click(jump)
    expect(useReaderStore.getState().following).toBe(true)
    expect(screen.queryByRole('button', { name: /back to the narration/i })).toBeNull()
  })

  it('offers none while the audio is paused', () => {
    // Reported: the pill sat over the page after pausing, pointing at
    // narration that was not going anywhere.
    const { report } = placeNarration()
    renderReader()
    report(false)
    act(() => {
      usePlayerStore.setState({ isPlaying: false })
    })
    expect(screen.queryByRole('button', { name: /back to the narration/i })).toBeNull()
  })

  it('offers one when the line is off screen with follow mode still on', () => {
    // Reported: dragging the scroll bar - which no wheel or key reports -
    // left follow mode on, and the pill needed it off, so the narration
    // was out of sight with no way back to it.
    const { report } = placeNarration()
    renderReader()
    report(false)
    expect(useReaderStore.getState().following).toBe(true)
    expect(screen.getByRole('button', { name: /back to the narration/i })).toBeTruthy()
  })

  it('keeps the pill when the narrated line is momentarily missing', () => {
    // Reported: the pill hid on its own. A chapter in its own markup paints
    // its sentence after the reader re-renders, and the missing line was
    // taken for one on screen.
    const { report } = placeNarration()
    const { container } = renderReader()
    report(false)
    act(() => {
      container.querySelectorAll('[data-active="true"]').forEach((el) => el.removeAttribute('data-active'))
      window.dispatchEvent(new Event('scroll'))
    })
    expect(screen.getByRole('button', { name: /back to the narration/i })).toBeTruthy()
  })

})

describe('clicking the text', () => {
  it('offers "Play from here" and plays only when that is chosen', () => {
    // Reported: a click anywhere in a passage with audio started playing
    // from there at once, so every click meant for something else moved
    // the narration. Now the click asks.
    const play = vi.spyOn(usePlayerStore.getState(), 'play').mockImplementation(() => {})
    const chunks = [chunk(0, sentenceOffsets), chunk(1, sentenceOffsets)]
    const entries = [entry(0, 6000, sentenceOffsets), entry(1, 6000, sentenceOffsets)]
    const { container } = render(<ReaderWithHighlight chapters={chapters} chunks={chunks} entries={entries} />)

    fireEvent.click(container.querySelector('#chunk-1')!, { clientX: 40, clientY: 200 })
    expect(play).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Play from here' }))
    return vi.waitFor(() => {
      expect(play).toHaveBeenCalled()
      expect(usePlayerStore.getState().chunkIndex).toBe(1)
      expect(screen.queryByRole('button', { name: 'Play from here' })).toBeNull()
    })
  })
})

describe('ReaderWithHighlight narration rail', () => {
  const chunks = [chunk(0, sentenceOffsets), chunk(1, sentenceOffsets)]
  const entries = [entry(0, 6000, sentenceOffsets), entry(1, 6000, sentenceOffsets)]

  // A desktop window: the rail shows only where it fits beside the column,
  // and jsdom's window is 0px wide.
  beforeEach(() => {
    Object.defineProperty(document.documentElement, 'clientWidth', { value: 1440, configurable: true })
  })
  afterEach(() => {
    delete (document.documentElement as { clientWidth?: number }).clientWidth
  })


  it('stays out of the way while the narrated line is on screen', () => {
    // Beside the line it describes, it would be the same words twice.
    const { report } = placeNarration()
    render(<ReaderWithHighlight chapters={chapters} chunks={chunks} entries={entries} />)
    report(true)
    expect(screen.queryByText('First sentence.', { selector: 'aside *' })).toBeNull()
  })

  it('shows the spoken line once the passage scrolls away', () => {
    const { report } = placeNarration()
    const { container } = render(
      <ReaderWithHighlight chapters={chapters} chunks={chunks} entries={entries} />,
    )
    report(false)
    const rail = container.querySelector('aside')
    expect(rail).not.toBeNull()
    expect(rail!.textContent).toContain('First sentence.')
    // Labelled for what it uniquely answers - which line - and NOT with the
    // chapter, which the running head already names and the contents list
    // already marks.
    expect(rail!.textContent).toContain('Current line')
    expect(rail!.textContent).not.toContain('Chapter One')
  })

  it('takes the reader back to the narration when used', () => {
    const { report } = placeNarration()
    const { container } = render(
      <ReaderWithHighlight chapters={chapters} chunks={chunks} entries={entries} />,
    )
    act(() => {
      useReaderStore.getState().setFollowing(false)
    })
    report(false)
    fireEvent.click(container.querySelector('aside button')!)
    expect(useReaderStore.getState().following).toBe(true)
  })

  it('follows the narration to the next sentence', () => {
    const { report } = placeNarration()
    const { container } = render(
      <ReaderWithHighlight chapters={chapters} chunks={chunks} entries={entries} />,
    )
    report(false)
    act(() => {
      // Past the midpoint of a 6s chunk, so the second sentence is live.
      usePlayerStore.setState({ offsetMs: 4000 })
    })
    expect(container.querySelector('aside')!.textContent).toContain('Second sentence.')
  })

  it('renders nothing where nothing is laid out', () => {
    // Defaulting to "in view" means the fallback shows no extra chrome, which
    // is the right way to be wrong.
    const { container } = render(
      <ReaderWithHighlight chapters={chapters} chunks={chunks} entries={entries} />,
    )
    expect(container.querySelector('aside')).toBeNull()
  })
})


describe('ReaderWithHighlight avoids saying the same thing twice', () => {
  const chunks = [chunk(0, sentenceOffsets), chunk(1, sentenceOffsets)]
  const entries = [entry(0, 6000, sentenceOffsets), entry(1, 6000, sentenceOffsets)]


  it('keeps the pill at every width, rail up or not', () => {
    // It used to stand down above 1280, on the grounds that the margin rail
    // says the same thing better. It does - it shows the words as well as
    // leading back - but the two sit in opposite corners and the handover
    // depended on a breakpoint here agreeing with a CSS class in another
    // component. When that went wrong the only way back was invisible,
    // which is a far worse failure than saying it in two places.
    for (const railUp of [true, false]) {
      // The rail is up only where it fits beside the column; the narration
      // is off screen both times, which is when the pill is offered at all.
      Object.defineProperty(document.documentElement, 'clientWidth', { value: railUp ? 1440 : 0, configurable: true })
      const { report } = placeNarration()
      const { unmount } = render(
        <ReaderWithHighlight chapters={chapters} chunks={chunks} entries={entries} />,
      )
      act(() => {
        window.dispatchEvent(new Event('wheel'))
      })
      report(false)
      const pill = screen.getByRole('button', { name: /back to the narration/i })
      expect(pill.className, `rail ${railUp ? 'up' : 'down'}`).not.toMatch(/hidden/)
      unmount()
    }
  })

})

describe('ReaderWithHighlight marks', () => {
  it('puts the marks in the server HTML, not only after hydration', () => {
    // Regression: moving marks into a shared store made the reader render
    // the store's server snapshot, which is empty. Every hard load of a
    // marked book arrived with no highlights until the page hydrated -
    // seconds on a phone - and never if the script failed. The prop has to
    // carry the first render.
    const mark = {
      id: 'm1', chunkId: 'k0', start: 0, end: 15,
      colour: 'yellow' as const, style: 'highlight' as const, note: null,
    }
    const html = renderToString(
      <ReaderWithHighlight
        chapters={chapters}
        chunks={[chunk(0, sentenceOffsets)]}
        entries={[entry(0, 6000, sentenceOffsets)]}
        marks={[mark]}
      />,
    )
    expect(html).toContain('data-mark="m1"')
  })
})

describe('writing a note on a passage not yet marked', () => {
  it('saves the passage with the note, rather than dropping both', async () => {
    // Regression: selecting text, pressing the note button, typing and
    // pressing Save note did nothing at all - the note handler returned
    // early unless the passage was ALREADY marked. No request was sent, no
    // mark was made, and with no marks the Notes button never appeared,
    // so it looked like there was nowhere to see notes.
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ({
      ok: true,
      json: async () => ({
        id: 'new', chunkId: 'k0', start: 0, end: 15,
        colour: 'yellow', style: 'highlight', note: 'i like this',
      }),
    }))
    vi.stubGlobal('fetch', fetchMock)
    // jsdom has no layout, so a Range has no box to place the popover by.
    Range.prototype.getBoundingClientRect = () => new DOMRect(10, 200, 100, 20)

    const { container } = render(
      <ReaderWithHighlight
        chapters={chapters}
        chunks={[chunk(0, sentenceOffsets)]}
        entries={[entry(0, 6000, sentenceOffsets)]}
      />,
    )

    const piece = container.querySelector('[data-chunk-id="k0"]')!
    const range = document.createRange()
    range.selectNodeContents(piece)
    const selection = window.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)
    act(() => { document.dispatchEvent(new MouseEvent('mouseup')) })

    fireEvent.click(await screen.findByRole('button', { name: 'Add a note' }))
    fireEvent.change(screen.getByLabelText('Note'), { target: { value: 'i like this' } })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save note' }))
    })

    const created = fetchMock.mock.calls.find(
      ([url, init]) => url === '/api/marks' && init?.method === 'POST',
    )
    expect(created).toBeDefined()
    // Underlined, not filled: a note has to look different from a plain
    // highlight, or the reader cannot see where their notes are.
    expect(JSON.parse(String(created![1]?.body))).toMatchObject({
      chunkId: 'k0', note: 'i like this', style: 'underline',
    })
  })
})

describe('marking a passage', () => {
  it('draws the mark at once, before the save has come back', async () => {
    // Regression: an underline appeared late. The mark waited for its POST,
    // then refreshed the whole server page - every passage of the book
    // re-fetched and laid out again - before anything was drawn.
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})))
    Range.prototype.getBoundingClientRect = () => new DOMRect(10, 200, 100, 20)

    const { container } = render(
      <ReaderWithHighlight
        chapters={chapters}
        chunks={[chunk(0, sentenceOffsets)]}
        entries={[entry(0, 6000, sentenceOffsets)]}
      />,
    )
    const range = document.createRange()
    range.selectNodeContents(container.querySelector('[data-chunk-id="k0"]')!)
    window.getSelection()!.removeAllRanges()
    window.getSelection()!.addRange(range)
    act(() => { document.dispatchEvent(new MouseEvent('mouseup')) })

    fireEvent.click(await screen.findByRole('button', { name: 'Underline' }))
    expect(container.querySelector('[data-mark]')).not.toBeNull()
  })
})

describe('clicking a mark', () => {
  it('opens the mark without playing, and plays only when asked from there', () => {
    // Reported: clicking a highlight to remove it also jumped the narration
    // to it and started playing - the passage's click-to-listen fired along
    // with the mark's popover.
    usePlayerStore.setState({ chunkIndex: 1, offsetMs: 0, isPlaying: false })
    const mark = {
      id: 'm1', chunkId: 'k0', start: 0, end: 15,
      colour: 'yellow' as const, style: 'highlight' as const, note: null,
    }
    const { container } = render(
      <ReaderWithHighlight
        chapters={chapters}
        chunks={[chunk(0, sentenceOffsets), chunk(1, sentenceOffsets)]}
        entries={[entry(0, 6000, sentenceOffsets), entry(1, 6000, sentenceOffsets)]}
        marks={[mark]}
      />,
    )

    fireEvent.click(container.querySelector('[data-mark="m1"]')!)

    const popover = screen.getByRole('dialog', { name: 'Edit mark' })
    expect(usePlayerStore.getState().isPlaying).toBe(false)
    expect(usePlayerStore.getState().chunkIndex).toBe(1)

    // "Play from here" is the transport's own offer, not a button in the popover.
    expect(within(popover).queryByRole('button', { name: /play|listen/i })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Play from here' }))
    expect(usePlayerStore.getState().chunkIndex).toBe(0)
    expect(usePlayerStore.getState().isPlaying).toBe(true)
  })
})

describe('selecting a passage that is already marked', () => {
  it('reopens the existing mark instead of filing a second one', async () => {
    // Regression: dragging a new selection over words that already carried
    // a mark created a second row for the same range - clicking the mark
    // afterwards patched one of the two, so the colour change looked like
    // it "sometimes" worked. A selection landing on exactly the same
    // chunk, start and end as an existing mark must reopen that mark.
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ({
      ok: true,
      json: async () => ({}),
    }))
    vi.stubGlobal('fetch', fetchMock)
    Range.prototype.getBoundingClientRect = () => new DOMRect(10, 200, 100, 20)

    const mark = {
      id: 'm1', chunkId: 'k0', start: 0, end: 32,
      colour: 'yellow' as const, style: 'highlight' as const, note: null,
    }
    const { container } = render(
      <ReaderWithHighlight
        chapters={chapters}
        chunks={[chunk(0, sentenceOffsets)]}
        entries={[entry(0, 6000, sentenceOffsets)]}
        marks={[mark]}
      />,
    )

    const piece = container.querySelector('[data-chunk-id="k0"]')!
    const range = document.createRange()
    range.selectNodeContents(piece)
    const selection = window.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)
    act(() => { document.dispatchEvent(new MouseEvent('mouseup')) })

    expect(await screen.findByRole('dialog', { name: 'Edit mark' })).toBeInTheDocument()
    expect(fetchMock.mock.calls.some(([url, init]) => url === '/api/marks' && init?.method === 'POST')).toBe(
      false,
    )
  })
})

describe('selecting words in a passage with audio', () => {
  it('offers "Play from here" and plays from the start of the selection', () => {
    // Listening from a place in the text was only reachable through a mark,
    // so to hear a sentence you first had to highlight it. A plain selection
    // has to offer it too, and start where the selection starts - not at
    // the top of the passage.
    usePlayerStore.setState({ chunkIndex: 1, offsetMs: 0, isPlaying: false })
    Range.prototype.getBoundingClientRect = () => new DOMRect(10, 200, 100, 20)

    const { container } = render(
      <ReaderWithHighlight
        chapters={chapters}
        chunks={[chunk(0, sentenceOffsets), chunk(1, sentenceOffsets)]}
        entries={[entry(0, 6000, sentenceOffsets), entry(1, 6000, sentenceOffsets)]}
      />,
    )

    // "Second sentence." - characters 16 to 32 of passage 0.
    const walker = document.createTreeWalker(
      container.querySelector('[data-chunk-id="k0"]')!,
      NodeFilter.SHOW_TEXT,
    )
    const text = walker.nextNode() as Text
    expect(text.data).toBe('First sentence. Second sentence.')
    const range = document.createRange()
    range.setStart(text, 16)
    range.setEnd(text, 32)
    window.getSelection()!.removeAllRanges()
    window.getSelection()!.addRange(range)
    act(() => { document.dispatchEvent(new MouseEvent('mouseup')) })

    fireEvent.click(screen.getByRole('button', { name: 'Play from here' }))

    expect(usePlayerStore.getState().chunkIndex).toBe(0)
    // Second sentence of a 6s passage: well past the passage's start.
    expect(usePlayerStore.getState().offsetMs).toBeGreaterThan(1000)
    expect(usePlayerStore.getState().isPlaying).toBe(true)
    expect(screen.queryByRole('dialog', { name: 'Mark this passage' })).toBeNull()
  })
})

describe('a selection stored across two passages', () => {
  it('is recoloured, noted and removed as one, from either half', async () => {
    // Reported: a highlight that crossed a passage boundary was stored as
    // two marks, and clicking it on the page edited only the half clicked -
    // a colour change left the other half yellow, and Remove left it behind.
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ({ ok: true, json: async () => ({}) }))
    vi.stubGlobal('fetch', fetchMock)
    const half = (id: string, chunkId: string, start: number, end: number, note: string | null) => ({
      id, chunkId, start, end, colour: 'yellow' as const, style: 'highlight' as const, note,
    })
    const { container } = render(
      <ReaderWithHighlight
        chapters={chapters}
        chunks={[chunk(0, sentenceOffsets), chunk(1, sentenceOffsets)]}
        entries={[entry(0, 6000, sentenceOffsets), entry(1, 6000, sentenceOffsets)]}
        marks={[half('m1', 'k0', 16, 32, 'why'), half('m2', 'k1', 0, 15, null)]}
      />,
    )
    const calls = (method: string) =>
      fetchMock.mock.calls.filter(([, init]) => init?.method === method).map(([url]) => url).sort()

    // The note lives on the first half; opened from the second, it is there.
    fireEvent.click(container.querySelector('[data-mark="m2"]')!)
    expect(screen.getByRole('button', { name: 'Edit note' })).toBeDefined()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Green' }))
    })
    expect(calls('PATCH')).toEqual(['/api/marks/m1', '/api/marks/m2'])

    fireEvent.click(container.querySelector('[data-mark="m2"]')!)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Remove mark' }))
    })
    expect(calls('DELETE')).toEqual(['/api/marks/m1', '/api/marks/m2'])
    expect(container.querySelector('[data-mark]')).toBeNull()
  })
})
