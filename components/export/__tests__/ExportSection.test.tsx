import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { ExportSection } from '../ExportSection'
import { MP3_BYTES } from './mp3-fixture'

vi.mock('@/lib/log/client', () => ({ clientLog: vi.fn() }))

const chunks = [
  { chunkId: 'a', chapterId: 'ch0', durationMs: 1000 },
  { chunkId: 'b', chapterId: 'ch0', durationMs: 2000 },
]
const chapters = [{ chapterId: 'ch0', title: 'One' }]
const meta = { title: 'A Book', author: 'Jane' }

let created: string[] = []
let revoked: string[] = []

beforeEach(() => {
  created = []
  revoked = []
  vi.stubGlobal('URL', {
    createObjectURL: () => {
      const u = `blob:${created.length}`
      created.push(u)
      return u
    },
    revokeObjectURL: (u: string) => {
      revoked.push(u)
    },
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

const renderButton = (bytesForChunk: (id: string) => Promise<Blob | null>) =>
  render(
    <ExportSection
      meta={meta}
      chunks={chunks}
      chapters={chapters}
      bytesForChunk={bytesForChunk}
      readyMs={3000}
      rows={[]}
    />,
  )

// The M4B path of the Studio's Export (formerly ExportButton's own tests).
describe('ExportSection: M4B', () => {
  it('assembles every chunk and revokes the object URL afterwards', async () => {
    const bytesForChunk = vi.fn(async () => new Blob([MP3_BYTES]))
    renderButton(bytesForChunk)
    fireEvent.click(screen.getByRole('button', { name: /export/i }))
    await waitFor(() => expect(created).toHaveLength(1))
    expect(bytesForChunk).toHaveBeenCalledTimes(2)
    // Held open, the assembled book - up to ~300MB - stays pinned in memory
    // for the life of the tab.
    await waitFor(() => expect(revoked).toEqual(created))
  })

  it('names the download after the book', async () => {
    let downloadName: string | null = null
    const realCreate = document.createElement.bind(document)
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      const el = realCreate(tag)
      if (tag === 'a') {
        vi.spyOn(el as HTMLAnchorElement, 'click').mockImplementation(() => {
          downloadName = (el as HTMLAnchorElement).download
        })
      }
      return el
    })
    renderButton(async () => new Blob([MP3_BYTES]))
    fireEvent.click(screen.getByRole('button', { name: /export/i }))
    await waitFor(() => expect(downloadName).toBe('A Book - Jane.m4b'))
    vi.mocked(document.createElement).mockRestore()
  })

  it('warns before exporting a book with missing chunks, and waits for confirmation', async () => {
    const bytesForChunk = vi.fn(async (id: string) =>
      id === 'b' ? null : new Blob([MP3_BYTES]),
    )
    renderButton(bytesForChunk)
    fireEvent.click(screen.getByRole('button', { name: /export/i }))
    // Queried as a whole element: the numerals sit in their own tnum spans
    // (tabular figures, so a counting display does not jitter), which splits
    // the sentence across text nodes.
    // waitFor on the CONTENT, not findByRole: the collecting message also
    // carries role="status", so waiting merely for the role to exist
    // resolves on the wrong phase.
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('1 of 2 chunks'))
    expect(created).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: /export anyway/i }))
    await waitFor(() => expect(created).toHaveLength(1))
  })

  it('lets the reader back out of a partial export', async () => {
    renderButton(async (id: string) => (id === 'b' ? null : new Blob([MP3_BYTES])))
    fireEvent.click(screen.getByRole('button', { name: /export/i }))
    fireEvent.click(await screen.findByRole('button', { name: /cancel/i }))
    await waitFor(() => expect(screen.getByRole('button', { name: /export m4b/i })).toBeInTheDocument())
    expect(created).toHaveLength(0)
  })

  it('reports progress while collecting', async () => {
    let release: (v: Blob) => void = () => {}
    const bytesForChunk = vi.fn(
      () =>
        new Promise<Blob>((r) => {
          release = r
        }),
    )
    renderButton(bytesForChunk)
    fireEvent.click(screen.getByRole('button', { name: /export/i }))
    expect(await screen.findByRole('status')).toHaveTextContent('0 of 2')
    release(new Blob([MP3_BYTES]))
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('1 of 2'))
  })

  it('refuses when this device holds nothing at all', async () => {
    renderButton(async () => null)
    fireEvent.click(screen.getByRole('button', { name: /export/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/no audio/i)
    expect(created).toHaveLength(0)
  })

  it('surfaces a failure instead of leaving the button spinning', async () => {
    renderButton(async () => {
      throw new Error('disk on fire')
    })
    fireEvent.click(screen.getByRole('button', { name: /export/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/failed/i)
    // And the button comes back, so a transient failure is retryable.
    expect(screen.getByRole('button', { name: /export m4b/i })).toBeInTheDocument()
  })

  it('names the duration an export would include, and offers no M4B when there is none', () => {
    const { rerender } = render(
      <ExportSection
        meta={meta}
        chunks={chunks}
        chapters={chapters}
        bytesForChunk={async () => null}
        readyMs={125_000}
        rows={[]}
      />,
    )
    expect(screen.getByRole('button', { name: /export/i })).toHaveTextContent('2 min')

    // Zero is nothing generated: the option says so, in words, rather than
    // offering an export of "0 min".
    rerender(
      <ExportSection
        meta={meta}
        chunks={chunks}
        chapters={chapters}
        bytesForChunk={async () => null}
        readyMs={0}
        rows={[]}
      />,
    )
    const mp3 = screen.getByRole('radio', { name: /m4b audiobook/i })
    expect(mp3).toBeDisabled()
    expect(mp3).toHaveAccessibleDescription('Generate audio first')
  })
})
