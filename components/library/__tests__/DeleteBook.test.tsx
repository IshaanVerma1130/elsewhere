import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { DeleteBook } from '../DeleteBook'

const push = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh: vi.fn() }) }))
vi.mock('@/lib/log/client', () => ({ clientLog: vi.fn() }))

const ok = () => new Response(JSON.stringify({ ok: true }), { status: 200 })

beforeEach(() => {
  push.mockClear()
  vi.stubGlobal('fetch', vi.fn(async () => ok()))
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const renderDelete = (over: Partial<Parameters<typeof DeleteBook>[0]> = {}) =>
  render(<DeleteBook bookId="b1" title="A Book" generatedCount={157} totalCount={448} {...over} />)

describe('DeleteBook', () => {
  it('does not destroy anything on a single click', async () => {
    // Hours of inference and the book itself. A one-click destroy next to
    // ordinary controls is a misclick away from unrecoverable.
    renderDelete()
    fireEvent.click(screen.getByRole('button', { name: /^delete book$/i }))
    expect(fetch).not.toHaveBeenCalled()
  })

  it('says what is about to be lost: the book, its notes and its audio', async () => {
    renderDelete()
    fireEvent.click(screen.getByRole('button', { name: /^delete book$/i }))
    const warning = await screen.findByRole('alert')
    expect(warning.textContent).toContain('A Book')
    expect(warning.textContent).toContain('all of its audio')
  })

  it('lets the reader back out', async () => {
    renderDelete()
    fireEvent.click(screen.getByRole('button', { name: /^delete book$/i }))
    fireEvent.click(await screen.findByRole('button', { name: /keep it/i }))
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /^delete book$/i })).toBeInTheDocument(),
    )
    expect(fetch).not.toHaveBeenCalled()
  })

  it('deletes the book and returns to the library', async () => {
    renderDelete()
    fireEvent.click(screen.getByRole('button', { name: /^delete book$/i }))
    fireEvent.click(await screen.findByRole('button', { name: /delete permanently/i }))

    await waitFor(() => expect(push).toHaveBeenCalledWith('/library'))
    const [url, init] = vi.mocked(fetch).mock.calls[0]
    expect(String(url)).toBe('/api/books/b1')
    expect((init as RequestInit).method).toBe('DELETE')
  })

  it('stays put and explains itself when the server refuses', async () => {
    // Navigating away on a failed delete would show a library that still has
    // the book in it, which reads as the app being broken rather than the
    // delete having failed.
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ error: 'nope' }), { status: 500 })),
    )
    renderDelete()
    fireEvent.click(screen.getByRole('button', { name: /^delete book$/i }))
    fireEvent.click(await screen.findByRole('button', { name: /delete permanently/i }))

    expect(await screen.findByText(/could not be deleted/i)).toBeInTheDocument()
    expect(push).not.toHaveBeenCalled()
  })

  it('cannot be fired twice while it is already running', async () => {
    let release: (r: Response) => void = () => {}
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((r) => { release = r })),
    )
    renderDelete()
    fireEvent.click(screen.getByRole('button', { name: /^delete book$/i }))
    const confirm = await screen.findByRole('button', { name: /delete permanently/i })
    fireEvent.click(confirm)
    fireEvent.click(confirm)
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1)
    release(ok())
  })
})
