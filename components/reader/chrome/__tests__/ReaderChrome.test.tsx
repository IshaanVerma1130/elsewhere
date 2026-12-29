import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import { ReaderChrome } from '../ReaderChrome'
import { useReaderChrome } from '@/stores/readerChromeStore'
import { DEFAULT_READING } from '@/lib/reading-settings'

const store = new Map<string, string>()

beforeEach(() => {
  store.clear()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  })
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }))
  HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
    this.open = true
  })
  HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
    this.open = false
  })
  useReaderChrome.setState({ panel: null, pinned: false, resting: false })
})
afterEach(() => vi.unstubAllGlobals())

const props = () => ({
  title: '1984',
  chapters: [{ id: 'a', index: 0, title: 'I', depth: 0 }],
  starts: [{ startIndex: 0, chapterId: 'a', title: 'I' }],
  meta: { title: '1984', author: 'George Orwell' },
  reading: DEFAULT_READING,
  onAudio: vi.fn(),
})

describe('the reader’s chrome', () => {
  it('opens one panel at a time', () => {
    render(<ReaderChrome {...props()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Contents' }))
    expect(useReaderChrome.getState().panel).toBe('contents')
    fireEvent.click(screen.getByRole('button', { name: /^Notes/ }))
    expect(useReaderChrome.getState().panel).toBe('notes')
  })

  // Hiding the bar must never take it out of reach of the keyboard.
  it('stays in the tree and focusable while hidden', () => {
    render(<ReaderChrome {...props()} />)
    // Scroll down the page: the bar fades away.
    Object.defineProperty(window, 'scrollY', { value: 400, configurable: true })
    act(() => {
      fireEvent.scroll(window)
    })
    const nav = screen.getByRole('navigation', { name: 'Reader' })
    expect(nav).toHaveAttribute('data-shown', 'false')
    expect(nav).not.toHaveAttribute('hidden')
    const first = nav.querySelector<HTMLElement>('a,button')!
    first.focus()
    expect(document.activeElement).toBe(first)
  })

  it('routes Audio to the studio', () => {
    const p = props()
    render(<ReaderChrome {...p} />)
    fireEvent.click(screen.getByRole('button', { name: 'Audio' }))
    expect(p.onAudio).toHaveBeenCalled()
  })

  // A panel left open on one book must not greet the reader on the next:
  // the store outlives the page.
  it('closes its panel when the reader leaves the page', () => {
    const { unmount } = render(<ReaderChrome {...props()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Themes & settings' }))
    expect(useReaderChrome.getState().panel).toBe('settings')
    unmount()
    expect(useReaderChrome.getState().panel).toBeNull()
  })

  // The round menu button was left at full strength when the player's pill
  // sank into the page, so on a phone it was the one bright thing on a page
  // being read. It follows the pill, and a touch brings it back.
  it('sinks with the player’s pill and wakes on a touch', () => {
    render(<ReaderChrome {...props()} />)
    const menu = screen.getByRole('button', { name: 'Menu' })
    expect(menu).not.toHaveAttribute('data-resting')
    act(() => useReaderChrome.getState().setResting(true))
    expect(menu).toHaveAttribute('data-resting')
    fireEvent.pointerDown(menu)
    expect(useReaderChrome.getState().resting).toBe(false)
    expect(menu).not.toHaveAttribute('data-resting')
  })
})
