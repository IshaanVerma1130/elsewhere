import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { TransferPanel } from '../TransferPanel'
import type { BookTransfer } from '@/stores/transferStore'

const blockedTransfer: BookTransfer = {
  status: 'blocked',
  direction: 'up',
  totalBytes: 1000,
  doneBytes: 300,
  current: null,
  finished: [],
  error: 'reservation-exceeded',
}

describe('TransferPanel', () => {
  // Fix round 1, issue 1 (Critical): 'reservation-exceeded' had no entry in
  // BLOCK_COPY, so the reader saw the raw code "reservation-exceeded" on
  // screen instead of a sentence. Pins the real copy plus both of §6's
  // choices, and that the raw code itself never renders.
  it('shows a real sentence and both choices for a reservation-exceeded block, never the raw code', () => {
    render(
      <TransferPanel
        transfer={blockedTransfer}
        lines={[]}
        chapters={[]}
        showDone={false}
        active={false}
        reservationKind="move-to-cloud"
        resumingLeft={null}
        onCancel={() => {}}
        onDismiss={() => {}}
        onKeepOnDevice={() => {}}
        keepingOnDevice={false}
        choiceMessage={null}
      />,
    )

    expect(screen.getByText('This book has outgrown the space reserved for it.')).toBeDefined()
    expect(screen.queryByText('reservation-exceeded')).toBeNull()
    expect(screen.getByRole('link', { name: 'Free up space' })).toHaveProperty(
      'href',
      expect.stringContaining('/account#cloud-storage'),
    )
    expect(screen.getByRole('button', { name: 'Keep it on this device' })).toBeDefined()
    // The two choices already are the decision - no generic Cancel beside them.
    expect(screen.queryByRole('button', { name: /^Cancel/ })).toBeNull()
  })

  const panelProps = {
    chapters: [
      { id: 'ch1', title: 'One', depth: 0, startChunk: 0 },
      { id: 'ch2', title: 'Two', depth: 0, startChunk: 1 },
    ],
    lines: [
      { chunkId: 'c1', index: 0, opening: 'First passage' },
      { chunkId: 'c2', index: 1, opening: 'Second passage' },
    ],
    showDone: false,
    active: false,
    reservationKind: 'move-to-cloud',
    resumingLeft: null,
    onCancel: () => {},
    onDismiss: () => {},
    onKeepOnDevice: () => {},
    keepingOnDevice: false,
    choiceMessage: null,
  }

  // Part 5 final review, I3: the outbox drains in its own order, not reading
  // order, and the panel used to name `lines[finished.length]` - a count
  // into reading order - as the passage (and chapter) moving now. With c2
  // uploading first, it said "One" and "First passage".
  it('names the passage and chapter the transfer is actually moving', () => {
    const t: BookTransfer = {
      status: 'running', direction: 'up', totalBytes: 1000, doneBytes: 0,
      current: { chunkId: 'c2', loaded: 0, total: 500 }, finished: [],
    }
    render(<TransferPanel {...panelProps} transfer={t} />)
    expect(screen.getByText('Two')).toBeDefined()
    expect(screen.getByText('Second passage')).toBeDefined()
    expect(screen.queryByText('First passage')).toBeNull()
  })

  // Part 5 final review, I4: a failed download ends 'blocked' with nothing
  // left to abort. Its Cancel aborted a null controller and left the panel
  // up for good, hiding the move button that is the retry.
  it('offers Dismiss, not Cancel, for a download that has already stopped', () => {
    const t: BookTransfer = {
      status: 'blocked', direction: 'down', totalBytes: 1000, doneBytes: 200,
      current: null, finished: ['c1'], error: 'A passage arrived incomplete. Your book is still in the cloud; try again.',
    }
    render(<TransferPanel {...panelProps} transfer={t} />)
    expect(screen.getByRole('button', { name: 'Dismiss' })).toBeDefined()
    expect(screen.queryByRole('button', { name: /^Cancel/ })).toBeNull()
  })
})
