import { describe, it, expect, vi } from 'vitest'
import { deleteMany } from '../delete-many'

describe('deleting several books', () => {
  it('carries on past one that fails, and says which', async () => {
    const deleteOne = vi.fn(async (id: string) =>
      id === 'b' ? { ok: false as const, message: 'The server refused' } : { ok: true as const },
    )
    const progress: number[] = []
    const result = await deleteMany(['a', 'b', 'c'], deleteOne, (done) => progress.push(done))
    expect(deleteOne.mock.calls.map((c) => c[0])).toEqual(['a', 'b', 'c']) // one at a time, in order
    expect(result.failed).toEqual([{ id: 'b', message: 'The server refused' }])
    expect(progress).toEqual([1, 2, 3])
  })
})
