import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { MarksIndex } from '../MarksIndex'
import type { MarkRow } from '@/lib/reader/marks-index'

const row = (
  id: string,
  chunkIndex: number,
  colour: MarkRow['colour'] = 'pink',
  style: MarkRow['style'] = 'highlight',
): MarkRow => ({
  id, chunkIndex, start: 0, chapterTitle: 'One', text: `text ${id}`, note: null, colour, style,
})

describe('the notes index', () => {
  it('will not offer to play a passage this device has no audio for', () => {
    // A phone has the text and the marks and usually no audio. Listen must
    // say why it cannot - where it can be seen, and on a button that stays
    // in the tab order so the reason can be heard - rather than play
    // silence or nothing.
    const onListen = vi.fn()
    render(
      <MarksIndex rows={[row('a', 0), row('b', 1)]} playable={new Set([0])} onJump={vi.fn()} onListen={onListen} />,
    )
    const listens = screen.getAllByRole('button', { name: /listen/i })
    expect(listens[0].getAttribute('aria-disabled')).toBeNull()
    expect(listens[1].getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(listens[1])
    expect(onListen).not.toHaveBeenCalled()
    expect(screen.getByText(/no audio on this device/i)).toBeDefined()
  })

  it('shows every mark when the colour it was filtered to is gone', () => {
    // The index stays mounted inside the closed sheet, so the filter
    // outlived its marks: filter Pink, delete the only pink mark, reopen,
    // and the list was empty under "All" with no chip pressed.
    const props = { playable: new Set<number>(), onJump: vi.fn(), onListen: vi.fn() }
    const { rerender } = render(<MarksIndex rows={[row('a', 0), row('b', 1, 'yellow')]} {...props} />)
    fireEvent.click(screen.getByRole('button', { name: /pink/i }))
    rerender(<MarksIndex rows={[row('b', 1, 'yellow')]} {...props} />)
    expect(screen.getByText('text b')).toBeDefined()
    expect(screen.getByRole('button', { name: /all/i }).getAttribute('aria-pressed')).toBe('true')
  })

  it('separates underlines from highlights, with a mark that is both in each', () => {
    // Every row was drawn as a highlight, so underlined passages could not
    // be told apart from highlighted ones, let alone listed on their own.
    const props = { playable: new Set<number>(), onJump: vi.fn(), onListen: vi.fn() }
    render(
      <MarksIndex
        rows={[row('h', 0, 'pink', 'highlight'), row('u', 1, 'pink', 'underline'), row('b', 2, 'pink', 'both')]}
        {...props}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /^underlined/i }))
    expect(screen.queryByText('text h')).toBeNull()
    expect(screen.getByText('text u')).toBeDefined()
    expect(screen.getByText('text b')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: /^highlighted/i }))
    expect(screen.queryByText('text u')).toBeNull()
    expect(screen.getByText('text h')).toBeDefined()
    expect(screen.getByText('text b')).toBeDefined()
  })
})
