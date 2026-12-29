import type { TransferEvent } from './upload-queue'

/**
 * P5-6 (Part 5 controller ruling): transfer events, and the local-cleared
 * signal, cross tabs over BroadcastChannel('audio-transfer') - relayed from
 * whichever tab holds the upload queue's Web Lock (UploadQueueHost), so
 * every OTHER open tab's own transfer store and player agree with it.
 *
 * A second channel, not `queue-signal.ts`'s 'audio-upload' one: that
 * channel carries commands INTO the queue (wake/resume/runEnded), read only
 * by the lock-holding tab. This one carries FACTS the queue already
 * resolved, read by every tab regardless of which one holds the lock -
 * mixing the two would mean either channel's listener has to guess which
 * kind of message just arrived.
 */

const CHANNEL_NAME = 'audio-transfer'

type RelayMessage = { type: 'transfer'; event: TransferEvent } | { type: 'local-cleared'; bookId: string }

let channel: BroadcastChannel | null = null

function getChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null
  if (!channel) channel = new BroadcastChannel(CHANNEL_NAME)
  return channel
}

/** Called by the queue-holding tab whenever it reports a transfer event to its own store. */
export function broadcastTransferEvent(event: TransferEvent): void {
  getChannel()?.postMessage({ type: 'transfer', event } satisfies RelayMessage)
}

/** Called by the queue-holding tab whenever it clears this book's local copies (UploadQueueHost.clearLocalCopiesIfIdle). */
export function broadcastLocalCleared(bookId: string): void {
  getChannel()?.postMessage({ type: 'local-cleared', bookId } satisfies RelayMessage)
}

/**
 * Applies transfer events and local-cleared signals broadcast by whichever
 * tab holds the upload queue - called once per tab, regardless of whether
 * THIS tab holds the lock (BroadcastChannel never delivers a tab's own
 * postMessage back to itself, so the lock-holding tab's own subscription is
 * a harmless no-op rather than a double-apply). Returns an unsubscribe.
 */
export function subscribeTransferRelay(
  applyTransfer: (event: TransferEvent) => void,
  applyLocalCleared: (bookId: string) => void,
): () => void {
  const ch = getChannel()
  if (!ch) return () => {}
  const handler = (message: MessageEvent<RelayMessage>) => {
    const data = message.data
    if (data.type === 'transfer') applyTransfer(data.event)
    else if (data.type === 'local-cleared') applyLocalCleared(data.bookId)
  }
  ch.addEventListener('message', handler)
  return () => ch.removeEventListener('message', handler)
}
