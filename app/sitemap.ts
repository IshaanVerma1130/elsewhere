import type { MetadataRoute } from 'next'
import { cachedCatalog } from '@/lib/gutenberg/search'
import { DEFAULT_QUERY } from '@/lib/gutenberg/store-query'
import { FORMAT_SLUGS } from '@/lib/landing/format-pages'
import { guideSlugs } from '@/lib/content/articles'
import { comparisonSlugs } from '@/lib/content/comparisons'
import { AUTHORS, LISTS } from '@/lib/store/curation'
import { LOCALES } from '@/i18n/config'
import { hreflangOf, isLocalizable, localizedPath } from '@/i18n/paths'

const BASE = process.env.AUTH_URL ?? 'http://localhost:3000'

/** Pages of Most read listed: 5 x 32, the books people actually search for. */
const POPULAR_PAGES = 5

// Built per request, not at build time: the build has no Gutendex to ask,
// and the catalogue answers are cached in memory anyway.
export const dynamic = 'force-dynamic'

/**
 * Only what a signed-out stranger can actually open.
 *
 * Everything else redirects to sign-in, and a sitemap full of
 * redirects spends crawl budget to index pages nobody can read. The
 * Store is public, but Project Gutenberg is ~75,000 books, so only the
 * most read are listed; the rest are a link or a search away.
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  // No lastModified: nothing here records a real change date, and a
  // timestamp that is "now" on every fetch teaches Google to ignore the field.
  const pages = [
    '/',
    '/try',
    '/store',
    '/store/shelves',
    ...LISTS.map((l) => `/store/list/${l.slug}`),
    ...AUTHORS.map((a) => `/store/author/${a.slug}`),
    '/pricing',
    '/changelog',
    ...FORMAT_SLUGS.map((slug) => `/read/${slug}`),
    ...guideSlugs.map((slug) => `/guides/${slug}`),
    ...comparisonSlugs.map((slug) => `/compare/${slug}`),
    '/terms',
    '/privacy',
    '/refunds',
    '/dmca',
  ].flatMap((path) => {
    const abs = (p: string) => new URL(p, BASE).toString()
    if (!isLocalizable(path)) return [{ url: abs(path) }]
    // A page with translated twins lists itself and each twin, every one
    // naming all the others: hreflang has to be reciprocal to count.
    const languages = Object.fromEntries(LOCALES.map((l) => [hreflangOf(l), abs(localizedPath(path, l))]))
    return LOCALES.map((l) => ({ url: abs(localizedPath(path, l)), alternates: { languages } }))
  })
  const popular = { ...DEFAULT_QUERY, langs: [] }
  // A Gutendex that is down costs the book pages, never the whole sitemap.
  const results = await Promise.allSettled(
    Array.from({ length: POPULAR_PAGES }, (_, i) => cachedCatalog(popular, i + 1)),
  )
  const ids = new Set(results.flatMap((r) => (r.status === 'fulfilled' ? r.value.results.map((b) => b.id) : [])))
  return [
    ...pages,
    ...[...ids].map((id) => ({ url: new URL(`/store/book/${id}`, BASE).toString() })),
  ]
}
