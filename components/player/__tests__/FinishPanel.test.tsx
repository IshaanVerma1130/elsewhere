import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, act, fireEvent } from '@testing-library/react'
import { FinishPanel } from '../FinishPanel'
import { usePlayerStore } from '@/stores/playerStore'
import { useSynthesisStore } from '@/stores/synthesisStore'

beforeEach(() => {
  usePlayerStore.setState({ justFinished: false })
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }))
  // jsdom 25 implements neither. Sheet calls them from an effect, so without
  // these the panel throws the moment it opens.
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open')
  }
})

afterEach(() => useSynthesisStore.setState({ handle: null }))

const props = {
  bookId: 'b1', meta: { title: 'Book', author: 'Author' }, starts: [],
  voiceName: 'Heart', narrationMs: 3_600_000,
}

describe('the end of a book', () => {
  it('appears when the last passage ends', () => {
    render(<FinishPanel {...props} alreadyFinished={false} />)
    act(() => usePlayerStore.getState().markFinished())
    expect(screen.getByRole('heading', { name: 'Book' })).toBeDefined()
  })

  it('does not fire again for a book already finished', () => {
    // Replaying the last line of a book you finished last week is not a
    // second ending.
    render(<FinishPanel {...props} alreadyFinished />)
    act(() => usePlayerStore.getState().markFinished())
    expect(screen.queryByRole('heading', { name: 'Book' })).toBeNull()
  })

  it('sends Export M4B to the Audio Studio, where the export now lives', () => {
    // It used to scroll to #export-controls, a row that no longer exists on
    // the page - the button closed the panel and then did nothing.
    const openStudio = vi.fn()
    useSynthesisStore.setState({
      handle: {
        bookId: 'b1',
        ready: 1,
        total: 1,
        voicedMs: 0,
        start: () => {},
        stop: () => {},
        openStudio,
      },
    })
    render(<FinishPanel {...props} alreadyFinished={false} />)
    act(() => usePlayerStore.getState().markFinished())
    fireEvent.click(screen.getByRole('button', { name: 'Export M4B' }))
    expect(openStudio).toHaveBeenCalled()
    expect(screen.queryByRole('heading', { name: 'Book' })).toBeNull()
  })
})
