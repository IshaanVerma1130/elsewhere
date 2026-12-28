import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen, fireEvent, act, within } from '@testing-library/react'
import { ChapterNav } from '../ChapterNav'
import { useReaderStore } from '@/stores/readerStore'
import { usePlayerStore } from '@/stores/playerStore'
import { TestBook } from '@/components/player/__tests__/TestBook'
import type { ManifestEntry } from '@/lib/player/manifest'

const chapters = Array.from({ length: 40 }, (_, i) => ({
  id: `c${i}`,
  index: i,
  title: `Chapter ${i}`,
}))

describe('ChapterNav', () => {
  it('still renders every chapter as a link to its anchor', () => {
    render(<ChapterNav chapters={chapters} />)
    expect(screen.getAllByRole('link')).toHaveLength(40)
    expect(screen.getByRole('link', { name: 'Chapter 39' })).toHaveAttribute(
      'href',
      '#chapter-39',
    )
  })

  it('marks the active chapter as the current page for assistive tech', () => {
    render(<ChapterNav chapters={chapters} activeId="c7" />)
    expect(screen.getByRole('link', { name: 'Chapter 7' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(screen.getByRole('link', { name: 'Chapter 8' })).not.toHaveAttribute(
      'aria-current',
    )
  })
})


describe('ChapterNav and follow mode', () => {
  beforeEach(() => {
    useReaderStore.setState({ following: true })
  })

  it('releases the page when the reader jumps to a chapter', () => {
    // Otherwise the jump lands, the narration is still somewhere else, and
    // the follow-scroll immediately drags them back - the chapter link would
    // look broken.
    render(<ChapterNav chapters={chapters} />)
    fireEvent.click(screen.getByRole('link', { name: 'Chapter 12' }))
    expect(useReaderStore.getState().following).toBe(false)
  })
})

describe('ChapterNav hierarchy', () => {
  const tree = [
    { id: 'p1', index: 0, title: 'PART 1', depth: 0 },
    { id: 'c1', index: 1, title: '4. Why Trade?', depth: 1 },
    { id: 's1', index: 2, title: 'A section', depth: 2 },
    { id: 'p2', index: 3, title: 'PART 2', depth: 0 },
  ]

  it('indents by the depth the book itself declares', () => {
    // A flat list states a part and the chapters inside it as equals, which
    // is exactly what a contents list exists not to do.
    render(<ChapterNav chapters={tree} />)
    const indent = (name: string) =>
      screen.getByRole('link', { name }).closest('li')!.style.paddingLeft
    expect(indent('PART 1')).toBe('0rem')
    expect(indent('4. Why Trade?')).toBe('0.75rem')
    expect(indent('A section')).toBe('1.5rem')
  })

  it('weights the top level more heavily than what sits under it', () => {
    // Indent alone is easy to miss at 13px, and the top level is the level a
    // reader scans for.
    render(<ChapterNav chapters={tree} />)
    expect(screen.getByRole('link', { name: 'PART 1' }).className).toMatch(/font-semibold/)
    expect(screen.getByRole('link', { name: '4. Why Trade?' }).className).not.toMatch(
      /font-semibold/,
    )
  })

  it('treats a book with no declared hierarchy as flat', () => {
    render(<ChapterNav chapters={[{ id: 'a', index: 0, title: 'Only' }]} />)
    expect(screen.getByRole('link', { name: 'Only' }).closest('li')!.style.paddingLeft).toBe('0rem')
  })

  it('still marks the active chapter whatever its depth', () => {
    render(<ChapterNav chapters={tree} activeId="c1" />)
    expect(screen.getByRole('link', { name: '4. Why Trade?' })).toHaveAttribute(
      'aria-current',
      'page',
    )
  })
})

describe('the chapter the narration is in', () => {
  const chapters = [
    { id: 'pref', index: 0, title: 'PREFACE' },
    { id: 'c1', index: 1, title: '1. Trading' },
    { id: 'c2', index: 2, title: '2. Psychology' },
  ]
  // Body starts at 27: the chunks before it are front matter, numbered but
  // never narrated.
  const starts = [
    { startIndex: 27, chapterId: 'pref', title: 'PREFACE' },
    { startIndex: 33, chapterId: 'c1', title: '1. Trading' },
    { startIndex: 54, chapterId: 'c2', title: '2. Psychology' },
  ]

  const row = (title: string) => screen.getByRole('link', { name: new RegExp(title, 'i') })

  it('marks the chapter holding the playhead', () => {
    // This list has always had an active treatment and the book page never
    // passed anything to trigger it, so it had never once rendered.
    usePlayerStore.setState({ chunkIndex: 40 })
    render(<ChapterNav chapters={chapters} starts={starts} />)

    expect(row('1. Trading').getAttribute('aria-current')).toBe('page')
    expect(row('1. Trading').className).toContain('bg-ground-active')
    expect(row('PREFACE').getAttribute('aria-current')).toBeNull()
  })

  it('moves when the narration moves', () => {
    usePlayerStore.setState({ chunkIndex: 40 })
    const { rerender } = render(<ChapterNav chapters={chapters} starts={starts} />)
    act(() => {
      usePlayerStore.setState({ chunkIndex: 60 })
    })
    rerender(<ChapterNav chapters={chapters} starts={starts} />)

    expect(row('2. Psychology').getAttribute('aria-current')).toBe('page')
    expect(row('1. Trading').getAttribute('aria-current')).toBeNull()
  })

  it('marks nothing when it has not been told where chapters begin', () => {
    // The state every caller was in before this: no starts, no marking,
    // rather than a confidently wrong first chapter.
    usePlayerStore.setState({ chunkIndex: 40 })
    const { container } = render(<ChapterNav chapters={chapters} />)
    expect(container.querySelectorAll('[aria-current="page"]')).toHaveLength(0)
  })
})

describe('chapter audio marks', () => {
  const chapters = [
    { id: 'ready', index: 0, title: 'Ready Chapter' },
    { id: 'partial', index: 1, title: 'Partial Chapter' },
  ]

  // 'ready': every passage generated. 'partial': one generated, one failed.
  const entries: ManifestEntry[] = [
    {
      chunkId: 'k1',
      chunkIndex: 0,
      chapterId: 'ready',
      storageKey: 's1',
      renditionId: 'r1',
      durationMs: 1000,
      textLength: 50,
      sentenceOffsets: [],
      status: 'ready',
    },
    {
      chunkId: 'k2',
      chunkIndex: 1,
      chapterId: 'ready',
      storageKey: 's2',
      renditionId: 'r2',
      durationMs: 1200,
      textLength: 60,
      sentenceOffsets: [],
      status: 'ready',
    },
    {
      chunkId: 'k3',
      chunkIndex: 2,
      chapterId: 'partial',
      storageKey: 's3',
      renditionId: 'r3',
      durationMs: 900,
      textLength: 40,
      sentenceOffsets: [],
      status: 'ready',
    },
    {
      chunkId: 'k4',
      chunkIndex: 3,
      chapterId: 'partial',
      storageKey: null,
      renditionId: null,
      durationMs: null,
      textLength: 30,
      sentenceOffsets: [],
      status: 'failed',
    },
  ]

  it('announces a fully generated chapter as voiced and a mixed one as partly voiced', () => {
    render(
      <TestBook initial={entries}>
        <ChapterNav chapters={chapters} />
      </TestBook>,
    )

    const readyRow = screen.getByText('Ready Chapter').closest('a')!
    expect(within(readyRow).getByText('Voiced')).toBeInTheDocument()

    const partialRow = screen.getByText('Partial Chapter').closest('a')!
    // The count, not just the word: the ring fills by the same share.
    expect(within(partialRow).getByText('Partly voiced, 1 of 2 passages')).toBeInTheDocument()
  })
})
