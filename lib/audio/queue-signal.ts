import type { UploadQueue } from './upload-queue'

/**
 * Cross-tab wake/resume/runEnded for the upload queue (I2b, final review).
 *
 * The queue itself lives in whichever tab currently holds the
 * `audio-upload` Web Lock (UploadQueueHost) - and that tab is not
 * necessarily the one running generation. A runner that only ever called
 * `uploadQueue()` from the Web-Lock-holding tab's own module (the old
 * design) got `null` back in every OTHER tab and its resume()/wake() calls
 * were silent no-ops - "queue signals only exist in the Web-Lock-holding
 * tab". This module fixes that two ways: it calls the LOCAL queue if this
 * tab happens to hold it, AND it posts the same signal over a
 * BroadcastChannel that every tab's host listens on, so whichever tab
 * actually holds the queue hears about it regardless of which tab the
 * runner is in.
 *
 * Run-active itself is NOT one of these signals - see upload-queue.ts and
 * browser-store.ts: it is a heartbeat written straight to IndexedDB, which
 * needs no cross-tab delivery at all because every queue reads the same
 * database.
 */

type Signal = { type: 'wake' } | { type: 'resume'; bookId: string } | { type: 'runEnded'; bookId: string }

const CHANNEL_NAME = 'audio-upload'

let queue: UploadQueue | null = null
let channel: BroadcastChannel | null = null

/** Registers (or clears, with null) the queue this tab holds - called only by UploadQueueHost. */
export function setLocalQueue(q: UploadQueue | null): void {
  queue = q
}

/** For anything that wants to read the local queue directly, same as before. Null in every tab but the Web-Lock holder. */
export function uploadQueue(): UploadQueue | null {
  return queue
}

function getChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null
  if (!channel) channel = new BroadcastChannel(CHANNEL_NAME)
  return channel
}

export function wake(): void {
  queue?.wake()
  getChannel()?.postMessage({ type: 'wake' } satisfies Signal)
}

export function resume(bookId: string): void {
  queue?.resume(bookId)
  getChannel()?.postMessage({ type: 'resume', bookId } satisfies Signal)
}

/** A run for this book just ended - see UploadQueue.runEnded. */
export function runEnded(bookId: string): void {
  queue?.runEnded(bookId)
  getChannel()?.postMessage({ type: 'runEnded', bookId } satisfies Signal)
}

/**
 * Forwards signals posted by OTHER tabs to this tab's local queue, if any.
 * Called once by UploadQueueHost while it holds the Web Lock. Returns an
 * unsubscribe.
 */
export function subscribeSignals(): () => void {
  const ch = getChannel()
  if (!ch) return () => {}
  const handler = (event: MessageEvent<Signal>) => {
    const msg = event.data
    if (msg.type === 'wake') queue?.wake()
    else if (msg.type === 'resume') queue?.resume(msg.bookId)
    else if (msg.type === 'runEnded') queue?.runEnded(msg.bookId)
  }
  ch.addEventListener('message', handler)
  return () => ch.removeEventListener('message', handler)
}
