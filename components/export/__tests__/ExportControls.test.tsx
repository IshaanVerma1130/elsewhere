import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { ExportControls } from '../ExportControls'
import { MP3_BYTES } from './mp3-fixture'
import type { ManifestEntry } from '@/lib/player/manifest'

vi.mock('@/lib/log/client', () => ({ clientLog: vi.fn() }))

// The real hook needs a provider and IndexedDB. Tests that care about the
// browser store set `localAudio`; the default is "no store", which is what
// every other test here means by a server deployment.
const localAudio = vi.hoisted(() => ({
  value: { store: null as { get: (...a: unknown[]) => Promise<Blob | null> } | null },
}))
vi.mock('@/components/player/LocalAudio', async (orig) => ({
  ...(await orig<typeof import('@/components/player/LocalAudio')>()),
  useLocalAudio: () => ({
    enabled: true,
    unavailable: false,
    held: new Set<string>(),
    settled: true,
    refresh: () => {},
    lastStored: null,
    noteStored: () => {},
    ...localAudio.value,
    providerId: 'p',
    voiceId: 'v',
  }),
}))

// ExportControls asks which book it is in; null (the default) is "no page",
// where there is nothing to re-ask the server about.
const viewed = vi.hoisted(() => ({ value: null as { bookId: string } | null }))
vi.mock('@/components/player/ViewedBook', async (orig) => ({
  ...(await orig<typeof import('@/components/player/ViewedBook')>()),
  useViewedBook: () => viewed.value,
}))

const entry = (over: Partial<ManifestEntry> & { chunkId: string }): ManifestEntry => ({
  chunkIndex: 0,
  chapterId: 'ch0',
  storageKey: `k-${over.chunkId}`,
  renditionId: `r-${over.chunkId}`,
  durationMs: 1000,
  textLength: 100,
  sentenceOffsets: [],
  status: 'ready',
  ...over,
})

const chapters = [{ chapterId: 'ch0', title: 'One' }]
const meta = { title: 'A Book', author: null }

let created: string[] = []

beforeEach(() => {
  created = []
  localAudio.value = { store: null }
  viewed.value = null
  vi.stubGlobal('URL', {
    createObjectURL: () => {
      const u = `blob:${created.length}`
      created.push(u)
      return u
    },
    revokeObjectURL: () => {},
  })
  // jsdom does not implement navigation, so a real anchor click on a blob:
  // URL prints a stack to stderr on every export test. Stubbed so genuine
  // errors in this output stay visible. Tests that care about the click
  // spy on the element itself, which shadows this.
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('ExportControls', () => {
  it('fetches each generated chunk through the audio route', async () => {
    const fetchMock = vi.fn(
      async (_u: RequestInfo | URL) => new Response(MP3_BYTES, { status: 200 }),
    )
    vi.stubGlobal('fetch', fetchMock)

    render(
      <ExportControls
        meta={meta}
        chapters={chapters}
        fallback={[entry({ chunkId: 'a' }), entry({ chunkId: 'b', chunkIndex: 1 })]}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /export/i }))
    await waitFor(() => expect(created).toHaveLength(1))

    const urls = fetchMock.mock.calls.map(([u]) => String(u))
    expect(urls).toHaveLength(2)
    // Versioned by rendition id, so a regenerated chunk is not served from a
    // year-long immutable cache entry against an unchanged path.
    expect(urls[0]).toContain('/api/audio/')
    expect(urls[0]).toContain('v=r-a')
  })

  it('never requests a chunk that has no audio', async () => {
    const fetchMock = vi.fn(
      async (_u: RequestInfo | URL) => new Response(MP3_BYTES, { status: 200 }),
    )
    vi.stubGlobal('fetch', fetchMock)

    render(
      <ExportControls
        meta={meta}
        chapters={chapters}
        fallback={[
          entry({ chunkId: 'a' }),
          entry({ chunkId: 'b', chunkIndex: 1, storageKey: null, durationMs: null, status: 'pending' }),
        ]}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /export/i }))
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('1 of 2 chunks'))
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('skips one chunk rather than failing the export when an object is missing', async () => {
    // A single 404 among 448 sequential requests must not make a four-hour
    // render unexportable.
    const fetchMock = vi.fn(async (u: RequestInfo | URL) =>
      String(u).includes('k-b')
        ? new Response(null, { status: 404 })
        : new Response(MP3_BYTES, { status: 200 }),
    )
    vi.stubGlobal('fetch', fetchMock)

    render(
      <ExportControls
        meta={meta}
        chapters={chapters}
        fallback={[entry({ chunkId: 'a' }), entry({ chunkId: 'b', chunkIndex: 1 })]}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /export/i }))
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('1 of 2 chunks'))
    fireEvent.click(screen.getByRole('button', { name: /export anyway/i }))
    await waitFor(() => expect(created).toHaveLength(1))
  })

  it('exports a cloud book from the server when this browser holds none of its audio', async () => {
    // Regression: the book page mounts the browser store for every book, so
    // `local.store` is non-null even when this browser holds nothing. The
    // export asked only that empty store, got null for every chunk, and
    // exported nothing - the server path was unreachable.
    const storeGet = vi.fn(async () => null)
    localAudio.value = { store: { get: storeGet } }
    const fetchMock = vi.fn(
      async (_u: RequestInfo | URL) => new Response(MP3_BYTES, { status: 200 }),
    )
    vi.stubGlobal('fetch', fetchMock)

    render(
      <ExportControls
        meta={meta}
        chapters={chapters}
        fallback={[entry({ chunkId: 'a' }), entry({ chunkId: 'b', chunkIndex: 1 })]}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /export/i }))
    await waitFor(() => expect(created).toHaveLength(1))

    expect(storeGet).toHaveBeenCalled()
    expect(fetchMock.mock.calls.map(([u]) => String(u))).toEqual([
      expect.stringContaining('v=r-a'),
      expect.stringContaining('v=r-b'),
    ])
  })

  it('exports from a fresh manifest when the page copy predates the last passages (stale manifest offered a partial book)', async () => {
    // Regression: the shared entries refresh at most every ten seconds, so a
    // cloud book that had just finished still showed its last passage with no
    // storage key. The export found no bytes for it and asked "only part of
    // this book" about a book that was whole.
    viewed.value = { bookId: 'b1' }
    const fetchMock = vi.fn(async (u: RequestInfo | URL) =>
      String(u).includes('/manifest')
        ? Response.json({ entries: [entry({ chunkId: 'a' }), entry({ chunkId: 'b', chunkIndex: 1 })] })
        : new Response(MP3_BYTES, { status: 200 }),
    )
    vi.stubGlobal('fetch', fetchMock)

    render(
      <ExportControls
        meta={meta}
        chapters={chapters}
        fallback={[
          entry({ chunkId: 'a' }),
          entry({ chunkId: 'b', chunkIndex: 1, storageKey: null, renditionId: null, durationMs: null }),
        ]}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /export/i }))
    await waitFor(() => expect(created).toHaveLength(1))

    expect(screen.queryByText(/only part of this book/i)).toBeNull()
  })

  it('shows only the duration of audio actually generated, not the whole book estimate', () => {
    render(
      <ExportControls
        meta={meta}
        chapters={chapters}
        fallback={[
          entry({ chunkId: 'a', durationMs: 120_000 }),
          entry({
            chunkId: 'b',
            chunkIndex: 1,
            storageKey: null,
            durationMs: null,
            status: 'pending',
            textLength: 10_000,
          }),
        ]}
      />,
    )
    // Only chunk 'a's 120s counts. If this summed every slot's timeline
    // width instead of just the generated ones - the way the scrubber lays
    // out an ungenerated chunk's estimated span - the long pending chunk's
    // ~180s estimate would push the total to 5 min instead of 2.
    expect(screen.getByRole('button', { name: /export/i })).toHaveTextContent('2 min')
  })
})
