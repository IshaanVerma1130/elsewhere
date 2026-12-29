import { describe, it, expect, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { RunningChapter } from '../RunningChapter'
import { usePlayerStore } from '@/stores/playerStore'
import { useReaderStore } from '@/stores/readerStore'

const starts = [
  { startIndex: 0, chapterId: 'c1', title: 'Chapter One' },
  { startIndex: 10, chapterId: 'c2', title: 'Chapter Two' },
]

afterEach(() => {
  useReaderStore.setState({ viewChapterId: null })
  usePlayerStore.setState({ chunkIndex: 0 })
})

describe('RunningChapter', () => {
  it('names the chapter on screen, not the one the narration is paused in', () => {
    // The head named the narration's chapter only. With nothing playing,
    // jumping to another chapter left it - and the contents list, which
    // shares the lookup - on the first chapter for good.
    usePlayerStore.setState({ chunkIndex: 0 })
    useReaderStore.setState({ viewChapterId: 'c2' })
    render(<RunningChapter starts={starts} />)
    expect(screen.getByText('Chapter Two')).toBeDefined()
  })
})
