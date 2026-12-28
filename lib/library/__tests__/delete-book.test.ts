import { describe, it, expect, vi, afterEach } from 'vitest'
import { usePlayerStore } from '@/stores/playerStore'
import { deleteBookEverywhere } from '../delete-book'

vi.mock('@/lib/audio/browser-store', () => ({ openAudioStore: async () => null }))

afterEach(() => vi.unstubAllGlobals())

describe('deleting a book', () => {
  // Shared by the book page, a shelf card and Select: a deleted book left
  // in the player would go on offering passages that no longer exist.
  it('takes it out of the player when the player holds it, and only after the server agreed', async () => {
    const unload = vi.spyOn(usePlayerStore.getState(), 'unloadBook')
    usePlayerStore.setState({ book: { bookId: 'b1' } as never, unloadBook: unload as never })

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 500 })))
    expect((await deleteBookEverywhere('b1')).ok).toBe(false)
    expect(unload).not.toHaveBeenCalled()

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 204 })))
    expect((await deleteBookEverywhere('b1')).ok).toBe(true)
    expect(unload).toHaveBeenCalledOnce()
  })
})
