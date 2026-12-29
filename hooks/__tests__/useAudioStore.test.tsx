import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'
import 'fake-indexeddb/auto'
import { heldKey, useAudioStore, useHeldChunkIds, useOrphanSweep } from '../useAudioStore'
import { InMemoryAudioStore } from '@/lib/audio/browser-store'

vi.mock('@/lib/log/client', () => ({ clientLog: vi.fn() }))

const held = (chunkId: string, bookId = 'b1', voiceId = 'af_heart') => ({
  chunkId,
  bookId,
  providerId: 'kokoro',
  voiceId,
  durationMs: 1000,
  bytes: new Blob([new Uint8Array(3)]),
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('useAudioStore', () => {
  it('reports unavailable when IndexedDB cannot be opened', async () => {
    vi.stubGlobal('indexedDB', undefined)
    const { result } = renderHook(() => useAudioStore(true))
    await waitFor(() => expect(result.current.unavailable).toBe(true))
    expect(result.current.store).toBeNull()
  })

  it('is not unavailable when browser storage is switched off', async () => {
    // A server-storage deployment has no business complaining about
    // IndexedDB however absent it is.
    vi.stubGlobal('indexedDB', undefined)
    const { result } = renderHook(() => useAudioStore(false))
    await waitFor(() => expect(result.current.unavailable).toBe(false))
    expect(result.current.store).toBeNull()
  })

  it('opens a store when IndexedDB is there', async () => {
    const { result } = renderHook(() => useAudioStore(true))
    await waitFor(() => expect(result.current.store).not.toBeNull())
    expect(result.current.unavailable).toBe(false)
  })

  it('asks for persistent storage once, not on every render', async () => {
    const persist = vi.fn(async () => true)
    vi.stubGlobal('navigator', { storage: { persist } })
    const { result, rerender } = renderHook(() => useAudioStore(true))
    await waitFor(() => expect(result.current.store).not.toBeNull())
    rerender()
    rerender()
    await waitFor(() => expect(persist).toHaveBeenCalledTimes(1))
  })

  it('opens even where persistence cannot be requested at all', async () => {
    vi.stubGlobal('navigator', {})
    const { result } = renderHook(() => useAudioStore(true))
    await waitFor(() => expect(result.current.store).not.toBeNull())
  })
})

describe('useHeldChunkIds', () => {
  let store: InMemoryAudioStore
  beforeEach(async () => {
    store = new InMemoryAudioStore()
    await store.put(held('c1'))
    await store.put(held('c2'))
  })

  it('reads what this device holds for one book and voice', async () => {
    const { result } = renderHook(() => useHeldChunkIds(store, 'b1', 'kokoro', 'af_heart'))
    await waitFor(() => expect(result.current.held).toEqual(new Set(['c1', 'c2'])))
  })

  it('is empty with no store, so a server deployment overlays nothing', async () => {
    const { result } = renderHook(() => useHeldChunkIds(null, 'b1', 'kokoro', 'af_heart'))
    await waitFor(() => expect(result.current.held).toEqual(new Set()))
  })

  it('re-reads on demand, which is how a finished chunk appears', async () => {
    const { result } = renderHook(() => useHeldChunkIds(store, 'b1', 'kokoro', 'af_heart'))
    await waitFor(() => expect(result.current.held.size).toBe(2))

    await store.put(held('c3'))
    // Not polled: the set only grows by writes this page itself makes.
    expect(result.current.held.size).toBe(2)

    act(() => result.current.refresh())
    await waitFor(() => expect(result.current.held).toEqual(new Set(['c1', 'c2', 'c3'])))
  })

  // Regression: every book page opened on "No audio yet" and "0 of 1105
  // passages have audio", then flipped to the truth once IndexedDB
  // answered. An empty set before the read is ignorance, not absence, and
  // readFor is what lets the page tell the two apart.
  it('does not report having looked until the store has answered', async () => {
    let answer: (ids: Set<string>) => void = () => {}
    const slow = {
      heldChunkIds: () => new Promise<Set<string>>((resolve) => (answer = resolve)),
    } as unknown as InMemoryAudioStore
    const { result } = renderHook(() => useHeldChunkIds(slow, 'b1', 'kokoro', 'af_heart'))
    expect(result.current.readFor).toBeNull()

    act(() => answer(new Set()))
    await waitFor(() => expect(result.current.readFor).toBe(heldKey('b1', 'kokoro', 'af_heart')))
  })

  it('starts over when the voice changes', async () => {
    const { result, rerender } = renderHook(
      ({ voiceId }: { voiceId: string }) => useHeldChunkIds(store, 'b1', 'kokoro', voiceId),
      { initialProps: { voiceId: 'af_heart' } },
    )
    await waitFor(() => expect(result.current.held.size).toBe(2))
    rerender({ voiceId: 'am_adam' })
    await waitFor(() => expect(result.current.held).toEqual(new Set()))
  })
})

describe('useOrphanSweep', () => {
  it('drops audio for a book this account no longer has', async () => {
    // Deleted on another device: the server cascade cannot reach these
    // blobs, and the delete that would have is not happening in this
    // browser.
    const store = new InMemoryAudioStore()
    await store.put(held('c1', 'gone'))
    await store.put(held('c9', 'kept'))

    renderHook(() => useOrphanSweep(store, ['kept']))
    await waitFor(async () => expect(await store.heldBookIds()).toEqual(new Set(['kept'])))
  })

  it('keeps everything the account still has', async () => {
    const store = new InMemoryAudioStore()
    await store.put(held('c1', 'a'))
    await store.put(held('c2', 'b'))

    renderHook(() => useOrphanSweep(store, ['a', 'b']))
    await waitFor(async () => expect(await store.heldBookIds()).toEqual(new Set(['a', 'b'])))
  })

  it('does nothing without a store', () => {
    expect(() => renderHook(() => useOrphanSweep(null, ['a']))).not.toThrow()
  })

  it('never lets a storage failure stop the shelf rendering', async () => {
    const store = new InMemoryAudioStore()
    vi.spyOn(store, 'heldBookIds').mockRejectedValue(new Error('disk on fire'))
    expect(() => renderHook(() => useOrphanSweep(store, ['a']))).not.toThrow()
  })
})
