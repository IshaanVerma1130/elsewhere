import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { GutendexError } from '@/lib/gutenberg/gutendex'
import { cachedCatalog } from '@/lib/gutenberg/search'
import { SHELF } from '../books'
import { LandingShelfRow } from '../LandingStoreShelf'

vi.mock('@/lib/gutenberg/search', () => ({ cachedCatalog: vi.fn() }))

describe('LandingStoreShelf', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  // Gutendex being down used to leave "This shelf could not load." on the
  // front page, and any error that was not a GutendexError would 500 the
  // whole home page; both must land on the curated books.
  it.each([
    ['Gutendex is down', new GutendexError('Gutendex is unreachable')],
    ['the store row throws something else', new Error('unexpected payload')],
  ])('the landing shelf shows the curated books when %s', async (_, failure) => {
    vi.mocked(cachedCatalog).mockRejectedValue(failure)
    render(await LandingShelfRow())
    const first = SHELF[0]
    const link = await screen.findByRole('link', { name: new RegExp(first.title) })
    expect(link.getAttribute('href')).toBe(`/store/book/${first.id}`)
    expect(screen.queryByText(/could not load/i)).toBeNull()
  })
})
