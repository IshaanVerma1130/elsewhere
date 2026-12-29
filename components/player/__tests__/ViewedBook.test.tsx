import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen, act } from '@testing-library/react'
import { BookSession, usePagePlayer, useViewedBook } from '../ViewedBook'
import { usePlayerStore } from '@/stores/playerStore'

const descriptor = (bookId: string) => ({
  bookId, providerId: 'kokoro', title: bookId, author: null, coverId: null,
  chapterStarts: [], initialVoiceId: 'v', initialPosition: { chunkIndex: 0, offsetMs: 0 },
})

/** What the reader shows for "where the narration is", and the click that hands it the transport. */
function Page() {
  const chunk = usePagePlayer((s) => s.chunkIndex)
  const viewed = useViewedBook()
  return (
    <>
      <span data-testid="chunk">{chunk}</span>
      <button onClick={() => viewed!.takeOver(7, 400)}>listen</button>
    </>
  )
}

const page = (bookId: string, saved: number) => (
  <BookSession
    bookId={bookId} providerId="kokoro" title={bookId} author={null} coverId={null}
    chapterStarts={[]} entries={[]} voiceId="v" position={{ chunkIndex: saved, offsetMs: 0 }}
  >
    <Page />
  </BookSession>
)

beforeEach(() => {
  usePlayerStore.getState().unloadBook()
})

describe('the transport outlives the page that started it', () => {
  // The bug this exists for would be a player that follows whichever book
  // page is open: browsing book B while A plays would silently swap A's
  // narration for B's, or paint A's position onto B's text.
  it('keeps the loaded book while another is only being viewed, and hands over on a click', () => {
    usePlayerStore.getState().loadBook(descriptor('A'), [], false)
    usePlayerStore.setState({ chunkIndex: 12, isPlaying: true })

    render(page('B', 3))

    // Browsing B changed nothing about what plays...
    expect(usePlayerStore.getState().book?.bookId).toBe('A')
    expect(usePlayerStore.getState().isPlaying).toBe(true)
    // ...and B's page shows B's saved place, not A's chunk 12.
    expect(screen.getByTestId('chunk').textContent).toBe('3')

    // A click on B's text is the only thing that takes the transport.
    act(() => screen.getByRole('button', { name: 'listen' }).click())
    const s = usePlayerStore.getState()
    expect([s.book?.bookId, s.chunkIndex, s.offsetMs, s.book?.autoplay]).toEqual(['B', 7, 400, true])
    expect(screen.getByTestId('chunk').textContent).toBe('7')
  })

  it('opens a book paused at its saved place when nothing is loaded', () => {
    render(page('B', 3))
    const s = usePlayerStore.getState()
    expect([s.book?.bookId, s.chunkIndex, s.isPlaying]).toEqual(['B', 3, false])
  })

  it('gives a paused book’s player to the book that is opened', () => {
    // Regression: A was loaded but paused, B was opened, and the pill's
    // Play button played A. Nothing is being heard, so nothing is
    // interrupted by B taking it - at B's saved place, still paused.
    usePlayerStore.getState().loadBook(descriptor('A'), [], false)
    usePlayerStore.setState({ chunkIndex: 12, isPlaying: false })
    render(page('B', 3))
    const s = usePlayerStore.getState()
    expect([s.book?.bookId, s.chunkIndex, s.isPlaying]).toEqual(['B', 3, false])
  })
})
