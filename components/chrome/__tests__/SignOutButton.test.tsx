import { describe, it, expect, vi, beforeEach } from 'vitest'

// The run is the run controller's; sign-out stops it through the controller.
const controller = vi.hoisted(() => ({ stopAndWait: (() => Promise.resolve()) as () => Promise<void> }))
vi.mock('@/lib/synthesis/run-controller', () => ({ stopAndWait: () => controller.stopAndWait() }))
import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react'
import { SignOutConfirm } from '../SignOutConfirm'
import { useRunStore, IDLE_RUN } from '@/stores/runStore'
import 'fake-indexeddb/auto'
import { IndexedDbAudioStore } from '@/lib/audio/browser-store'
import { UploadQueue, type SettleOutcome } from '@/lib/audio/upload-queue'
import { setLocalQueue } from '@/lib/audio/queue-signal'

// jsdom has no HTMLDialogElement.showModal/close; these stand in for the
// two things the component relies on: `open` toggling and the `close` event.
beforeEach(() => {
  useRunStore.setState(IDLE_RUN)
  setLocalQueue(null)
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
})

// The trigger is the first "Sign out" in the document; once open, the dialog's own confirm is a second.
const open = () => fireEvent.click(screen.getAllByRole('button', { name: 'Sign out' })[0])
const dialog = () => screen.getByRole('dialog')

describe('SignOutConfirm', () => {
  it('signs out only when the question is answered yes', async () => {
    const action = vi.fn(async () => {})
    render(<SignOutConfirm action={action} variant="head" />)

    open()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await act(async () => {})
    expect(action).not.toHaveBeenCalled()

    open()
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Sign out' }))
    await waitFor(() => expect(action).toHaveBeenCalledTimes(1))
  })

  it('stops a live generation and waits for it to end before signing out', async () => {
    // A run lives in this page's panel. Navigating to /signin aborts it
    // mid-passage, so the sign-out has to wait until the run is really over.
    let ended!: () => void
    const stopAndWait = vi.fn(() => new Promise<void>((resolve) => (ended = resolve)))
    controller.stopAndWait = stopAndWait
    useRunStore.setState({ ...IDLE_RUN, bookId: 'b1', ready: 10, total: 100, phase: 'generating' })
    const action = vi.fn(async () => {})
    render(<SignOutConfirm action={action} variant="head" />)

    open()
    expect(dialog().textContent).toContain('A book is still generating')
    fireEvent.click(screen.getByRole('button', { name: 'Stop and sign out' }))

    await waitFor(() => expect(stopAndWait).toHaveBeenCalledTimes(1))
    expect(action).not.toHaveBeenCalled()

    await act(async () => ended())
    await waitFor(() => expect(action).toHaveBeenCalledTimes(1))
  })

  it('waits for the stopped run\'s reservation to settle before signing out', async () => {
    // Regression: the sign-out POST went out alongside the settle that the
    // run's end triggers. The session was gone by the time the settle
    // landed, so it answered 401 and the book's cloud reservation stayed
    // live, refusing every other device a reservation for that book.
    const store = await IndexedDbAudioStore.open('t-signout-settle')
    let settled!: (o: SettleOutcome) => void
    const settle = vi.fn(() => new Promise<SettleOutcome>((resolve) => (settled = resolve)))
    const queue = new UploadQueue({ store, send: vi.fn() as never, deviceId: 'd', report: () => {}, settle })
    setLocalQueue(queue)
    const action = vi.fn(async () => {})
    render(<SignOutConfirm action={action} variant="head" />)

    queue.runEnded('b1') // what a cloud run's end signals
    await waitFor(() => expect(settle).toHaveBeenCalledTimes(1))
    open()
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Sign out' }))
    await act(async () => {})
    expect(action).not.toHaveBeenCalled()

    await act(async () => settled({ outcome: 'settled' }))
    await waitFor(() => expect(action).toHaveBeenCalledTimes(1))
  })
})
