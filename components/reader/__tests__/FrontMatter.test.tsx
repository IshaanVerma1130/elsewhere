import { describe, it, expect, vi } from 'vitest'
import { render, screen, act } from '@testing-library/react'
import { FrontMatter } from '../FrontMatter'
import { useReaderChrome } from '@/stores/readerChromeStore'
import { useReaderView } from '@/stores/readerViewStore'

const chapters = [{ id: 'fm', index: 0, title: 'Front Matter' }]
const chunks = [
  { id: 'k0', chapterId: 'fm', index: 0, rawText: 'Founded in 1807, John Wiley & Sons.' },
]

function stubDialog() {
  HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
    this.open = true
  })
  HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
    this.open = false
  })
}

describe('FrontMatter', () => {
  it('keeps the publisher out of the way until Contents asks for it', () => {
    // There is no inline button any more: Pages hides everything above the
    // text, so the only way in that works in every view is the chrome's.
    stubDialog()
    render(<FrontMatter chapters={chapters} chunks={chunks} />)
    expect(screen.queryByText(/Founded in 1807/)).toBeNull()

    act(() => useReaderChrome.getState().open('opening'))
    expect(screen.getByText(/Founded in 1807/)).toBeDefined()
    act(() => useReaderChrome.getState().close())
    expect(screen.queryByText(/Founded in 1807/)).toBeNull()
  })

  it('says the text it reveals is not read aloud', () => {
    // It has no timeline slot and no play control, so without saying so the
    // only way to learn it is never narrated is to wait for it not to be.
    stubDialog()
    render(<FrontMatter chapters={chapters} chunks={chunks} />)
    act(() => useReaderChrome.getState().open('opening'))
    expect(screen.getByText(/not narrated/i)).toBeDefined()
    act(() => useReaderChrome.getState().close())
  })

  it('closing the sheet leaves the book in Pages', () => {
    // Regression: the sheet's pane started its own view watcher, and when
    // the sheet closed that unmounted and set pages: false, so a reader in
    // a spread was dropped into Scroll after looking at the copyright page.
    stubDialog()
    useReaderView.setState({ view: 'pages', pages: true })
    render(<FrontMatter chapters={chapters} chunks={chunks} />)
    act(() => useReaderChrome.getState().open('opening'))
    act(() => useReaderChrome.getState().close())
    expect(useReaderView.getState().pages).toBe(true)
  })
})
