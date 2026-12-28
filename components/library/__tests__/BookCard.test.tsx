import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { BookCard } from '../BookCard'

vi.mock('../CardDelete', () => ({ CardDelete: () => null }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }) }))

const base = {
  id: 'b1',
  title: 'Frankenstein',
  author: 'Mary Shelley',
  chapterCount: 8,
  status: 'ready',
  cloth: 'navy' as const,
  coverImageId: null,
}

describe('what the shelf says about a book', () => {
  it('counts chapters on a book nobody has started', () => {
    // It used to print "448 segments", which is a fact about the pipeline.
    // Someone choosing a book off a shelf wants to know how long it is in
    // the book's own terms.
    render(<BookCard {...base} />)
    expect(screen.getByText(/8 chapters/i)).toBeDefined()
  })

  it('says how long is left once you have started it', () => {
    render(<BookCard {...base} inProgress resume={{ chapterTitle: 'Chapter 4', remainingMs: 18 * 60_000 }} />)
    expect(screen.getByText(/18 min left/)).toBeDefined()
    expect(screen.queryByText(/8 chapters/i)).toBeNull()
  })

  it('says "Finished" even when status is still ready', () => {
    // finishedAt outranks status: the pipeline can leave a book `ready`
    // (audio exists) long after a reader has heard the whole thing, and the
    // shelf must report what happened to THIS reader, not the pipeline's
    // state.
    render(<BookCard {...base} status="ready" finishedAt={new Date()} />)
    expect(screen.getByText(/Finished/)).toBeDefined()
    expect(screen.queryByText(/Ready to read/i)).toBeNull()
  })
})
