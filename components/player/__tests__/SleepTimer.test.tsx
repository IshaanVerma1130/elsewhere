import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { SleepTimer } from '../SleepTimer'

describe('the sleep timer control', () => {
  it('shows how long is left once it is armed', () => {
    // A timer you cannot see is one you set twice. The icon alone says
    // nothing about whether it is running.
    render(
      <SleepTimer
        setting={{ kind: 'minutes', minutes: 15 }}
        remainingMs={9 * 60_000 + 30_000}
        onSet={vi.fn()}
        canStopAtChapter
      />,
    )
    expect(screen.getByRole('button', { name: /sleep timer, on/i }).textContent).toContain('10m')
  })

  it('traces the ring only when there is a total to count down from', () => {
    // `minutes` has a denominator, so a proportion exists. `chapter` does
    // not: its "total" would jump backwards every time the listener seeks,
    // so it keeps the "ch" label and draws nothing.
    const { rerender } = render(
      <SleepTimer
        setting={{ kind: 'minutes', minutes: 30 }}
        remainingMs={15 * 60_000}
        onSet={vi.fn()}
        canStopAtChapter
      />,
    )
    expect(screen.getByTestId('sleep-timer-ring')).toBeInTheDocument()

    rerender(
      <SleepTimer setting={{ kind: 'chapter' }} remainingMs={null} onSet={vi.fn()} canStopAtChapter />,
    )
    expect(screen.queryByTestId('sleep-timer-ring')).toBeNull()
  })

  it('only offers the end of a chapter when there is one to end at', () => {
    const onSet = vi.fn()
    const { rerender } = render(
      <SleepTimer setting={{ kind: 'off' }} remainingMs={null} onSet={onSet} canStopAtChapter={false} />,
    )
    fireEvent.click(screen.getByRole('button', { name: /set a sleep timer/i }))
    expect(screen.queryByRole('menuitem', { name: /end of chapter/i })).toBeNull()

    rerender(
      <SleepTimer setting={{ kind: 'off' }} remainingMs={null} onSet={onSet} canStopAtChapter />,
    )
    fireEvent.click(screen.getByRole('menuitem', { name: /end of chapter/i }))
    expect(onSet).toHaveBeenCalledWith({ kind: 'chapter' })
  })
})
