import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, within, act } from '@testing-library/react'
import { ReaderWithHighlight } from '../ReaderWithHighlight'
import { usePlayerStore } from '@/stores/playerStore'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))

// jsdom implements neither; Sheet calls them from an effect. close() also does
// what the platform does - hand focus back to whatever had it when the modal
// opened - because that is the behaviour under test; a dialog that is removed
// without close() ever running never does.
beforeAll(() => {
  let opener: Element | null = null
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    opener = document.activeElement
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    if (!this.hasAttribute('open')) return
    this.removeAttribute('open')
    if (opener instanceof HTMLElement && opener.isConnected) opener.focus()
    this.dispatchEvent(new Event('close'))
  }
})

const TEXT = 'First sentence. Second sentence.'
const chunks = [{ id: 'k0', chapterId: 'ch0', index: 0, rawText: TEXT, sentenceOffsets: [] }]
const entries = [
  {
    chunkId: 'k0', chunkIndex: 0, chapterId: 'ch0', storageKey: 'key-0', durationMs: 6000,
    textLength: TEXT.length, sentenceOffsets: [], status: 'ready' as const, renditionId: 'r0',
  },
]
const base = { colour: 'yellow' as const, style: 'highlight' as const, chunkId: 'k0' }

describe('a note glyph at the end of a noted mark', () => {
  it('appears once, only on the noted mark, adds no text, and opens the full note', () => {
    usePlayerStore.setState({ chunkIndex: 0, offsetMs: 0, isPlaying: false })
    const note = 'Compare this with the\nsecond chapter.'
    const { container } = render(
      <ReaderWithHighlight
        chapters={[{ id: 'ch0', index: 0, title: 'One' }]}
        chunks={chunks}
        entries={entries}
        marks={[
          { ...base, id: 'plain', start: 0, end: 5, note: null },
          { ...base, id: 'noted', start: 6, end: 14, note },
        ]}
      />,
    )

    // Counted through the text nodes, the piece must read exactly as the
    // chunk does: a glyph that carried text would shift every offset after it.
    expect(container.querySelector('[data-chunk-id="k0"]')!.textContent).toBe(TEXT)

    const anchor = screen.getByRole('button', { name: /^Note: / })
    expect(container.querySelectorAll('[data-note-anchor]')).toHaveLength(1)
    // It follows the words it belongs to.
    expect(anchor.previousElementSibling?.textContent).toBe('sentence')

    // Text selected elsewhere, then the anchor released over: the selection
    // popover must not open from a mouseup on the glyph.
    Range.prototype.getBoundingClientRect = () => new DOMRect(10, 200, 100, 20)
    const range = document.createRange()
    range.selectNodeContents(container.querySelector('[data-chunk-id="k0"]')!)
    window.getSelection()!.removeAllRanges()
    window.getSelection()!.addRange(range)
    fireEvent.mouseUp(anchor)
    expect(screen.queryByRole('dialog', { name: 'Edit mark' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Add a note' })).toBeNull()
    window.getSelection()!.removeAllRanges()

    anchor.focus()
    fireEvent.click(anchor)
    const sheet = screen.getByRole('dialog', { name: 'Note on this passage' })
    expect(sheet.querySelector('p')!.textContent).toBe(note)
    expect(within(sheet).getByText(/sentence/)).toBeDefined()
    // And neither seeked the book nor opened the mark's popover.
    expect(screen.queryByRole('dialog', { name: 'Edit mark' })).toBeNull()
    // Clicking the glyph would otherwise reach the passage's click-to-listen.
    expect(usePlayerStore.getState().isPlaying).toBe(false)

    // Closing hands focus back to the glyph it was opened from, and the
    // sheet is closed rather than torn out of the page mid-modal.
    fireEvent.click(within(sheet).getByRole('button', { name: 'Close' }))
    expect(sheet.hasAttribute('open')).toBe(false)
    expect(document.activeElement).toBe(anchor)
  })
})

// Not inline in a test: a failure before the end would leave a fetch that never
// resolves in place for every test after it.
afterEach(() => vi.unstubAllGlobals())

describe('adding a note to a mark that was already on the page', () => {
  it('shows the note glyph as soon as a note is added to an existing mark (it needed a reload)', async () => {
    // Regression: add a note to a mark, and its glyph appeared - then
    // vanished when the server component refreshed (in development, every
    // hot reload does), because useMarks reseeded its store from the new
    // server snapshot. That snapshot had been read before the note's PATCH
    // committed, so it had no note: the optimistic note was overwritten, and
    // the PATCH landing afterwards changed nothing on the page. Only a
    // reload showed it. A snapshot read before the commit can also arrive
    // AFTER the save's response, so the page holds its own edit until a
    // snapshot actually has it - a mark just created included, which would
    // otherwise vanish until a reload.
    usePlayerStore.setState({ chunkIndex: 0, offsetMs: 0, isPlaying: false })
    // The save is still in flight when the refreshed snapshot arrives.
    let finishSave = () => {}
    const created = { ...base, id: 'm2', start: 0, end: TEXT.length, style: 'highlight', note: null }
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: string, init?: RequestInit) =>
        init?.method === 'POST'
          ? Promise.resolve({ ok: true, json: async () => created })
          : new Promise((resolve) => { finishSave = () => resolve({ ok: true, json: async () => ({}) }) }),
      ),
    )
    const mark = { ...base, id: 'm1', start: 6, end: 14, note: null }
    const props = {
      chapters: [{ id: 'ch0', index: 0, title: 'One' }],
      chunks,
      entries,
    }
    const { container, rerender } = render(<ReaderWithHighlight {...props} marks={[mark]} />)
    expect(container.querySelector('[data-note-anchor]')).toBeNull()

    fireEvent.click(container.querySelector('[data-mark="m1"]')!)
    fireEvent.click(await screen.findByRole('button', { name: 'Add a note' }))
    fireEvent.change(screen.getByLabelText('Note'), { target: { value: 'a thought' } })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save note' }))
    })
    expect(container.querySelector('[data-note-anchor]')).not.toBeNull()

    // A new array, as a refreshed server component hands down.
    rerender(<ReaderWithHighlight {...props} marks={[{ ...mark }]} />)
    expect(container.querySelector('[data-note-anchor]')).not.toBeNull()

    // The save has landed, and a snapshot that was read before it still
    // has no note.
    await act(async () => finishSave())
    rerender(<ReaderWithHighlight {...props} marks={[{ ...mark }]} />)
    expect(container.querySelector('[data-note-anchor]')).not.toBeNull()

    // Once a snapshot has the note, the page takes the server's row.
    const noted = { ...mark, note: 'a thought' }
    rerender(<ReaderWithHighlight {...props} marks={[noted]} />)
    expect(container.querySelector('[data-note-anchor]')).not.toBeNull()

    // A mark made now, through the popover, whose POST has settled...
    Range.prototype.getBoundingClientRect = () => new DOMRect(10, 200, 100, 20)
    const range = document.createRange()
    range.selectNodeContents(container.querySelector('[data-chunk-id="k0"]')!)
    window.getSelection()!.removeAllRanges()
    window.getSelection()!.addRange(range)
    act(() => { document.dispatchEvent(new MouseEvent('mouseup')) })
    await act(async () => {
      fireEvent.click(await screen.findByRole('button', { name: 'Pink' }))
    })
    expect(container.querySelector('[data-mark="m2"]')).not.toBeNull()

    // ...is still there when a snapshot read before it was committed arrives.
    rerender(<ReaderWithHighlight {...props} marks={[{ ...noted }]} />)
    expect(container.querySelector('[data-mark="m2"]')).not.toBeNull()
  })
})
