import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadTimings } from '../timings-client'

afterEach(() => vi.unstubAllGlobals())

describe('loadTimings', () => {
  // The sample is heard signed out, and /api/chunks/:id/timings answers a
  // visitor 401 - so the sample's timings ship as static files beside its
  // audio. A real book's must still come from the authenticated route.
  it('reads the sample from /sample/timings and a real voice from /api/chunks', async () => {
    const fetchMock = vi.fn(async (_url: string) => Response.json({ timings: [[0, 3, 0]] }))
    vi.stubGlobal('fetch', fetchMock)

    await loadTimings('c0-0', 'sample')
    await loadTimings('abc', 'en_US-hfc_male-medium')

    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([
      '/sample/timings/c0-0.json',
      '/api/chunks/abc/timings?voice=en_US-hfc_male-medium',
    ])
  })
})
