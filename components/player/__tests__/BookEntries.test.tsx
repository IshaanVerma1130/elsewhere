import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, act } from '@testing-library/react'
import { useBookEntries, useBookEntriesValue } from '../BookEntries'
import { TestBook } from './TestBook'
import { ReaderWithHighlight } from '@/components/reader/ReaderWithHighlight'
import { usePlayerStore } from '@/stores/playerStore'
import type { ManifestEntry } from '@/lib/player/manifest'

// ReaderWithHighlight carries the marks layer, which refreshes the server
// component after a mark changes. No app router is mounted under test.
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))

const entry = (i: number, ms: number | null, offsets: { start: number; end: number }[] = []): ManifestEntry => ({
  chunkId: `k${i}`,
  chunkIndex: i,
  chapterId: 'ch0',
  storageKey: ms === null ? null : `key-${i}`,
  durationMs: ms,
  textLength: 32,
  sentenceOffsets: offsets,
  status: ms === null ? 'pending' : 'ready',
  renditionId: ms === null ? null : `r${i}`,
})

const TEXT = 'First sentence. Second sentence.'
const offsets = [
  { start: 0, end: 15 },
  { start: 16, end: 32 },
]
const initial = [entry(0, 6000, offsets), entry(1, null, offsets)]
const chapters = [{ id: 'ch0', index: 0, title: 'One' }]
const chunks = [
  { id: 'k0', chapterId: 'ch0', index: 0, rawText: TEXT, sentenceOffsets: offsets },
  { id: 'k1', chapterId: 'ch0', index: 1, rawText: TEXT, sentenceOffsets: offsets },
]

/** Stands in for PlayerBar: the surface that owns and replaces the entries. */
function Writer({ initial }: { initial: ManifestEntry[] }) {
  const [, setEntries] = useBookEntries(initial, 'b1')
  return (
    <button
      type="button"
      onClick={() => setEntries([entry(0, 6000, offsets), entry(1, 60_000, offsets)])}
      // Stands in for the manifest refresh landing.
    >
      refresh
    </button>
  )
}

function Peek({ fallback }: { fallback: ManifestEntry[] }) {
  const entries = useBookEntriesValue(fallback)
  return <span data-testid="count">{entries.filter((e) => e.durationMs !== null).length}</span>
}

beforeEach(() => {
  // The transport carries the page's book, which is when the player's copy of
  // the entries is the shared one.
  usePlayerStore.setState({
    chunkIndex: 1, offsetMs: 0, isPlaying: false, speed: 1, voiceId: 'v',
    book: {
      bookId: 'b1', providerId: 'kokoro', title: 'T', author: null, coverId: null,
      chapterStarts: [], initialVoiceId: 'v', initialPosition: { chunkIndex: 0, offsetMs: 0 }, autoplay: false,
    },
    entries: initial,
  })
})

describe('one shared copy of what audio exists', () => {
  // Three surfaces used to build their own timeline from the page-load
  // manifest while PlayerBar quietly kept a newer one. After a voice change
  // the reader apportioned its highlight with the OLD voice's durations
  // against the NEW voice's media time; and once the player learned to pick
  // up audio generated mid-session, the reader could not highlight any of it.
  it('hands every consumer the entries the owner last set', () => {
    render(
      <TestBook initial={initial}>
        <Writer initial={initial} />
        <Peek fallback={initial} />
      </TestBook>,
    )
    expect(screen.getByTestId('count').textContent).toBe('1')
    act(() => screen.getByRole('button', { name: 'refresh' }).click())
    expect(screen.getByTestId('count').textContent).toBe('2')
  })

  it('apportions the highlight against the durations the player is using', async () => {
    render(
      <TestBook initial={initial}>
        <Writer initial={initial} />
        <ReaderWithHighlight chapters={chapters} chunks={chunks} entries={initial} />
      </TestBook>,
    )

    // Identified by what the highlighted run says, because only the narrated
    // run carries the marker now - there is no list of sentence spans to
    // index into.
    const activeText = () =>
      document.querySelector('[data-testid="sentence"][data-active="true"]')?.textContent ?? null

    act(() => {
      usePlayerStore.setState({ chunkIndex: 1, offsetMs: 4000 })
    })
    // Chunk 1 has no audio in the page-load manifest, so buildTimeline gives
    // it an ESTIMATED width from its text length - tiny next to 4s, so the
    // highlight clamps to the final sentence.
    expect(activeText()).toBe('Second sentence.')

    act(() => screen.getByRole('button', { name: 'refresh' }).click())

    // The real chunk turns out to be 60s. 4s into it is the FIRST sentence,
    // and the reader only knows that because it is reading the same entries
    // the player is. Building its own from the page-load snapshot left the
    // highlight pinned to the end of the chunk while the narration was
    // still in its opening line.
    expect(activeText()).toBe('First sentence.')
  })

  it('falls back to its own state when rendered without a provider', () => {
    // Every one of these surfaces has to stand alone in a test.
    render(<Peek fallback={initial} />)
    expect(screen.getByTestId('count').textContent).toBe('1')
  })
})
