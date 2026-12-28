import { describe, it, expect } from 'vitest'
import { InMemoryAudioStore } from '@/lib/audio/browser-store'
import { clearLocalCopiesIfIdle } from '../UploadQueueHost'

describe('clearLocalCopiesIfIdle', () => {
  // R12c: a settle confirms ONE reservation's passages arrived, but a run for
  // a DIFFERENT voice of the same book can still be writing more at that
  // exact moment - deleting local copies then would erase audio the run's
  // own heartbeat says this device is still actively holding for playback.
  // Re-checked HERE, at delete time, rather than trusted from whenever the
  // settle event was reported.
  //
  // Verified this test fails (the book's copy is gone) when the heartbeat
  // re-check is removed and this deletes unconditionally on every settle.
  it('keeps local copies when a run heartbeat for the book is still fresh', async () => {
    const store = new InMemoryAudioStore()
    await store.put({
      chunkId: 'c0', bookId: 'b', providerId: 'kokoro', voiceId: 'af_heart',
      durationMs: 1000, bytes: new Blob([new Uint8Array(100)], { type: 'audio/mpeg' }),
    })
    // A run for another voice of this same book is still going.
    await store.markRunActive('b')

    await clearLocalCopiesIfIdle(store, 'b')

    expect(await store.get('c0', 'kokoro', 'af_heart')).not.toBeNull()
  })
})
