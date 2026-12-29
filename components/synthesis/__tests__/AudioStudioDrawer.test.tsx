import { describe, it, expect, vi, beforeEach } from 'vitest'
import { useState } from 'react'
import { render, screen, fireEvent, act } from '@testing-library/react'
import { AudioStudioDrawer } from '../AudioStudioDrawer'
import { PIPER_VOICES } from '@/lib/adapters/tts/piper-voices'
import { IDLE_RUN, useRunStore } from '@/stores/runStore'

// Esc, the focus trap, focus restore and the backdrop belong to Sheet and
// the platform, so nothing here tests them. What is left is what the
// studio itself decides.

beforeEach(() => {
  // jsdom 25 implements neither. Sheet calls them from an effect, so without
  // these the studio throws the moment it opens.
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open')
  }
  useRunStore.setState(IDLE_RUN)
})

const baseProps = {
  onClose: () => {},
  bookTitle: 'Book',
  ready: 23,
  total: 1105,
  running: false,
  voices: PIPER_VOICES,
  voiceId: PIPER_VOICES[0].id,
  onVoiceChange: () => {},
  providerId: 'piper',
  modelSizeLabel: '305MB',
  modelCached: true,
  onStart: () => {},
  onStop: () => {},
  onStopAndWait: async () => {},
  generateDisabled: false,
  generateDisabledReason: null,
  bookId: 'book-1',
  presence: { kind: 'no-audio' } as const,
  refreshPresence: () => {},
  onGenerateHereInstead: () => {},
  onFreeThisBrowsersCopy: () => {},
  cloudUsage: null,
  // Null keeps "Where it lives" unrendered for the tests below, which
  // predate Task 16A and are not about that section - Chrome verification
  // covers it (Part 5 controller ruling).
  bookHome: null,
  bookDeviceLabel: null,
  deviceAudioBytes: null,
  refreshStorage: () => {},
  generateStoreChoice: 'cloud' as const,
  onGenerateStoreChoice: () => {},
  cloudEstimateBytes: 0,
  generateFitError: null,
  // Task 16B: unused while bookHome is null above (WhereItLives - and so
  // the transfer panel - never mounts in these tests).
  transferLines: [],
  transferChapters: [],
  bookReservationKind: null,
  resumingLeft: null,
}

/** The drawer the way SynthesisPanel drives it: its own open state, closed by onClose. */
function Harness(props: Partial<React.ComponentProps<typeof AudioStudioDrawer>>) {
  const [open, setOpen] = useState(true)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Reopen
      </button>
      <AudioStudioDrawer {...baseProps} {...props} open={open} onClose={() => setOpen(false)} />
    </>
  )
}

/** Stands in for ExportControls: state that only survives if it stays mounted. */
function Collecting() {
  const [started, setStarted] = useState(false)
  return started ? (
    <p>Collecting audio</p>
  ) : (
    <button type="button" onClick={() => setStarted(true)}>
      Download M4B
    </button>
  )
}

/** Stands in for DeleteBook: armed is state, so it shows whether the foot remounted. */
function Arming() {
  const [armed, setArmed] = useState(false)
  return (
    <button type="button" onClick={() => setArmed(true)}>
      {armed ? 'Delete permanently' : 'Delete book'}
    </button>
  )
}

describe('AudioStudioDrawer', () => {
  it('keeps an export in progress when the studio is closed and reopened', () => {
    // Export collects all of the audio before it can write the file. Closing
    // the studio to go on reading must not throw that collection away,
    // which it would if the studio unmounted its contents on close.
    render(<Harness ready={1105} exportNode={<Collecting />} />)
    fireEvent.click(screen.getByRole('button', { name: 'Download M4B' }))
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    fireEvent.click(screen.getByRole('button', { name: 'Reopen' }))
    expect(screen.getByText('Collecting audio')).toBeInTheDocument()
  })

  it('shows Delete book in every state without opening More options', () => {
    // The owner asked for it at the foot, not folded away with the rest.
    for (const props of [{ ready: 0 }, { ready: 23, running: true }, { ready: 23 }, { ready: 1105 }]) {
      const { unmount } = render(<Harness {...props} deleteBookNode={<Arming />} />)
      expect(screen.getByRole('button', { name: 'More options' })).toHaveAttribute('aria-expanded', 'false')
      expect(screen.getByRole('button', { name: 'Delete book' })).toBeInTheDocument()
      unmount()
    }
  })

  it('never reopens with Delete book already armed', () => {
    render(<Harness deleteBookNode={<Arming />} />)
    fireEvent.click(screen.getByRole('button', { name: 'Delete book' }))
    expect(screen.getByRole('button', { name: 'Delete permanently' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    fireEvent.click(screen.getByRole('button', { name: 'Reopen' }))
    expect(screen.getByRole('button', { name: 'Delete book' })).toBeInTheDocument()
  })

  it('treats the voice as settled once there is audio: no voice choice outside More options', () => {
    // The owner's complaint: why show the voice choice again after a voice
    // has already made part of the book? Changing it is still possible, in
    // More options, where it says what it costs.
    render(<Harness ready={23} presence={{ kind: 'ok' }} />)
    expect(screen.queryByRole('radiogroup', { name: /choose a voice/i })).toBeNull()
    expect(screen.getAllByText(PIPER_VOICES[0].name).some((e) => e.tagName === 'DD')).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'More options' }))
    expect(screen.getByRole('radiogroup', { name: /choose a voice/i })).toBeInTheDocument()
  })

  it('stays open through the voice download and closes once audio is being made', () => {
    // Start can still be refused after the press (wrong device, no cloud
    // reservation, over quota) and the reason is printed in the Studio.
    // Regression: the Studio also shut as soon as the run began preparing,
    // so a first run's voice download - the slowest part, and the one that
    // can fail - happened out of sight, and its error with it.
    const onClose = vi.fn()
    const onStart = vi.fn() // a refused start: nothing reaches the run store
    const { rerender } = render(<AudioStudioDrawer {...baseProps} ready={0} open onClose={onClose} onStart={onStart} />)
    fireEvent.click(screen.getByRole('button', { name: 'Start' }))
    expect(onStart).toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()

    // Another book's run is not this one's.
    act(() => useRunStore.setState({ bookId: 'other-book', phase: 'generating' }))
    expect(onClose).not.toHaveBeenCalled()

    act(() => useRunStore.setState({ bookId: 'book-1', phase: 'preparing', modelProgress: 0.5 }))
    rerender(<AudioStudioDrawer {...baseProps} ready={0} running open onClose={onClose} onStart={onStart} />)
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByText(/downloading the .* voice · \d+ of \d+ MB \(50%\)/i)).toBeInTheDocument()

    act(() => useRunStore.setState({ phase: 'generating', modelProgress: null }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('says why the account cannot hold the book, on Set up', () => {
    // Regression: the quota refusal was printed where the reader no longer
    // was by the time they pressed start - a press that visibly did nothing
    // and gave no reason.
    render(<Harness ready={0} generateFitError={{ needed: 5e9, free: 1e6 }} />)
    const account = screen.getByRole('radio', { name: /in my account/i })
    expect(account).toBeDisabled()
    expect(account).toHaveTextContent(/needs about 4\.7 GB/i)
  })

  it('stays open when opened onto a run that is already going', () => {
    // The dock reopens the Studio mid-run to stop it or read its progress. A
    // run already under way is not a start, and must not shut the Studio
    // the moment it appears.
    useRunStore.setState({ bookId: 'book-1', phase: 'generating' })
    const onClose = vi.fn()
    render(<AudioStudioDrawer {...baseProps} running open onClose={onClose} />)
    expect(onClose).not.toHaveBeenCalled()
  })

  it('refuses to start when this device has nowhere to store the audio', () => {
    // Without this, Start stayed enabled while start() went on to block and
    // post its message behind this modal - a click that looked like it did
    // nothing.
    const onStart = vi.fn()
    render(<Harness ready={0} generateDisabled onStart={onStart} />)
    const button = screen.getByRole('button', { name: 'Start' })
    expect(button).toBeDisabled()
    expect(screen.getByText('This browser cannot store audio.')).toBeInTheDocument()
    fireEvent.click(button)
    expect(onStart).not.toHaveBeenCalled()
  })

  // Task 16A removed the old origin-wide "Storage" row (the cloud
  // StorageBand in "Where it lives" replaces it - see AudioStudioDrawer.tsx
  // and StorageBand.tsx). Verified this test fails (the row is found) when
  // that removal is reverted.
  it('no longer shows the old origin-wide storage row', () => {
    render(<Harness bookHome="device" cloudUsage={{ quotaBytes: 1, storedBytes: 0, reservedBytes: 0, freeBytes: 1 }} />)
    expect(screen.queryByText(/this browser:/i)).toBeNull()
  })

  it('offers Set up when this browser could not be checked, rather than waiting forever', () => {
    // Regression: presence stays null when the renditions read fails
    // (offline, a 5xx), and the Studio sat on "Checking this browser…"
    // with no way forward.
    render(<Harness ready={0} presence={null} presenceChecked />)
    expect(screen.getByRole('button', { name: 'Start' })).toBeInTheDocument()
  })

  it('says why Continue was refused for space, while paused', () => {
    // Regression: Paused showed no reason, so a refused press did nothing
    // visible, again and again.
    render(<Harness ready={23} presence={{ kind: 'ok' }} generateFitError={{ needed: 5e9, free: 1e6 }} />)
    expect(screen.getByText(/needs about 4\.7 GB/i)).toBeInTheDocument()
  })

  it('keeps a listen-only voice the book was made in, so the reader can return to it', () => {
    // Regression: Kokoro voices were filtered out of the only picker, so a
    // Kokoro book's own voice was not listed and one tap stranded its audio.
    const heart = { id: 'af_heart', name: 'Heart', description: 'American · listen only' }
    render(<Harness ready={23} presence={{ kind: 'ok' }} voices={[heart, ...PIPER_VOICES]} voiceId="af_heart" />)
    fireEvent.click(screen.getByRole('button', { name: 'More options' }))
    expect(screen.getByRole('radio', { name: /^Heart/ })).toHaveAttribute('aria-checked', 'true')
  })

  it('keeps a download going when More options is folded and opened again', () => {
    // Regression: folding More options unmounted the export mid-collection,
    // and a second press started a second whole-book collection.
    render(<Harness ready={23} presence={{ kind: 'ok' }} exportNode={<Collecting />} />)
    fireEvent.click(screen.getByRole('button', { name: 'More options' }))
    fireEvent.click(screen.getByRole('button', { name: 'Download M4B' }))
    fireEvent.click(screen.getByRole('button', { name: 'More options' }))
    fireEvent.click(screen.getByRole('button', { name: 'More options' }))
    expect(screen.getByText('Collecting audio')).toBeInTheDocument()
  })
})
