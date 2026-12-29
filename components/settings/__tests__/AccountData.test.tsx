import { describe, it, expect, vi, beforeAll } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { AccountData } from '../AccountData'

vi.mock('@/lib/audio/browser-store', () => ({ openAudioStore: vi.fn(async () => null) }))

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open')
  }
})

describe('deleting an account', () => {
  it('asks once more in a sheet, and only the sheet deletes', async () => {
    // Regression: typing the word and pressing the button deleted the
    // account at once, with no sheet saying what goes and no word that it
    // had worked. The button must only open the sheet.
    const fetchMock = vi.fn(async () => new Response('{"ok":true}', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    vi.stubGlobal('location', { ...window.location, assign: vi.fn() })
    render(<AccountData email="me@example.com" />)
    fireEvent.change(screen.getByLabelText(/type .delete. to confirm/i), { target: { value: 'delete' } })
    fireEvent.click(screen.getByRole('button', { name: /delete my account/i }))

    expect(fetchMock).not.toHaveBeenCalled()
    expect(screen.getByText(/this cannot be undone\./i)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/account', { method: 'DELETE' }))
    expect(await screen.findByText(/everything on the server is gone/i)).toBeInTheDocument()
    vi.unstubAllGlobals()
  })

  it('will not fire until the word is typed', () => {
    // A confirm() is dismissed reflexively. Typing the word is the
    // smallest amount of deliberateness an irreversible action deserves,
    // and this is the assertion that the gate is real rather than decorative.
    render(<AccountData email="me@example.com" />)
    const button = screen.getByRole('button', { name: /delete my account/i })
    const field = screen.getByLabelText(/type .delete. to confirm/i)

    expect(button).toBeDisabled()

    fireEvent.change(field, { target: { value: 'delet' } })
    expect(button).toBeDisabled()

    fireEvent.change(field, { target: { value: ' Delete ' } })
    expect(button).toBeEnabled()
  })
})
