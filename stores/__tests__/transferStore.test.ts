import { describe, it, expect, beforeEach } from 'vitest'
import { useTransferStore } from '../transferStore'

// Fix round 1, issue 4 (controller ruling): two races clear(bookId) opened
// up once Cancel started actually removing a book's entry.
describe('useTransferStore', () => {
  beforeEach(() => {
    useTransferStore.setState({ byBook: {}, cleared: new Set() })
  })

  it('ignores a straggler queue event after Cancel, but not a fresh one, and never lets a queue event clobber a live download', () => {
    const { apply, begin, clear } = useTransferStore.getState()

    // (a) A book mid-upload, then Cancelled (tombstoned) - a straggler 409
    // from the request that was already in flight (e.g. 'no-reservation',
    // once the DELETE has landed) must not resurrect it.
    apply({ type: 'start', bookId: 'b1', chunkId: 'c1', total: 100, origin: 'queue' })
    clear('b1')
    apply({ type: 'blocked', bookId: 'b1', error: 'no-reservation', origin: 'queue' })
    expect(useTransferStore.getState().byBook.b1).toBeUndefined()

    // A genuinely NEW upload for the same book (Generate again, straight
    // to the cloud - which has no begin() call of its own) must still be
    // able to show progress: the queue's own 'start' lifts the tombstone.
    apply({ type: 'start', bookId: 'b1', chunkId: 'c2', total: 50, origin: 'queue' })
    expect(useTransferStore.getState().byBook.b1?.status).toBe('running')

    // (b) "Keep it on this device" begins a fresh DOWNLOAD for b2 - a
    // straggler queue event (queue events are always about an UPLOAD) must
    // not clobber it with upload-shaped state.
    begin('b2', 'down', 500)
    apply({ type: 'blocked', bookId: 'b2', error: 'no-reservation', origin: 'queue' })
    const b2 = useTransferStore.getState().byBook.b2
    expect(b2?.direction).toBe('down')
    expect(b2?.status).toBe('running')
    expect(b2?.error).toBeUndefined()
  })

  // Part 5 final review, I2: `done` entries are never removed, so the next
  // Generate-to-cloud run's first queue 'start' used to continue the old
  // move's entry - its finished list, doneBytes and totalBytes carried
  // over, and the panel printed the previous move's figures as this run's.
  // A 'done' download also swallowed every later upload event outright.
  it('starts a fresh entry when a queue start follows a finished transfer', () => {
    const { apply, begin } = useTransferStore.getState()

    begin('b1', 'up', 900)
    apply({ type: 'done', bookId: 'b1', chunkId: 'c1', total: 900 })
    apply({ type: 'settled', bookId: 'b1' })
    apply({ type: 'start', bookId: 'b1', chunkId: 'c9', total: 40, origin: 'queue' })
    expect(useTransferStore.getState().byBook.b1).toMatchObject({
      status: 'running', direction: 'up', totalBytes: 0, doneBytes: 0, finished: [],
    })

    begin('b2', 'down', 500)
    apply({ type: 'arrived', bookId: 'b2' })
    apply({ type: 'start', bookId: 'b2', chunkId: 'c9', total: 40, origin: 'queue' })
    expect(useTransferStore.getState().byBook.b2).toMatchObject({ status: 'running', direction: 'up' })
  })
})
