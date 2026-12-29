import { describe, it, expect, vi } from 'vitest'
import { render, fireEvent } from '@testing-library/react'
import { useDismissFirst } from '../useDismissFirst'

function Page({ onText, overlay }: { onText: () => void; overlay: boolean }) {
  useDismissFirst()
  return (
    <>
      <div id="reading-root">
        <p onClick={onText}>It was a bright cold day in April.</p>
      </div>
      {overlay ? <div data-dismissable>Edit mark</div> : null}
    </>
  )
}

describe('a click on the book while a popup is open', () => {
  // A reader with the highlight popup, the player card or the menu open
  // clicks anywhere in the book to close it. That click used to fall
  // through to the text and start the narration from wherever it landed.
  it('only closes the popup; with nothing open, the same click listens from there', () => {
    const onText = vi.fn()
    const { rerender, getByText } = render(<Page onText={onText} overlay />)
    const text = getByText(/bright cold day/)
    fireEvent.pointerDown(text)
    fireEvent.click(text)
    expect(onText).not.toHaveBeenCalled()

    rerender(<Page onText={onText} overlay={false} />)
    fireEvent.pointerDown(text)
    fireEvent.click(text)
    expect(onText).toHaveBeenCalledTimes(1)
  })
})
