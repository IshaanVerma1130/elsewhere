import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useReaderView } from '../readerViewStore'

// A plain in-memory storage: the runner's own localStorage is not dependable.
beforeEach(() => {
  const m = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
  })
})

describe('which view a book opens in', () => {
  it("follows the account's default until that book is switched, and only that book", () => {
    const store = useReaderView.getState()
    store.configure('book-a', 'pages')
    expect(useReaderView.getState().view).toBe('pages')
    useReaderView.getState().setView('scroll')

    store.configure('book-b', 'pages')
    expect(useReaderView.getState().view).toBe('pages')

    store.configure('book-a', 'pages')
    expect(useReaderView.getState().view).toBe('scroll')
  })

  it('keeps the old per-browser choice for an account that has not chosen yet', () => {
    localStorage.setItem('reader:view', 'pages')
    useReaderView.getState().configure('book-a', null)
    expect(useReaderView.getState().view).toBe('pages')
  })
})
