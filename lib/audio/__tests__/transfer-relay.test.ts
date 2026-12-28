import { describe, it, expect, afterEach } from 'vitest'
import { subscribeTransferRelay, broadcastLocalCleared } from '../transfer-relay'
import type { TransferEvent } from '../upload-queue'

// P5-6 (Part 5 controller ruling): a transfer event, or the local-cleared
// signal, reported by whichever tab holds the upload queue must reach every
// OTHER open tab's own transfer store and window - simulated here with a
// second, independent BroadcastChannel('audio-transfer') instance standing
// in for that other tab, exactly as two real browser tabs would each hold
// their own channel of the same name.
describe('subscribeTransferRelay', () => {
  let unsubscribe: (() => void) | null = null

  afterEach(() => {
    unsubscribe?.()
    unsubscribe = null
  })

  it('applies a transfer event and a local-cleared signal posted by another tab', async () => {
    const applied: TransferEvent[] = []
    const cleared: string[] = []
    unsubscribe = subscribeTransferRelay(
      (event) => applied.push(event),
      (bookId) => cleared.push(bookId),
    )

    // Stands in for the tab holding the upload queue's Web Lock.
    const otherTab = new BroadcastChannel('audio-transfer')
    otherTab.postMessage({ type: 'transfer', event: { type: 'done', bookId: 'b1', chunkId: 'c1', total: 512 } })
    otherTab.postMessage({ type: 'local-cleared', bookId: 'b1' })

    // BroadcastChannel delivery is asynchronous even within one process.
    await new Promise((r) => setTimeout(r, 20))
    otherTab.close()

    expect(applied).toEqual([{ type: 'done', bookId: 'b1', chunkId: 'c1', total: 512 }])
    expect(cleared).toEqual(['b1'])
  })
})
