import { afterEach, describe, expect, it, vi } from 'vitest'
import { searchCatalog, type GutenbergSearch } from '../gutendex'
import { cachedCatalog } from '../search'
import { DEFAULT_QUERY } from '../store-query'

vi.mock('../gutendex', () => ({ searchCatalog: vi.fn() }))
const ask = vi.mocked(searchCatalog)

const answer = (count: number): GutenbergSearch => ({ results: [], page: 1, hasMore: false, count })

afterEach(() => {
  vi.useRealTimers()
  ask.mockReset()
})

describe('cachedCatalog', () => {
  // Switching language asked a Gutendex that was down or slow for every
  // shelf, and a query already seen minutes ago came back as "could not
  // load". An old answer is better than none.
  it('still serves a stale answer when Gutendex fails, and keeps trying', async () => {
    vi.useFakeTimers()
    const query = { ...DEFAULT_QUERY, q: 'stale' }
    ask.mockResolvedValueOnce(answer(1))
    expect((await cachedCatalog(query, 1)).count).toBe(1)

    vi.advanceTimersByTime(10 * 60_000)
    ask.mockRejectedValue(new Error('down'))
    expect((await cachedCatalog(query, 1)).count).toBe(1)
    await vi.advanceTimersByTimeAsync(0)
    expect(ask).toHaveBeenCalledTimes(2)
  })

  // Eight shelves sent together queue inside Gutendex, so the last one
  // waited for the other seven and passed the 20s timeout.
  it('sends Gutendex at most three requests at a time', async () => {
    let active = 0
    let peak = 0
    ask.mockImplementation(async () => {
      active += 1
      peak = Math.max(peak, active)
      await new Promise((resolve) => setTimeout(resolve, 5))
      active -= 1
      return answer(0)
    })
    const shelves = Array.from({ length: 8 }, (_, i) => cachedCatalog({ ...DEFAULT_QUERY, q: `cap-${i}` }, 1))
    await Promise.all(shelves)
    expect(ask).toHaveBeenCalledTimes(8)
    expect(peak).toBe(3)
  })
})
