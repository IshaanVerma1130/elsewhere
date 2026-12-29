import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { AddEpubButton } from '../AddEpubButton'
import { uploadBook, DuplicateUploadError } from '@/lib/upload/client'

// Only uploadBook is replaced; the upload tells a duplicate from a failure
// by DuplicateUploadError, which must stay the real class.
vi.mock('@/lib/upload/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/upload/client')>()),
  uploadBook: vi.fn(),
}))
const refresh = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))

const epub = (name: string) => new File(['x'], name, { type: 'application/epub+zip' })

beforeEach(() => {
  vi.mocked(uploadBook).mockReset().mockResolvedValue({ id: 'id', similar: null })
  refresh.mockReset()
})

/** The input is hidden, so the test drives it the way the browser would. */
function choose(container: HTMLElement, files: File[]) {
  const input = container.querySelector('input[type="file"]') as HTMLInputElement
  Object.defineProperty(input, 'files', { value: files, configurable: true })
  fireEvent.change(input)
  return input
}

describe('choosing several books at once', () => {
  it('accepts a multiple selection', () => {
    const { container } = render(<AddEpubButton />)
    expect(container.querySelector('input[type="file"]')?.hasAttribute('multiple')).toBe(true)
  })

  it('uploads every one of them', async () => {
    const { container } = render(<AddEpubButton />)
    choose(container, [epub('a.epub'), epub('b.epub'), epub('c.epub')])
    await waitFor(() => expect(vi.mocked(uploadBook).mock.calls).toHaveLength(3))
    expect(vi.mocked(uploadBook).mock.calls.map((c) => (c[0] as File).name)).toEqual([
      'a.epub',
      'b.epub',
      'c.epub',
    ])
  })

  it('reads them one at a time', async () => {
    // Parsing is the expensive half and it runs on this thread. Two books
    // at once would stall the page, and the server may be a Pi.
    let inFlight = 0
    let overlapped = false
    vi.mocked(uploadBook).mockImplementation(async () => {
      inFlight += 1
      if (inFlight > 1) overlapped = true
      await Promise.resolve()
      inFlight -= 1
      return { id: 'id', similar: null }
    })

    const { container } = render(<AddEpubButton />)
    choose(container, [epub('a.epub'), epub('b.epub'), epub('c.epub')])
    await waitFor(() => expect(vi.mocked(uploadBook).mock.calls).toHaveLength(3))
    expect(overlapped).toBe(false)
  })

  it('carries on past a book it cannot read, and names it', async () => {
    // Losing three good books because the second was malformed would be
    // the worse failure - and the reader would have to work out which.
    vi.mocked(uploadBook).mockImplementation(async (f) => {
      if ((f as File).name === 'bad.epub') throw new Error('not a zip archive')
      return { id: 'id', similar: null }
    })

    const { container } = render(<AddEpubButton />)
    choose(container, [epub('a.epub'), epub('bad.epub'), epub('c.epub')])

    await waitFor(() => expect(screen.getByText(/bad\.epub/)).toBeDefined())
    expect(screen.getByText(/not a zip archive/)).toBeDefined()
    // The other two still went up.
    expect(vi.mocked(uploadBook).mock.calls).toHaveLength(3)
    expect(refresh).toHaveBeenCalledTimes(2)
  })

  it('says a failure in words, not only in the ring colour, and a duplicate is not one', async () => {
    // A crimson ring alone is invisible to anyone who cannot tell it from
    // the orange of work in progress, and left the zone still naming the
    // last stage ("Reading") over a book that was never added.
    vi.mocked(uploadBook).mockRejectedValueOnce(new Error('not a zip archive'))
    const { container } = render(<AddEpubButton />)
    choose(container, [epub('bad.epub')])

    await waitFor(() => expect(screen.getByRole('button', { name: /^Failed/ })).toBeDefined())
    expect(screen.getByRole('progressbar').getAttribute('aria-valuetext')).toMatch(/^Failed/)
    expect(screen.getByText(/not a zip archive/)).toBeDefined()

    // Already on the shelf is an answer, not a failure: no ring, no word.
    vi.mocked(uploadBook).mockRejectedValueOnce(
      new DuplicateUploadError({ id: 'b1', title: 'Dune' }),
    )
    choose(container, [epub('dune.epub')])
    await waitFor(() => expect(screen.getByText(/Already on your shelf/)).toBeDefined())
    expect(screen.queryByText('Failed')).toBeNull()
    expect(screen.queryByRole('progressbar')).toBeNull()
  })

  it('says so when nothing chosen was a book', async () => {
    const { container } = render(<AddEpubButton />)
    choose(container, [new File(['x'], 'notes.docx', { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' })])
    await waitFor(() => expect(screen.getByText(/This reader opens EPUB/i)).toBeDefined())
    expect(uploadBook).not.toHaveBeenCalled()
  })

  it('takes the EPUBs out of a mixed selection and reports the rest', async () => {
    const { container } = render(<AddEpubButton />)
    choose(container, [epub('a.epub'), new File(['x'], 'cover.jpg', { type: 'image/jpeg' })])
    await waitFor(() => expect(vi.mocked(uploadBook).mock.calls).toHaveLength(1))
    await waitFor(() => expect(screen.getByText(/1 file was not a book/i)).toBeDefined())
  })

  it('takes a whole drop anywhere on the page, not just the first file', async () => {
    render(<AddEpubButton />)
    fireEvent.drop(document, { dataTransfer: { files: [epub('a.epub'), epub('b.epub')], types: ['Files'] } })
    await waitFor(() => expect(vi.mocked(uploadBook).mock.calls).toHaveLength(2))
  })

  // Regression: the empty Library's button is replaced by the shelf's as
  // the first book lands. The rest of the selection went on unseen in the
  // old one, the new one sat idle and could start a second upload, and a
  // file dropped meanwhile was thrown away.
  it('keeps one upload across the button being replaced, and queues a drop made during it', async () => {
    let finishFirst: () => void = () => {}
    vi.mocked(uploadBook).mockImplementationOnce(
      () => new Promise((resolve) => (finishFirst = () => resolve({ id: 'a', similar: null }))),
    )
    const first = render(<AddEpubButton />)
    choose(first.container, [epub('a.epub')])
    first.unmount()

    render(<AddEpubButton />)
    expect(screen.getByRole('button', { name: /Reading/ })).toBeDefined()
    fireEvent.drop(document, { dataTransfer: { files: [epub('b.epub')], types: ['Files'] } })
    finishFirst()
    await waitFor(() => expect(vi.mocked(uploadBook).mock.calls.map((c) => (c[0] as File).name)).toEqual(['a.epub', 'b.epub']))
  })
})
