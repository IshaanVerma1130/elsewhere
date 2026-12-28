import 'fake-indexeddb/auto'
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, waitFor, act } from '@testing-library/react'
import { PlayerBar } from '../PlayerBar'
import { LocalAudioProvider, useLocalAudio } from '../LocalAudio'
import { openAudioStore } from '@/lib/audio/browser-store'
import { usePlayerStore } from '@/stores/playerStore'
import type { ManifestEntry } from '@/lib/player/manifest'

/**
 * In browser-storage mode the SERVER manifest reports every rendition with
 * a null storage key, because the bytes never reached it. This is exactly
 * what the page renders with.
 */
const unheld = (i: number): ManifestEntry => ({
  chunkId: `c${i}`,
  chunkIndex: i,
  chapterId: 'ch',
  storageKey: null,
  renditionId: null,
  durationMs: null,
  textLength: 100,
  sentenceOffsets: [],
  status: 'pending',
})

const entries = [unheld(0), unheld(1), unheld(2)]

beforeEach(async () => {
  HTMLMediaElement.prototype.play = vi.fn().mockResolvedValue(undefined)
  HTMLMediaElement.prototype.pause = vi.fn()
  HTMLMediaElement.prototype.load = vi.fn()
  usePlayerStore.setState({ chunkIndex: 0, offsetMs: 0, isPlaying: false, speed: 1, voiceId: 'af_heart' })

  const store = await openAudioStore()
  await store!.put({
    chunkId: 'c0',
    bookId: 'b1',
    providerId: 'kokoro',
    voiceId: 'af_heart',
    durationMs: 1000,
    bytes: new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/mpeg' }),
  })
})

const wrap = (node: React.ReactNode) => (
  <LocalAudioProvider enabled bookId="b1" providerId="kokoro" fallbackVoiceId="af_heart">
    {node}
  </LocalAudioProvider>
)

describe('audio this device is holding', () => {
  it('reaches the transport, which otherwise says there is none', async () => {
    // The reported bug: 23 segments in IndexedDB, and the transport saying
    // "No audio yet - generate some segments above". Three components build
    // a timeline from the manifest and only the reader applied the local
    // overlay, so the other two saw the server's honest "nothing here".
    render(
      wrap(
        <PlayerBar
          entries={entries}
          providerId="kokoro"
          initialVoiceId="af_heart"
          bookId="b1"
          initialPosition={{ chunkIndex: 0, offsetMs: 0 }}
        />,
      ),
    )

    await waitFor(() => expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument())
    expect(screen.queryByText(/No audio yet/i)).toBeNull()
  })

  it('lets go of the object URL for audio cleared from under it', async () => {
    // A cleared passage keeps its slot on the timeline, so the window of
    // chunks the transport holds URLs for does not move, and nothing else
    // would ever revoke this one: it would pin the deleted bytes, and stay
    // playable, for as long as the listener stayed near it.
    const created: string[] = []
    const revoked: string[] = []
    URL.createObjectURL = () => {
      const url = `blob:held/${created.length}`
      created.push(url)
      return url
    }
    URL.revokeObjectURL = (url: string) => void revoked.push(url)
    let refresh = () => {}
    function Refresh() {
      refresh = useLocalAudio().refresh
      return null
    }
    render(
      wrap(
        <>
          <PlayerBar
            entries={entries}
            providerId="kokoro"
            initialVoiceId="af_heart"
            bookId="b1"
            initialPosition={{ chunkIndex: 0, offsetMs: 0 }}
          />
          <Refresh />
        </>,
      ),
    )
    await waitFor(() => expect(created).toHaveLength(1))

    // What the studio's clear does: delete, then re-read the held set.
    await (await openAudioStore())!.deleteVoice('b1', 'kokoro', 'af_heart')
    act(() => refresh())

    await waitFor(() => expect(revoked).toEqual(created))
  })
})
