import { describe, it, expect, vi } from 'vitest'
import sitemap from '@/app/sitemap'
import { cachedCatalog } from '@/lib/gutenberg/search'
import { FORMAT_SLUGS } from '@/lib/landing/format-pages'
import { guideSlugs } from '@/lib/content/articles'
import { comparisonSlugs } from '@/lib/content/comparisons'
import { AUTHORS, LISTS } from '@/lib/store/curation'
import { LOCALES } from '@/i18n/config'
import { isLocalizable, localizedPath } from '@/i18n/paths'

vi.mock('@/lib/gutenberg/search', () => ({ cachedCatalog: vi.fn() }))
const catalog = vi.mocked(cachedCatalog)

const STATIC = [
  '/',
  '/changelog',
  '/dmca',
  '/pricing',
  '/privacy',
  '/refunds',
  '/store',
  '/store/shelves',
  ...LISTS.map((l) => `/store/list/${l.slug}`),
  ...AUTHORS.map((a) => `/store/author/${a.slug}`),
  '/terms',
  '/try',
  ...FORMAT_SLUGS.map((slug) => `/read/${slug}`),
  ...guideSlugs.map((slug) => `/guides/${slug}`),
  ...comparisonSlugs.map((slug) => `/compare/${slug}`),
]
  // A translated page is listed once per language.
  .flatMap((p) => (isLocalizable(p) ? LOCALES.map((l) => localizedPath(p, l)) : [p]))
  .sort()

async function paths(): Promise<string[]> {
  return (await sitemap()).map((e) => new URL(e.url).pathname).sort()
}

describe('the sitemap', () => {
  it('lists only pages a stranger can open, with the most read Store books', async () => {
    // Listing /library or a reader's /books/ URL invites crawlers into a
    // redirect to sign-in, which is a crawl budget spent on 302s and a set
    // of indexed pages nobody can read. Store books are public.
    catalog.mockResolvedValue({ results: [{ id: 1342 }], hasMore: true } as never)
    expect(await paths()).toEqual([...STATIC, '/store/book/1342'].sort())
  })

  it('still lists the public pages when Gutendex is down', async () => {
    catalog.mockRejectedValue(new Error('down'))
    expect(await paths()).toEqual(STATIC)
  })
})
