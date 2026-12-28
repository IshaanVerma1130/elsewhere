import { describe, it, expect, beforeEach } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'
import { useBlobUrls } from '../useBlobUrls'
import { InMemoryAudioStore } from '@/lib/audio/browser-store'

let created: string[] = []
let revoked: string[] = []
let nextId = 0

async function storeWith(count: number) {
  const store = new InMemoryAudioStore()
  for (let i = 0; i < count; i++) {
    await store.put({
      chunkId: `c${i}`,
      bookId: 'b1',
      providerId: 'kokoro',
      voiceId: 'af_heart',
      durationMs: 1000,
      bytes: new Blob([new Uint8Array([i])]),
    })
  }
  return store
}

const args = (store: InMemoryAudioStore | null, around: number) => ({
  store,
  providerId: 'kokoro',
  voiceId: 'af_heart',
  chunkIdAt: (i: number) => (i >= 0 ? `c${i}` : null),
  offsets: [-1, 0, 1, 2],
  around,
})

beforeEach(() => {
  created = []
  revoked = []
  nextId = 0
  // Assigned over the setup polyfill rather than stubbed: vi.unstubAllGlobals
  // runs BEFORE Testing Library unmounts, so a stub would be gone by the time
  // the hook's cleanup revokes anything.
  URL.createObjectURL = () => {
    const url = `blob:${nextId++}`
    created.push(url)
    return url
  }
  URL.revokeObjectURL = (url: string) => {
    revoked.push(url)
  }
})

describe('useBlobUrls', () => {
  it('returns the same string for repeated calls', async () => {
    // THE reason this hook exists. useAudiobookPlayer compares src strings as
    // an identity check in four places; a fresh URL per call makes the
    // stale-timeupdate guard permanently unequal, every timeupdate is dropped
    // and the scrubber freezes while audio plays.
    const store = await storeWith(4)
    const { result } = renderHook(() => useBlobUrls(args(store, 0)))
    await waitFor(() => expect(result.current.resolveSrc(0)).not.toBeNull())
    expect(result.current.resolveSrc(0)).toBe(result.current.resolveSrc(0))
  })

  it('creates one object URL per chunk, not one per call', async () => {
    const store = await storeWith(4)
    const { result } = renderHook(() => useBlobUrls(args(store, 0)))
    await waitFor(() => expect(result.current.resolveSrc(0)).not.toBeNull())
    const before = created.length
    result.current.resolveSrc(0)
    result.current.resolveSrc(0)
    result.current.resolveSrc(0)
    expect(created.length).toBe(before)
  })

  it('resolves synchronously, because the player calls it inside an event handler', async () => {
    const store = await storeWith(4)
    const { result } = renderHook(() => useBlobUrls(args(store, 0)))
    await waitFor(() => expect(result.current.resolveSrc(0)).not.toBeNull())
    // Not a promise - the stale-timeupdate guard cannot await anything.
    expect(typeof result.current.resolveSrc(0)).toBe('string')
  })

  it('returns null for a chunk outside the warm window, then fills it in', async () => {
    const store = await storeWith(30)
    const { result, rerender } = renderHook(({ at }: { at: number }) => useBlobUrls(args(store, at)), {
      initialProps: { at: 0 },
    })
    await waitFor(() => expect(result.current.resolveSrc(0)).not.toBeNull())
    expect(result.current.resolveSrc(20)).toBeNull()
    rerender({ at: 20 })
    await waitFor(() => expect(result.current.resolveSrc(20)).not.toBeNull())
  })

  it('revokes URLs that fall out of the window', async () => {
    // Unbounded, 448 live object URLs pin the whole ~300MB book in memory
    // across a single listen.
    const store = await storeWith(30)
    const { result, rerender } = renderHook(({ at }: { at: number }) => useBlobUrls(args(store, at)), {
      initialProps: { at: 0 },
    })
    await waitFor(() => expect(result.current.resolveSrc(0)).not.toBeNull())
    const first = result.current.resolveSrc(0)!
    rerender({ at: 20 })
    await waitFor(() => expect(revoked).toContain(first))
  })

  it('never revokes the chunk being played or the one preloading behind it', async () => {
    // Revoking a URL an <audio> element still names breaks playback outright.
    const store = await storeWith(30)
    const { result, rerender } = renderHook(({ at }: { at: number }) => useBlobUrls(args(store, at)), {
      initialProps: { at: 4 },
    })
    await waitFor(() => expect(result.current.resolveSrc(5)).not.toBeNull())
    const next = result.current.resolveSrc(5)!
    rerender({ at: 5 })
    await waitFor(() => expect(result.current.resolveSrc(5)).toBe(next))
    expect(revoked).not.toContain(next)
  })

  it('drops and re-creates a URL when its chunk is regenerated', async () => {
    // The blob-mode twin of the ?v=renditionId bug: without this the element
    // keeps playing the previous render of a chunk forever.
    const store = await storeWith(4)
    const { result } = renderHook(() => useBlobUrls(args(store, 0)))
    await waitFor(() => expect(result.current.resolveSrc(0)).not.toBeNull())
    const before = result.current.resolveSrc(0)!
    act(() => {
      result.current.invalidate('c0')
    })
    await waitFor(() => expect(result.current.resolveSrc(0)).not.toBe(before))
    expect(revoked).toContain(before)
  })

  it('revokes everything on unmount', async () => {
    const store = await storeWith(4)
    const { result, unmount } = renderHook(() => useBlobUrls(args(store, 0)))
    await waitFor(() => expect(result.current.resolveSrc(0)).not.toBeNull())
    const url = result.current.resolveSrc(0)!
    unmount()
    expect(revoked).toContain(url)
  })

  it('returns null for every chunk when there is no store', () => {
    const { result } = renderHook(() => useBlobUrls(args(null, 0)))
    expect(result.current.resolveSrc(0)).toBeNull()
    expect(created).toHaveLength(0)
  })

  it('returns null for a chunk the store does not hold', async () => {
    const store = await storeWith(2)
    const { result } = renderHook(() => useBlobUrls(args(store, 0)))
    await waitFor(() => expect(result.current.resolveSrc(0)).not.toBeNull())
    // c2 and c3 are inside the window but were never generated.
    expect(result.current.resolveSrc(2)).toBeNull()
  })

  it('starts over when the voice changes', async () => {
    // A different voice is a different recording; keeping the old URLs would
    // narrate the previous voice under the new one's timeline.
    const store = await storeWith(4)
    const { result, rerender } = renderHook(
      ({ voiceId }: { voiceId: string }) => useBlobUrls({ ...args(store, 0), voiceId }),
      { initialProps: { voiceId: 'af_heart' } },
    )
    await waitFor(() => expect(result.current.resolveSrc(0)).not.toBeNull())
    const before = result.current.resolveSrc(0)!
    rerender({ voiceId: 'am_adam' })
    await waitFor(() => expect(revoked).toContain(before))
    expect(result.current.resolveSrc(0)).not.toBe(before)
  })
})
